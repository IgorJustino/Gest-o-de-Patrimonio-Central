import { describe, expect, it } from "vitest";
import {
  ausentes,
  buscar,
  contarBens,
  criarIndice,
  divergencias,
  porPatrimonio,
  valoresDistintos,
} from "../../src/nucleo/consulta.js";
import { chaveBusca } from "../../src/nucleo/normalizacao.js";
import type { CampoComparavel, Item, Retrato } from "../../src/tipos.js";

function item(
  patrimonio: string,
  descricao: string,
  localizacao: string,
  chave = patrimonio,
): Item {
  const dados: Record<string, string> = { Número: patrimonio };
  if (descricao) dados["Descrição"] = descricao;
  if (localizacao) dados["Localização"] = localizacao;
  const campos: Partial<Record<CampoComparavel, string>> = {
    descricao,
    localizacao,
  };
  return {
    chave,
    patrimonio,
    busca: chaveBusca(patrimonio),
    campos,
    dados,
    linha: 2,
  };
}

function retrato(fonte: string, itens: Item[]): Retrato {
  return {
    versao: 1,
    fonte,
    coleta: 1,
    geradoEm: "2026-01-01T00:00:00Z",
    arquivo: { nome: `${fonte}.csv`, tamanho: 10, sha256: "0".repeat(64) },
    impressao: "0".repeat(64) + ":" + "0".repeat(16),
    aba: null,
    linhaCabecalho: 1,
    colunas: ["Número", "Descrição", "Localização"],
    itens,
  };
}

const retratosBase = [
  retrato("a", [
    item("0012345", "Armário de aço", "Sala 101"),
    item("20", "Mesa executiva", "Sala 301"),
    item("30", "Cadeira giratória", "Anexo Sul"),
    item("40", "Armário baixo", "Sala 301"),
    item("50", "Estante", "Sala 102"),
  ]),
  retrato("b", [
    item("12345.0", "Armário de aço", "Sala 101"),
    item("20", "Mesa executiva", "Sala 302"),
    item("30", "Cadeira giratória", ""),
    item("60", "Arquivo", "Sala 200"),
  ]),
];

describe("consulta", () => {
  it("filtra por localização, unidade e situação sem acento", () => {
    const comCampos = (p: string, localizacao: string, unidade: string, situacao: string): Item => ({
      ...item(p, "Mesa", localizacao),
      campos: { descricao: "Mesa", localizacao, unidade, situacao },
    });
    const indice = criarIndice([retrato("a", [
      comCampos("1", "Anexo I - Sala 804", "CGPH", "Bom"),
      comCampos("2", "Anexo I - Sala 805", "CONJUR (CGDA - CGDI)", "Ruim"),
      comCampos("3", "Palácio", "CGPH - Depósito", "Bom"),
    ])]);
    const nums = (campos: Parameters<typeof buscar>[2]) =>
      buscar(indice, "", campos).itens.map((r) => r.item.patrimonio);
    expect(nums({ campos: { localizacao: "anexo 80" } })).toEqual(["1", "2"]);
    expect(nums({ campos: { unidade: "cgph" } })).toEqual(["1", "3"]);
    expect(nums({ campos: { situacao: "BOM" } })).toEqual(["1", "3"]);
    expect(nums({ campos: { situacao: "bo" } })).toEqual([]);
    expect(nums({ campos: { localizacao: "palacio", unidade: "deposito", situacao: "Bom" } })).toEqual(["3"]);
    expect(valoresDistintos(indice, "situacao")).toEqual(["Bom", "Ruim"]);
  });

  it("busca sem acento, termos E, aspas e número com zeros à esquerda", () => {
    const indice = criarIndice(retratosBase);

    // 0012345 (a) e 12345.0 (b) são o mesmo bem: em todas as planilhas, uma linha só.
    expect(buscar(indice, "armario").itens.map((r) => [r.fonte, r.item.patrimonio, r.tambemEm ?? []])).toEqual([
      ["a", "40", []],
      ["a", "0012345", ["b"]],
    ]);
    expect(buscar(indice, "armario", { unir: false }).itens.map((r) => [r.fonte, r.item.patrimonio])).toEqual([
      ["a", "40"],
      ["a", "0012345"],
      ["b", "12345.0"],
    ]);

    expect(buscar(indice, "armario 301").itens.map((r) => [r.fonte, r.item.patrimonio])).toEqual([
      ["a", "40"],
    ]);

    expect(buscar(indice, '"sala 301"').itens.map((r) => [r.fonte, r.item.patrimonio])).toEqual([
      ["a", "20"],
      ["a", "40"],
    ]);
    expect(buscar(indice, '"301 sala"').total).toBe(0);
    expect(buscar(indice, "", { campos: { situacao: "" , localizacao: " " } }).total)
      .toBe(buscar(indice, "").total);

    expect(buscar(indice, "12345").itens.map((r) => [r.fonte, r.item.patrimonio, r.tambemEm])).toEqual([
      ["a", "0012345", ["b"]],
    ]);

    const filtrado = buscar(indice, "armario", { fonte: "b" });
    expect(filtrado.total).toBe(1);
    expect(filtrado.itens[0]?.item.patrimonio).toBe("12345.0");
  });

  it("retorna todas as ocorrências em porPatrimonio", () => {
    const indice = criarIndice([
      retrato("a", [item("0010", "Mesa", "S1", "0010"), item("0010", "Cadeira", "S2", "0010#2")]),
      retrato("b", [item("10", "Mesa", "S1")]),
    ]);

    const ocorrencias = porPatrimonio(indice, "0010");
    expect(ocorrencias.map((o) => [o.fonte, o.item.chave])).toEqual([
      ["a", "0010"],
      ["a", "0010#2"],
      ["b", "10"],
    ]);
  });

  it("calcula ausentes nas duas direções e trata fonte B sem coleta", () => {
    const indice = criarIndice(retratosBase);

    expect(ausentes(indice, "a", "b").itens.map((i) => i.patrimonio)).toEqual(["40", "50"]);
    expect(ausentes(indice, "b", "a").itens.map((i) => i.patrimonio)).toEqual(["60"]);

    const semB = ausentes(indice, "a", "c");
    expect(semB.itens).toEqual([]);
    expect(semB.aviso).toContain("sem coleta");
  });

  it("encontra divergências respeitando ignorarVazios e rejeita campo inválido", () => {
    const indice = criarIndice(retratosBase);

    expect(
      divergencias(indice, "a", "b", "localizacao", { ignorarVazios: true }).map((d) => [
        d.patrimonioA,
        d.valorA,
        d.valorB,
      ]),
    ).toEqual([["20", "Sala 301", "Sala 302"]]);

    expect(
      divergencias(indice, "a", "b", "localizacao", { ignorarVazios: false }).map((d) => [
        d.patrimonioA,
        d.valorA,
        d.valorB,
      ]),
    ).toEqual([
      ["20", "Sala 301", "Sala 302"],
      ["30", "Anexo Sul", ""],
    ]);

    expect(() =>
      divergencias(indice, "a", "b", "cor" as CampoComparavel),
    ).toThrow(/Campo inválido: cor/);
  });

  it("limita paginação ao intervalo válido [1, totalPaginas]", () => {
    const itens = Array.from({ length: 120 }, (_, i) => item(String(i + 1), "Mesa", "Sala 1"));
    const indice = criarIndice([retrato("a", itens)]);

    const paginaBaixa = buscar(indice, "mesa", { pagina: 0, porPagina: 50 });
    expect(paginaBaixa.pagina).toBe(1);
    expect(paginaBaixa.totalPaginas).toBe(3);
    expect(paginaBaixa.itens).toHaveLength(50);

    const paginaAlta = buscar(indice, "mesa", { pagina: 99, porPagina: 50 });
    expect(paginaAlta.pagina).toBe(3);
    expect(paginaAlta.itens).toHaveLength(20);
  });

  it("busca em índice de 61.000 itens em menos de 200 ms", () => {
    const itens = Array.from({ length: 61_000 }, (_, i) =>
      item(String(i + 1).padStart(6, "0"), `Equipamento modelo ${i % 500}`, `Sala ${i % 100}`),
    );
    itens[42_000] = item("099999", "Microscópio óptico especial", "Laboratório 7");

    const indice = criarIndice([retrato("cpat", itens)]);
    const inicio = performance.now();
    const resultado = buscar(indice, "microscopio laboratorio");
    const duracaoMs = performance.now() - inicio;

    expect(resultado.total).toBe(1);
    expect(resultado.itens[0]?.item.patrimonio).toBe("099999");
    expect(duracaoMs).toBeLessThan(200);
  });
});

describe("mesmo bem em duas planilhas", () => {
  it("conta uma vez e mostra as duas planilhas", () => {
    const indice = criarIndice([
      retrato("cpat", [item("1", "Tela", ""), item("2", "Mesa", ""), item("3", "Vaso", "")]),
      retrato("ahar", [item("1", "Tela", ""), item("9", "Gravura", "")]),
    ]);
    expect(contarBens(indice)).toBe(4);
    const r = buscar(indice, "");
    expect(r.total).toBe(4);
    expect(r.itens.find((i) => i.item.patrimonio === "1")).toMatchObject({ fonte: "cpat", tambemEm: ["ahar"] });
    expect(buscar(indice, "", { fonte: "ahar" }).total).toBe(2);
  });
});
