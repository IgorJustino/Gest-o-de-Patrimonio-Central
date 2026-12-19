import { describe, expect, it } from "vitest";
import {
  analisarHash,
  linkAlteracoes,
  linkBem,
  linkCadastro,
  linkComparar,
  linkOcorrencias,
  linkPatrimonio, linkSubstituir } from "../../src/app/rotas.js";

describe("rotas por hash", () => {
  it("reconhece rotas principais", () => {
    expect(analisarHash("")).toEqual({ tela: "inicio" });
    expect(analisarHash("#")).toEqual({ tela: "inicio" });
    expect(analisarHash("#/")).toEqual({ tela: "inicio" });
    expect(analisarHash("#/buscar")).toEqual({ tela: "buscar" });
    expect(analisarHash("#/cgph")).toEqual({ tela: "cgph" });
    expect(analisarHash("#/cpat")).toEqual({ tela: "cpat" });
    expect(analisarHash("#/postos/painel")).toEqual({ tela: "postos-painel" });
    expect(analisarHash("#/postos/versoes")).toEqual({ tela: "postos-versoes" });
    expect(analisarHash("#/postos/acervo?campo=numero&q=123&pais=It%C3%A1lia")).toEqual({ tela: "postos-acervo", campo: "numero", q: "123", pais: "Itália" });
    expect(analisarHash("#/entrar")).toEqual({ tela: "entrar" });
    expect(analisarHash("#/comparar")).toEqual({ tela: "comparar" });
    expect(analisarHash("#/enviar")).toEqual({ tela: "enviar" });
    expect(analisarHash("#/enviar?fonte=cpat&substituir=7")).toEqual({
      tela: "enviar", fonte: "cpat", substituir: 7,
    });
    expect(analisarHash(linkSubstituir("cpat", 7))).toEqual({ tela: "enviar", fonte: "cpat", substituir: 7 });
    expect(analisarHash("#/coletas")).toEqual({ tela: "coletas" });
    expect(analisarHash("#/cadastro")).toEqual({ tela: "cadastro" });
    expect(analisarHash("#/carga")).toEqual({ tela: "carga" });
    expect(analisarHash("#/ocorrencias")).toEqual({ tela: "ocorrencias" });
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

  it("preserva caracteres reservados no número da ficha", () => {
    const numero = "/CGPH-Á/9? A#%/";
    expect(linkBem(numero)).toBe("#/bem/%2FCGPH-%C3%81%2F9%3F%20A%23%25%2F");
    expect(analisarHash(linkBem(numero))).toEqual({ tela: "bem", numero });
    expect(analisarHash("#/bem/00012")).toEqual({ tela: "bem", numero: "00012" });
    expect(analisarHash("#/bem/123/")).toEqual({ tela: "bem", numero: "123" });
    expect(analisarHash("#/bem/1%ZZ")).toEqual({ tela: "bem", numero: "1%ZZ" });
    expect(analisarHash("#/bem/")).toEqual({ tela: "buscar" });
  });

  it("analisa e gera busca, filtro e página do cadastro", () => {
    const filtro = { q: "Sala Á/1 & 2", filtro: "acervo_sem_complemento", pagina: 4 };
    expect(linkCadastro(filtro)).toBe("#/cadastro?q=Sala+%C3%81%2F1+%26+2&filtro=acervo_sem_complemento&pagina=4");
    expect(analisarHash(linkCadastro(filtro))).toEqual({ tela: "cadastro", ...filtro });
    expect(linkCadastro({ pagina: 1 })).toBe("#/cadastro");
    expect(analisarHash("#/cadastro?q=++&pagina=9007199254740992")).toEqual({ tela: "cadastro" });
  });

  it("analisa e gera tipo, fonte e página das ocorrências", () => {
    const filtro = { tipo: "ausente_principal", fonte: "biblioteca-cgph", pagina: 2 };
    expect(linkOcorrencias(filtro)).toBe("#/ocorrencias?tipo=ausente_principal&fonte=biblioteca-cgph&pagina=2");
    expect(analisarHash(linkOcorrencias(filtro))).toEqual({ tela: "ocorrencias", ...filtro });
    expect(linkOcorrencias({ fonte: "cpat", pagina: 1 })).toBe("#/ocorrencias?fonte=cpat");
    expect(analisarHash("#/ocorrencias?fonte=cpat&pagina=-1")).toEqual({ tela: "ocorrencias", fonte: "cpat" });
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

  it("área Postos no exterior, com os endereços antigos redirecionados", () => {
    expect(analisarHash("#/postos")).toEqual({ tela: "postos" });
    expect(analisarHash("#/postos/fotos")).toEqual({ tela: "postos-fotos" });
    expect(analisarHash("#/postos/fotos?filtro=pendentes")).toEqual({ tela: "postos-fotos", filtro: "pendentes" });
    expect(analisarHash("#/postos/consolidar")).toEqual({ tela: "postos-consolidar" });
    expect(analisarHash("#/fotos")).toEqual({ tela: "postos-fotos" });
    expect(analisarHash("#/consolidar")).toEqual({ tela: "postos-consolidar" });
    expect(analisarHash("#/postos/acervo")).toEqual({ tela: "postos-acervo" });
    expect(analisarHash("#/postos/acervo?posto=Roma%20(E)&q=tela")).toEqual({ tela: "postos-acervo", posto: "Roma (E)", q: "tela" });
  });
});
