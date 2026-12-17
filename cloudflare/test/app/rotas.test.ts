import { describe, expect, it } from "vitest";
import { analisarHash, linkAlteracoes, linkPatrimonio } from "../../src/app/rotas.js";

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

  it("faz fallback para buscar em rota desconhecida", () => {
    expect(analisarHash("#/inexistente")).toEqual({ tela: "buscar" });
  });
});
