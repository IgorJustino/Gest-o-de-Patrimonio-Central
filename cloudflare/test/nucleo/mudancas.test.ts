import { describe, expect, it } from "vitest";
import { agruparMudancas, filtrarMudancas } from "../../src/nucleo/mudancas.js";
import type { Alteracao, Item, Retrato } from "../../src/tipos.js";

const item = (chave: string, descricao: string): Item => ({
  chave, patrimonio: chave, busca: chave, campos: { descricao }, dados: {}, linha: 2,
});
const alt = (chave: string, tipo: Alteracao["tipo"], campo: string | null = null, antes: string | null = null, depois: string | null = null): Alteracao =>
  ({ chave, busca: chave, tipo, campo, antes, depois });

describe("mudanças da prévia", () => {
  const anterior = { itens: [item("3", "Mesa antiga"), item("10", "Cadeira")] } as unknown as Retrato;
  const novos = [item("10", "Cadeira giratória"), item("7", "Armário")];
  const lista = agruparMudancas([
    alt("7", "incluido"),
    alt("3", "removido"),
    alt("10", "alterado", "Localização", "Sala 1", "Sala 2"),
    alt("10", "alterado", "Estado", "Bom", "Ruim"),
  ], novos, anterior);

  it("agrupa por item, ordena alterados, incluídos e retirados e usa a descrição certa", () => {
    expect(lista.map((m) => [m.chave, m.tipo, m.descricao, m.colunas.length])).toEqual([
      ["10", "alterado", "Cadeira giratória", 2],
      ["7", "incluido", "Armário", 0],
      ["3", "removido", "Mesa antiga", 0],
    ]);
  });

  it("filtra por tipo, coluna e texto sem acento", () => {
    expect(filtrarMudancas(lista, { tipo: "removido" }).map((m) => m.chave)).toEqual(["3"]);
    expect(filtrarMudancas(lista, { coluna: "Estado" }).map((m) => m.chave)).toEqual(["10"]);
    expect(filtrarMudancas(lista, { texto: "ARMARIO" }).map((m) => m.chave)).toEqual(["7"]);
    expect(filtrarMudancas(lista, { texto: "sala 2" }).map((m) => m.chave)).toEqual(["10"]);
  });
});
