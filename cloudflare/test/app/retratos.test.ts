import { describe, expect, it } from "vitest";
import { GerenciadorRetratos } from "../../src/app/retratos.js";
import { compactar } from "../../src/nucleo/impressao.js";
import type { Coleta, Estado, Fonte } from "../../src/tipos.js";

const fonte: Fonte = { id: "cpat", nome: "CPAT", abas: [], linhaCabecalho: null, colunas: {} };

function coleta(impressao: string): Coleta {
  return {
    id: 1, fonte: "cpat", criadaEm: "2026-12-17T10:00:00Z", concluidaEm: "2026-12-17T10:01:00Z",
    situacao: "ok", base: null, arquivoNome: "a.xlsx", impressao, linhas: 1,
    incluidos: 0, removidos: 0, alterados: 0, avisos: "",
  };
}

async function retrato(impressao: string, descricao: string): Promise<Uint8Array> {
  return compactar(JSON.stringify({
    versao: 1, fonte: "cpat", coleta: 1, geradoEm: "", arquivo: { nome: "a.xlsx", tamanho: 1, sha256: "" },
    impressao, aba: null, linhaCabecalho: 1, colunas: ["Número"],
    itens: [{ chave: "1", patrimonio: "1", busca: "1", campos: { descricao }, dados: {}, linha: 2 }],
  }));
}

describe("GerenciadorRetratos", () => {
  it("põe a impressão no endereço e baixa de novo quando o id da coleta é reaproveitado", async () => {
    const urls: string[] = [];
    const conteudos: Record<string, Uint8Array> = { velha: await retrato("velha", "Mesa"), nova: await retrato("nova", "Cadeira") };
    const fetchFalso = async (url: RequestInfo | URL) => {
      urls.push(String(url));
      const v = new URL(String(url), "http://x").searchParams.get("v")!.split("-")[0]!;
      return new Response(conteudos[v]!);
    };
    const g = new GerenciadorRetratos();
    const estado = (imp: string): Estado => ({ fontes: [{ ...fonte, atual: coleta(imp) }] });

    await g.carregarParaEstado(estado("velha"), fetchFalso as typeof fetch);
    expect(g.obterRetrato("cpat", 1)!.itens[0]!.campos.descricao).toBe("Mesa");
    await g.carregarParaEstado(estado("nova"), fetchFalso as typeof fetch);
    expect(g.obterRetrato("cpat", 1)!.itens[0]!.campos.descricao).toBe("Cadeira");
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("?v=velha-");
    expect(urls[1]).toContain("?v=nova-");
  });
});
