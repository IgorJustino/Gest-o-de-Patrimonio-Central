import { describe, expect, it } from "vitest";
import {
  analisarHash,
  linkAlteracoes,
  linkComparar,
  linkPatrimonio,
} from "../../src/app/rotas.js";

describe("rotas por hash", () => {
  it("reconhece rotas principais", () => {
    expect(analisarHash("")).toEqual({ tela: "buscar" });
    expect(analisarHash("#")).toEqual({ tela: "buscar" });
    expect(analisarHash("#/")).toEqual({ tela: "buscar" });
    expect(analisarHash("#/entrar")).toEqual({ tela: "entrar" });
    expect(analisarHash("#/comparar")).toEqual({ tela: "comparar" });
    expect(analisarHash("#/enviar")).toEqual({ tela: "enviar" });
    expect(analisarHash("#/coletas")).toEqual({ tela: "coletas" });
    expect(analisarHash("#/planilhas")).toEqual({ tela: "planilhas" });
  });

  it("decodifica parâmetro de patrimônio", () => {
    expect(analisarHash("#/patrimonio/12345")).toEqual({
      tela: "patrimonio",
      busca: "12345",
    });
    expect(analisarHash("#/patrimonio/A%2F1%20B")).toEqual({
      tela: "patrimonio",
      busca: "A/1 B",
    });
    expect(linkPatrimonio("A/1 B")).toBe("#/patrimonio/A%2F1%20B");
  });

  it("analisa e gera filtros de alterações", () => {
    expect(analisarHash("#/alteracoes")).toEqual({ tela: "alteracoes" });
    expect(
      analisarHash("#/alteracoes?fonte=cpat&tipo=alterado&coleta=12&pagina=3"),
    ).toEqual({
      tela: "alteracoes",
      fonte: "cpat",
      tipo: "alterado",
      coleta: 12,
      pagina: 3,
    });
    expect(
      linkAlteracoes({ fonte: "cpat", tipo: "incluido", coleta: 5, pagina: 2 }),
    ).toBe("#/alteracoes?fonte=cpat&tipo=incluido&coleta=5&pagina=2");
  });

  it("analisa e gera filtros de comparação", () => {
    expect(analisarHash("#/comparar")).toEqual({ tela: "comparar" });
    expect(
      analisarHash(
        "#/comparar?a=ahar&b=cpat&status=divergente&campo=localizacao&campos=localizacao,unidade&q=sala&pagina=2",
      ),
    ).toEqual({
      tela: "comparar",
      a: "ahar",
      b: "cpat",
      status: "divergente",
      campo: "localizacao",
      campos: ["localizacao", "unidade"],
      q: "sala",
      pagina: 2,
    });
    expect(
      linkComparar({
        a: "ahar",
        b: "cpat",
        status: "divergente",
        campo: "localizacao",
        q: "sala",
        pagina: 2,
      }),
    ).toBe("#/comparar?a=ahar&b=cpat&status=divergente&campo=localizacao&q=sala&pagina=2");
    expect(linkComparar({ a: "ahar", b: "cpat", pagina: 1 })).toBe("#/comparar?a=ahar&b=cpat");
  });

  it("faz fallback para buscar em rota desconhecida", () => {
    expect(analisarHash("#/inexistente")).toEqual({ tela: "buscar" });
  });
});
