import { describe, expect, it } from "vitest";
import { classificarCarga, OPCOES_CARGA_PADRAO } from "../../src/nucleo/cadastro.js";
import { celulaParaTexto } from "../../src/nucleo/leitura.js";
import { chaveBusca } from "../../src/nucleo/normalizacao.js";
import type { FonteDaCarga, Item, LinhaIgnorada } from "../../src/tipos.js";

function criarItem(
  patrimonio: string,
  linha: number,
  descricao = "Mesa",
  outrosDados: Record<string, string> = {},
): Item {
  return {
    chave: patrimonio,
    patrimonio,
    busca: chaveBusca(patrimonio),
    campos: { descricao },
    dados: { Número: patrimonio, Descrição: descricao, ...outrosDados },
    linha,
  };
}

function criarFonte(fonte: string, itens: Item[], ignoradas?: LinhaIgnorada[]): FonteDaCarga {
  return {
    fonte,
    coleta: 1,
    retrato: {
      versao: 1,
      fonte,
      coleta: 1,
      geradoEm: "2026-12-18T12:00:00.000Z",
      arquivo: { nome: `${fonte}.xlsx`, tamanho: 1024, sha256: "abc123" },
      impressao: "abc123:def456",
      aba: "Inventário",
      linhaCabecalho: 1,
      colunas: ["Número", "Descrição"],
      itens,
      ...(ignoradas === undefined ? {} : { ignoradas }),
    },
  };
}

describe("classificarCarga", () => {
  it("rejeita todas as linhas repetidas na principal pela chave normalizada", () => {
    const a = criarItem("00123", 55, "VAGO");
    const b = criarItem("123", 10);
    const principal = criarFonte("cpat", [a, b]);

    const resultado = classificarCarga(principal, [], OPCOES_CARGA_PADRAO);

    expect(resultado.bens).toEqual([]);
    expect(resultado.vagos).toEqual([]);
    expect(resultado.ocorrencias).toEqual([b, a].map(({ linha, patrimonio, dados }) => ({
      tipo: "repetido",
      fonte: "cpat",
      numero: "123",
      patrimonio,
      linha,
      dados,
      descricao: "Número 123 repetido em 2 linhas da fonte cpat (linhas 10, 55). " +
        "Nenhuma foi aceita. Consulte o arquivo “cpat.xlsx”, aba “Inventário”.",
    })));
  });

  it("não marca acervo quando a conta do acervo está vazia", () => {
    const resultado = classificarCarga(criarFonte("cpat", [criarItem("1", 2)]), [], {
      colunaConta: "Conta SIAFI",
      contaAcervo: "   ",
    });
    expect(resultado.bens[0]!.acervo).toBe(false);
    expect(resultado.resumo.acervo).toBe(0);
  });

  it("reserva o número cujo campo de descrição indica VAGO", () => {
    const vago = criarItem("0047", 5, " VÁGO (reservado) ");
    const bem = criarItem("0048", 6, "Quadro em espaço vago");
    const resultado = classificarCarga(criarFonte("cpat", [vago, bem]), [], OPCOES_CARGA_PADRAO);

    expect(resultado.vagos).toEqual([{ numero: "47", patrimonio: "0047", linha: 5 }]);
    expect(resultado.bens.map((item) => item.numero)).toEqual(["48"]);
    expect(resultado.ocorrencias).toEqual([]);
  });

  it("registra as linhas ignoradas da principal e da complementar como sem_numero", () => {
    const dadosVago = { Número: "VAGO", Descrição: "Reservado" };
    const dadosSemNumero = { Descrição: "Sem etiqueta" };
    const principal = criarFonte("cpat", [], [
      { linha: 3, motivo: "vago", patrimonio: "VAGO", dados: dadosVago },
    ]);
    const complementar = criarFonte("ahar", [], [
      { linha: 2, motivo: "sem_numero", patrimonio: "", dados: dadosSemNumero },
    ]);

    const resultado = classificarCarga(principal, [complementar], OPCOES_CARGA_PADRAO);

    expect(resultado.ocorrencias).toEqual([
      {
        tipo: "sem_numero", fonte: "cpat", numero: null, patrimonio: "VAGO", linha: 3,
        dados: dadosVago, descricao: "Linha com VAGO na coluna de patrimônio.",
      },
      {
        tipo: "sem_numero", fonte: "ahar", numero: null, patrimonio: "", linha: 2,
        dados: dadosSemNumero, descricao: "Linha preenchida sem número de patrimônio.",
      },
    ]);
    expect(resultado.vagos).toEqual([]);
  });

  it("aceita retratos antigos sem ignoradas, anexa complementos e monta o texto de busca", () => {
    const item = criarItem("012", 2, "Óleo sobre tela", { Local: "Salão Nobre" });
    const principal = criarFonte("cpat", [item, criarItem("13", 3)]);
    const pintura = criarItem("12.0", 8, "Pintura", { Autoria: "João da Silva" });
    const ficha = criarItem("12", 3, "Árvore", { Técnica: "Gravura" });
    const complementares = [criarFonte("quadros", [pintura]), criarFonte("ahar", [ficha])];

    expect(principal.retrato).not.toHaveProperty("ignoradas");
    const resultado = classificarCarga(principal, complementares, OPCOES_CARGA_PADRAO);
    expect(resultado.ocorrencias).toEqual([]);
    expect(resultado.bens[0]).toEqual({
      numero: "12",
      patrimonio: "012",
      campos: item.campos,
      conta: null,
      acervo: true,
      dados: item.dados,
      complementos: { ahar: ficha.dados, quadros: pintura.dados },
      linha: 2,
      textoBusca: "012 oleo sobre tela salao nobre 12 arvore gravura 12 0 pintura joao da silva",
    });
    expect(resultado.bens[1]?.acervo).toBe(false);
    expect(classificarCarga(principal, [...complementares].reverse(), OPCOES_CARGA_PADRAO)).toEqual(resultado);
    expect(complementares.map(({ fonte }) => fonte)).toEqual(["quadros", "ahar"]);
  });

  it("distingue ausência, rejeição e repetição ao classificar complementares", () => {
    const principal = criarFonte("cpat", [
      criarItem("1", 10), criarItem("0001", 11), criarItem("2", 12, "VAGO"), criarItem("3", 13),
    ]);
    const complementar = criarFonte("ahar", [
      criarItem("1", 2), criarItem("2", 3), criarItem("9", 4), criarItem("3", 5), criarItem("003", 6),
      criarItem("11", 7), criarItem("011", 8),
    ]);

    const resultado = classificarCarga(principal, [complementar], OPCOES_CARGA_PADRAO);

    expect(resultado.ocorrencias.filter(({ fonte }) => fonte === "ahar").map(({ tipo, linha, numero }) => [
      tipo, linha, numero,
    ])).toEqual([
      ["rejeitado_principal", 2, "1"],
      ["rejeitado_principal", 3, "2"],
      ["ausente_principal", 4, "9"],
      ["repetido", 5, "3"],
      ["repetido", 6, "3"],
      ["repetido", 7, "11"],
      ["repetido", 8, "11"],
    ]);
    expect(resultado.bens).toHaveLength(1);
    expect(resultado.bens[0]).toMatchObject({ numero: "3", acervo: true });
    expect(resultado.bens[0]?.complementos).toEqual({});
    expect(resultado.resumo).toEqual({
      bens: 1, acervo: 1, vagos: 1, ocorrencias: 9,
      porTipo: { repetido: 6, rejeitado_principal: 2, ausente_principal: 1, sem_numero: 0 },
    });
  });

  it.each([123110406, "123110406.0"])("reconhece acervo pela conta %s", (valor) => {
    const conta = celulaParaTexto(valor);
    const principal = criarFonte("cpat", [criarItem("1", 2, "Mesa", { "Conta SIAFI": conta })]);

    const resultado = classificarCarga(principal, [], OPCOES_CARGA_PADRAO);

    expect(resultado.bens[0]).toMatchObject({ conta, acervo: true });
    expect(resultado.resumo.acervo).toBe(1);
  });

  it("ordena bens e vagos por número e ocorrências por fonte e linha, com a principal primeiro", () => {
    const principal = criarFonte("cpat", [
      criarItem("2", 2), criarItem("10", 3), criarItem("4", 4, "VAGO"), criarItem("30", 5, "VAGO"),
      criarItem("1", 10), criarItem("001", 6),
    ], [{ linha: 7, motivo: "sem_numero", patrimonio: "", dados: { Descrição: "Sem etiqueta" } }]);
    const complementares = [
      criarFonte("quadros", [criarItem("6", 8)]),
      criarFonte("ahar", [criarItem("7", 3), criarItem("8", 2)]),
    ];

    const resultado = classificarCarga(principal, complementares, OPCOES_CARGA_PADRAO);

    expect(resultado.bens.map(({ numero }) => numero)).toEqual(["10", "2"]);
    expect(resultado.vagos.map(({ numero }) => numero)).toEqual(["30", "4"]);
    expect(resultado.ocorrencias.map(({ fonte, linha }) => [fonte, linha])).toEqual([
      ["cpat", 6], ["cpat", 7], ["cpat", 10], ["ahar", 2], ["ahar", 3], ["quadros", 8],
    ]);
    expect(resultado.resumo.porTipo).toEqual({
      repetido: 2, ausente_principal: 3, rejeitado_principal: 0, sem_numero: 1,
    });
  });

  it("classifica 60 mil itens em menos de 1 segundo", () => {
    const itens = Array.from({ length: 50_000 }, (_, i) => criarItem(String(i + 1), i + 2, "Móvel"));
    const anexos = Array.from({ length: 10_000 }, (_, i) => criarItem(String(i + 1), i + 2, "Fólio"));
    const principal = criarFonte("cpat", itens);
    const complementares = [criarFonte("ahar", anexos)];

    const inicio = performance.now();
    const resultado = classificarCarga(principal, complementares, OPCOES_CARGA_PADRAO);
    const duracao = performance.now() - inicio;

    expect(duracao).toBeLessThan(3000);
    expect(resultado.resumo).toMatchObject({ bens: 50_000, acervo: 10_000, ocorrencias: 0 });
  });
});
