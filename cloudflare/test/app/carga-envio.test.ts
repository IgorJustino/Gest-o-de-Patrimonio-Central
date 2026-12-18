import { describe, expect, it, vi } from "vitest";
import type { Carga, ResultadoCarga } from "../../src/tipos.js";
import { publicarCarga } from "../../src/app/carga-envio.js";

const fontes = {
  fontePrincipal: "cpat",
  coletaPrincipal: 15,
  complementares: [{ fonte: "acervo", coleta: 24 }],
};

function simular(bens: number, vagos: number, ocorrencias: number): ResultadoCarga {
  return {
    bens: Array.from({ length: bens }, (_, i) => ({
      numero: String(i + 1), patrimonio: String(i + 1), linha: i + 2,
      campos: { descricao: "Documento" }, conta: null, acervo: true,
      dados: { Descrição: "Documento" }, complementos: {}, textoBusca: "documento",
    })),
    vagos: Array.from({ length: vagos }, (_, i) => ({
      numero: String(bens + i + 1), patrimonio: String(bens + i + 1), linha: bens + i + 2,
    })),
    ocorrencias: Array.from({ length: ocorrencias }, (_, i) => ({
      tipo: "sem_numero", fonte: "acervo", numero: null, patrimonio: "", linha: i + 2,
      descricao: "Linha sem número.", dados: {},
    })),
    resumo: { bens, acervo: bens, vagos, ocorrencias, porTipo: {
      repetido: 0, ausente_principal: 0, rejeitado_principal: 0, sem_numero: ocorrencias,
    } },
  };
}

function cargaConcluida(simulacao: ResultadoCarga): Carga {
  return {
    ...fontes, id: 42, situacao: "ok", criadaEm: "2026-12-18T18:00:00Z", concluidaEm: "2026-12-18T18:01:00Z",
    bens: simulacao.bens.length, vagos: simulacao.vagos.length, ocorrencias: simulacao.ocorrencias.length,
    incluidos: 5, alterados: 3, ausentes: 2, reaparecidos: 1,
  };
}

describe("publicação de carga", () => {
  it("envia os lotes na ordem, respeita o limite conjunto de itens e informa o progresso", async () => {
    const simulacao = simular(1002, 999, 1001);
    const concluida = cargaConcluida(simulacao);
    const fetchFn = vi.fn<typeof fetch>(async (caminho, opcoes) => {
      const url = String(caminho);
      expect(opcoes?.method).toBe("POST");
      expect(opcoes?.credentials).toBe("same-origin");
      expect(new Headers(opcoes?.headers).get("X-Requested-With")).toBe("central");
      if (url === "/api/cargas") return Response.json({ id: 42 }, { status: 201 });
      if (url.endsWith("/itens")) {
        const { bens, vagos } = JSON.parse(String(opcoes?.body));
        return Response.json({ inseridos: bens.length + vagos.length });
      }
      if (url.endsWith("/ocorrencias")) {
        const { ocorrencias } = JSON.parse(String(opcoes?.body));
        return Response.json({ inseridas: ocorrencias.length });
      }
      if (url.endsWith("/concluir")) return Response.json(concluida);
      throw new Error(`Rota inesperada: ${url}`);
    });
    const aoProgresso = vi.fn();

    await expect(publicarCarga(fontes, simulacao, { fetchFn, aoProgresso })).resolves.toEqual(concluida);
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      "/api/cargas", "/api/cargas/42/itens", "/api/cargas/42/itens", "/api/cargas/42/itens",
      "/api/cargas/42/ocorrencias", "/api/cargas/42/ocorrencias", "/api/cargas/42/concluir",
    ]);
    const corpos = fetchFn.mock.calls.slice(0, -1).map(([, opcoes]) => String(opcoes?.body));
    expect(JSON.parse(corpos[0]!)).toEqual({ ...fontes, bens: 1002, vagos: 999, ocorrencias: 1001 });
    const itens = corpos.slice(1, 4).map((corpo) => JSON.parse(corpo) as Pick<ResultadoCarga, "bens" | "vagos">);
    const ocorrencias = corpos.slice(4).map((corpo) => JSON.parse(corpo) as Pick<ResultadoCarga, "ocorrencias">);
    expect(itens.map((lote) => [lote.bens.length, lote.vagos.length])).toEqual([[1000, 0], [2, 998], [0, 1]]);
    expect(ocorrencias.map((lote) => lote.ocorrencias.length)).toEqual([1000, 1]);
    expect(JSON.stringify(itens.flatMap((lote) => lote.bens)) === JSON.stringify(simulacao.bens)).toBe(true);
    expect(JSON.stringify(itens.flatMap((lote) => lote.vagos)) === JSON.stringify(simulacao.vagos)).toBe(true);
    expect(JSON.stringify(ocorrencias.flatMap((lote) => lote.ocorrencias)) === JSON.stringify(simulacao.ocorrencias)).toBe(true);
    expect(aoProgresso.mock.calls.map(([progresso]) => progresso.concluidas)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(aoProgresso).toHaveBeenLastCalledWith({ etapa: "Carga concluída.", concluidas: 7, total: 7 });
  });

  it("conclui carga vazia sem enviar lotes vazios", async () => {
    const simulacao = simular(0, 0, 0);
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 42 }))
      .mockResolvedValueOnce(Response.json(cargaConcluida(simulacao)));

    await publicarCarga(fontes, simulacao, { fetchFn });
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(["/api/cargas", "/api/cargas/42/concluir"]);
  });

  it.each(["itens", "ocorrencias", "concluir"])("descarta a carga após falha em %s", async (acao) => {
    const fetchFn = vi.fn<typeof fetch>(async (url) => {
      if (url === `/api/cargas/42/${acao}`) {
        return Response.json({ erro: "Simule a carga novamente." }, { status: 409 });
      }
      if (url === "/api/cargas/42/descartar") {
        return Response.json({ erro: "Falha no descarte." }, { status: 500 });
      }
      if (url === "/api/cargas") return Response.json({ id: 42 });
      if (url === "/api/cargas/42/itens") return Response.json({ inseridos: 2 });
      return Response.json({ inseridas: 1 });
    });

    await expect(publicarCarga(fontes, simular(1, 1, 1), { fetchFn })).rejects.toMatchObject({
      message: "Simule a carga novamente.", status: 409,
    });
    expect(fetchFn.mock.calls.map(([url]) => url).slice(-2)).toEqual([
      `/api/cargas/42/${acao}`, "/api/cargas/42/descartar",
    ]);
  });

  it("propaga falha de criação sem enviar lotes", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({ erro: "Simule a carga novamente." }, { status: 409 }),
    );

    await expect(publicarCarga(fontes, simular(1, 1, 1), { fetchFn })).rejects.toMatchObject({ status: 409 });
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(["/api/cargas"]);
  });
});
