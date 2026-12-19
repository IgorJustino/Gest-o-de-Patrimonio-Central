import { describe, expect, it } from "vitest";
import { compararFotos, compararListas, normalizarNumero } from "../../src/nucleo/versoes-acervo.js";
import type { ListaAcervo } from "../../src/nucleo/lista-acervo.js";
import type { ResultadoFotos } from "../../src/nucleo/fotos-ahar.js";

function lista(itens: Array<[string, string, string]>): ListaAcervo {
  const postos = [...new Set(itens.map((i) => i[0]))];
  return {
    versao: 1,
    tabela: "Inventário",
    colunas: [
      { chave: "numero", titulo: "Número" },
      { chave: "descricao", titulo: "Descrição" },
    ],
    arquivos: postos.map((p) => ({ caminho: `Postos/${p}/inv.xlsx`, posto: p, modificado: "", situacao: "lido", detalhe: "", itens: 0, link: null })),
    postos: postos.map((nome) => ({ nome, itens: 0, planilhas: 1, atualizado: "", erros: 0, situacao: "com_itens", pasta: null })),
    itens: itens.map(([p, n, d], l) => ({ a: postos.indexOf(p), l, v: [n, d] })),
    itensOmitidos: 0,
    outrasTabelas: [],
  };
}

describe("comparação de versões", () => {
  it("normaliza o número de patrimônio", () => {
    expect(normalizarNumero(" 00.123-4 ")).toBe("1234");
    expect(normalizarNumero(5)).toBe("5");
  });

  it("acha itens novos e que saíram, por posto", () => {
    const antes = lista([
      ["Roma (E)", "1", "Quadro"],
      ["Roma (E)", "2", "Vaso"],
      ["Paris (E)", "9", "Tapete"],
    ]);
    const depois = lista([
      ["Roma (E)", "001", "Quadro"],
      ["Roma (E)", "3", "Escultura"],
      ["Paris (E)", "9", "Tapete"],
      ["Lima (E)", "7", "Gravura"],
    ]);
    const c = compararListas(antes, depois);
    expect(c.chave).toBe("numero");
    expect([c.totalAntes, c.totalDepois, c.novos, c.sairam]).toEqual([3, 4, 2, 1]);
    expect(c.postos.map((p) => [p.nome, p.antes, p.depois, p.novos, p.sairam])).toEqual([
      ["Roma (E)", 2, 2, 1, 1],
      ["Lima (E)", 0, 1, 1, 0],
    ]);
    expect(c.exemplosSairam[0]).toMatchObject({ numero: "2", descricao: "Vaso" });
  });

  it("aponta os postos que mudaram de situação nas fotos", () => {
    const r = (s: Array<[string, "enviou" | "nao_enviou"]>) => ({ postos: s.map(([posto, situacao]) => ({ posto, situacao })) }) as unknown as ResultadoFotos;
    expect(compararFotos(r([["Roma", "nao_enviou"], ["Lima", "enviou"]]), r([["Roma", "enviou"], ["Lima", "enviou"], ["Oslo", "nao_enviou"]]))).toEqual([
      { posto: "Oslo", antes: null, depois: "nao_enviou" },
      { posto: "Roma", antes: "nao_enviou", depois: "enviou" },
    ]);
  });
});
