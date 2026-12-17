import { describe, expect, it } from "vitest";
import { ErroApi } from "../../src/app/api.js";
import {
  MENSAGEM_CONFLITO_409,
  fatiarAlteracoes,
  montarRetratoParaPublicacao,
  publicarColeta,
} from "../../src/app/publicacao.js";
import {
  MENSAGEM_ERRO_CARREGAR_ATUAL,
  resolverRetratoAnterior,
} from "../../src/app/telas/enviar.js";
import { descompactar } from "../../src/nucleo/impressao.js";
import type { Alteracao, Diferenca, Leitura, Retrato } from "../../src/tipos.js";

function leituraExemplo(): Leitura {
  return {
    aba: "Inventário",
    linhaCabecalho: 1,
    colunas: ["Número", "Descrição"],
    mapa: { patrimonio: "Número", descricao: "Descrição" },
    itens: [
      {
        chave: "001",
        patrimonio: "001",
        busca: "1",
        campos: { descricao: "Cadeira" },
        dados: { Número: "001", Descrição: "Cadeira" },
        linha: 2,
      },
    ],
    avisos: [],
    semNumero: 0,
    repetidos: 0,
    vagos: 0,
  };
}

function gerarAlteracoes(quantidade: number): Alteracao[] {
  const lista: Alteracao[] = [];
  for (let i = 1; i <= quantidade; i++) {
    lista.push({
      chave: String(i),
      busca: String(i),
      tipo: "incluido",
      campo: null,
      antes: null,
      depois: null,
    });
  }
  return lista;
}

describe("montarRetratoParaPublicacao", () => {
  it("monta o contrato Retrato v1 completo", () => {
    const leitura = leituraExemplo();
    const retrato = montarRetratoParaPublicacao({
      fonte: "cpat",
      coleta: 42,
      arquivoNome: "inventario.xlsx",
      tamanho: 2048,
      sha256: "abc123",
      impressao: "abc123:def456",
      leitura,
      geradoEm: "2026-12-17T12:00:00.000Z",
    });

    expect(retrato).toEqual({
      versao: 1,
      fonte: "cpat",
      coleta: 42,
      geradoEm: "2026-12-17T12:00:00.000Z",
      arquivo: { nome: "inventario.xlsx", tamanho: 2048, sha256: "abc123" },
      impressao: "abc123:def456",
      aba: "Inventário",
      linhaCabecalho: 1,
      colunas: ["Número", "Descrição"],
      itens: leitura.itens,
    });
  });
});

describe("fatiarAlteracoes", () => {
  it("divide alterações em lotes de 500", () => {
    expect(fatiarAlteracoes([])).toEqual([]);
    const lotes = fatiarAlteracoes(gerarAlteracoes(1205));
    expect(lotes).toHaveLength(3);
    expect(lotes[0]).toHaveLength(500);
    expect(lotes[1]).toHaveLength(500);
    expect(lotes[2]).toHaveLength(205);
  });
});

describe("publicarColeta", () => {
  it("executa criação, upload de retrato gzip, lotes de 500 alterações e conclusão", async () => {
    const chamadas: Array<{ url: string; method: string; headerX: string | null; body: BodyInit | null | undefined }> = [];
    let retratoRecebido: Uint8Array | null = null;
    const lotesRecebidos: number[] = [];

    const fetchSimulado: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      chamadas.push({
        url,
        method,
        headerX: headers.get("X-Requested-With"),
        body: init?.body,
      });

      if (url === "/api/coletas" && method === "POST") {
        return new Response(JSON.stringify({ id: 7 }), { status: 201 });
      }
      if (url === "/api/coletas/7/retrato" && method === "PUT") {
        retratoRecebido = new Uint8Array(init?.body as Uint8Array);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url === "/api/coletas/7/alteracoes" && method === "POST") {
        const parsed = JSON.parse(String(init?.body)) as { alteracoes: Alteracao[] };
        lotesRecebidos.push(parsed.alteracoes.length);
        return new Response(JSON.stringify({ inseridas: parsed.alteracoes.length }), { status: 200 });
      }
      if (url === "/api/coletas/7/concluir" && method === "POST") {
        return new Response(JSON.stringify({ ok: true, concluidaEm: "2026-12-17T12:01:00.000Z" }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ erro: "Rota inesperada" }), { status: 404 });
    };

    const diferenca: Diferenca = {
      inicial: false,
      alteracoes: gerarAlteracoes(750),
      incluidos: 750,
      removidos: 0,
      alterados: 0,
      colunasNovas: [],
      colunasRetiradas: [],
      avisos: ["Aviso 1"],
      bloqueio: null,
    };

    const res = await publicarColeta(
      {
        fonte: "cpat",
        base: 6,
        arquivoNome: "cpat.xlsx",
        tamanho: 1024,
        sha256: "hash",
        impressao: "hash:cfg",
        leitura: leituraExemplo(),
        diferenca,
      },
      { fetchFn: fetchSimulado },
    );

    expect(res).toEqual({ id: 7, concluidaEm: "2026-12-17T12:01:00.000Z" });
    expect(chamadas.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST /api/coletas",
      "PUT /api/coletas/7/retrato",
      "POST /api/coletas/7/alteracoes",
      "POST /api/coletas/7/alteracoes",
      "POST /api/coletas/7/concluir",
    ]);
    for (const c of chamadas) {
      expect(c.headerX).toBe("central");
    }
    expect(lotesRecebidos).toEqual([500, 250]);
    expect(retratoRecebido).not.toBeNull();
    const retratoJson = JSON.parse(await descompactar(retratoRecebido!)) as Retrato;
    expect(retratoJson.coleta).toBe(7);
    expect(retratoJson.fonte).toBe("cpat");
  });

  it("retorna mensagem específica em 409 ao criar coleta sem chamar descartar", async () => {
    const urls: string[] = [];
    const fetchSimulado: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ erro: "Outra publicação ocorreu" }), { status: 409 });
    };

    const diferenca: Diferenca = {
      inicial: true,
      alteracoes: [],
      incluidos: 0,
      removidos: 0,
      alterados: 0,
      colunasNovas: [],
      colunasRetiradas: [],
      avisos: [],
      bloqueio: null,
    };

    await expect(
      publicarColeta(
        {
          fonte: "cpat",
          base: null,
          arquivoNome: "cpat.xlsx",
          tamanho: 100,
          sha256: "h",
          impressao: "h:c",
          leitura: leituraExemplo(),
          diferenca,
        },
        { fetchFn: fetchSimulado },
      ),
    ).rejects.toMatchObject({
      status: 409,
      message: MENSAGEM_CONFLITO_409,
    });
    expect(urls).toEqual(["/api/coletas"]);
  });

  it("descarta coleta se falhar após criar e propaga mensagem do servidor", async () => {
    const chamadas: string[] = [];
    const fetchSimulado: typeof fetch = async (input, init) => {
      const url = String(input);
      chamadas.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/coletas") {
        return new Response(JSON.stringify({ id: 9 }), { status: 201 });
      }
      if (url === "/api/coletas/9/retrato") {
        return new Response(JSON.stringify({ erro: "Falha no R2" }), { status: 500 });
      }
      if (url === "/api/coletas/9/descartar") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    };

    const diferenca: Diferenca = {
      inicial: true,
      alteracoes: [],
      incluidos: 0,
      removidos: 0,
      alterados: 0,
      colunasNovas: [],
      colunasRetiradas: [],
      avisos: [],
      bloqueio: null,
    };

    await expect(
      publicarColeta(
        {
          fonte: "cpat",
          base: null,
          arquivoNome: "cpat.xlsx",
          tamanho: 100,
          sha256: "h",
          impressao: "h:c",
          leitura: leituraExemplo(),
          diferenca,
        },
        { fetchFn: fetchSimulado },
      ),
    ).rejects.toThrow(new ErroApi("Falha no R2", 500));

    expect(chamadas).toEqual([
      "POST /api/coletas",
      "PUT /api/coletas/9/retrato",
      "POST /api/coletas/9/descartar",
    ]);
  });

  it("descarta coleta e informa conflito em 409 ao concluir", async () => {
    const chamadas: string[] = [];
    const fetchSimulado: typeof fetch = async (input, init) => {
      const url = String(input);
      chamadas.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/coletas") {
        return new Response(JSON.stringify({ id: 10 }), { status: 201 });
      }
      if (url === "/api/coletas/10/retrato") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url === "/api/coletas/10/concluir") {
        return new Response(JSON.stringify({ erro: "Conflito" }), { status: 409 });
      }
      if (url === "/api/coletas/10/descartar") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    };

    const diferenca: Diferenca = {
      inicial: true,
      alteracoes: [],
      incluidos: 0,
      removidos: 0,
      alterados: 0,
      colunasNovas: [],
      colunasRetiradas: [],
      avisos: [],
      bloqueio: null,
    };

    await expect(
      publicarColeta(
        {
          fonte: "cpat",
          base: null,
          arquivoNome: "cpat.xlsx",
          tamanho: 100,
          sha256: "h",
          impressao: "h:c",
          leitura: leituraExemplo(),
          diferenca,
        },
        { fetchFn: fetchSimulado },
      ),
    ).rejects.toMatchObject({
      status: 409,
      message: MENSAGEM_CONFLITO_409,
    });

    expect(chamadas).toEqual([
      "POST /api/coletas",
      "PUT /api/coletas/10/retrato",
      "POST /api/coletas/10/concluir",
      "POST /api/coletas/10/descartar",
    ]);
  });

  it("trunca campo em 120 e antes/depois em 4000 com reticências antes do envio", async () => {
    let enviado: Alteracao[] = [];
    const fetchSimulado: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === "/api/coletas") {
        return new Response(JSON.stringify({ id: 11 }), { status: 201 });
      }
      if (url === "/api/coletas/11/retrato") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url === "/api/coletas/11/alteracoes") {
        const corpo = JSON.parse(String(init?.body)) as { alteracoes: Alteracao[] };
        enviado = corpo.alteracoes;
        return new Response(JSON.stringify({ inseridas: enviado.length }), { status: 200 });
      }
      if (url === "/api/coletas/11/concluir") {
        return new Response(JSON.stringify({ ok: true, concluidaEm: "2026-12-17T12:00:00Z" }), {
          status: 200,
        });
      }
      return new Response(null, { status: 404 });
    };

    const diferenca: Diferenca = {
      inicial: false,
      alteracoes: [
        {
          chave: "1",
          busca: "1",
          tipo: "alterado",
          campo: "C".repeat(150),
          antes: "A".repeat(4500),
          depois: "D".repeat(4500),
        },
      ],
      incluidos: 0,
      removidos: 0,
      alterados: 1,
      colunasNovas: [],
      colunasRetiradas: [],
      avisos: [],
      bloqueio: null,
    };

    await publicarColeta(
      {
        fonte: "cpat",
        base: 1,
        arquivoNome: "t.xlsx",
        tamanho: 100,
        sha256: "h",
        impressao: "h:c",
        leitura: leituraExemplo(),
        diferenca,
      },
      { fetchFn: fetchSimulado },
    );

    expect(enviado).toHaveLength(1);
    expect(enviado[0]?.campo).toBe(`${"C".repeat(119)}…`);
    expect(enviado[0]?.antes).toBe(`${"A".repeat(3999)}…`);
    expect(enviado[0]?.depois).toBe(`${"D".repeat(3999)}…`);
  });

  it("recusa envio se fonte.atual existe e retrato não carrega", async () => {
    const fonteComAtual = {
      id: "cpat",
      nome: "CPAT",
      abas: [],
      linhaCabecalho: null,
      colunas: { patrimonio: ["Número"] },
      atual: {
        id: 5,
        fonte: "cpat",
        criadaEm: "2026-12-17T10:00:00Z",
        concluidaEm: "2026-12-17T10:01:00Z",
        situacao: "ok" as const,
        base: null,
        arquivoNome: "a.xlsx",
        impressao: "h",
        linhas: 1,
        incluidos: 1,
        removidos: 0,
        alterados: 0,
        avisos: "",
      },
    };

    await expect(
      resolverRetratoAnterior(fonteComAtual, {
        obterRetrato: () => null,
        carregarParaEstado: async () => {
          throw new Error("falha de rede");
        },
      }),
    ).rejects.toThrow(MENSAGEM_ERRO_CARREGAR_ATUAL);
  });
});
