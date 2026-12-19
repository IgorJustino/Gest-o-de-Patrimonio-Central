import { describe, expect, it } from "vitest";
import {
  acharCabecalho,
  chaveTitulo,
  consolidar,
  inferirPostos,
  montarRelatorioConsolidacao,
  CONTA_ACERVO,
  OPCOES_CONSOLIDACAO_PADRAO,
  type ArquivoLido,
} from "../../src/nucleo/consolidacao.js";

const CAB = ["Nº Patrimônio", "Descrição", "Localização", "Valor"];

function arquivo(caminho: string, abas: Array<[string, unknown[][]]>, sha = caminho): ArquivoLido {
  return { caminho, tamanho: 100, sha256: sha, abas: abas.map(([nome, linhas]) => ({ nome, linhas })) };
}

describe("consolidação", () => {
  it("infere o posto pela pasta depois da raiz comum", () => {
    const p = inferirPostos([
      "Documentos/Embaixada em Roma/Inventário.xlsx",
      "Documentos/Consulado em Miami/2026/bens.xlsx",
      "Documentos/solto.xlsx",
    ]);
    expect(p.get("Documentos/Embaixada em Roma/Inventário.xlsx")).toBe("Embaixada em Roma");
    expect(p.get("Documentos/Consulado em Miami/2026/bens.xlsx")).toBe("Consulado em Miami");
    expect(p.get("Documentos/solto.xlsx")).toBe("solto");
  });

  it("trata Nº, N°, No. e Número de como o mesmo título", () => {
    const chaves = ["Nº Patrimônio", "N° Patrimônio", "No. Patrimônio", "Número de Patrimônio", "Nr Patrimônio"].map(chaveTitulo);
    expect(new Set(chaves)).toEqual(new Set(["numero patrimonio"]));
    expect(chaveTitulo("Nome")).toBe("nome");
  });

  it("acha o cabeçalho abaixo de um título e ignora linhas de dados", () => {
    const linhas = [["INVENTÁRIO DE BENS — EMBAIXADA"], [], CAB, ["001", "Mesa", "Sala 1", 1500]];
    expect(acharCabecalho(linhas)).toBe(2);
    expect(acharCabecalho([["só um título"], [1, 2, 3]])).toBeNull();
  });

  it("junta abas do mesmo modelo, sem perder colunas, e confere os totais", () => {
    const r = consolidar([
      arquivo("Roma/inv.xlsx", [
        [
          "Móveis",
          [["Inventário"], CAB, ["001", "Mesa", "Sala 1", 1500], [], CAB, ["002", "Cadeira", "Sala 2", 300]],
        ],
      ]),
      // Mesmo modelo com grafia diferente, uma coluna a menos, uma a mais e uma sem título.
      arquivo("Miami/inv.xlsx", [
        [
          "Moveis",
          [
            ["N° Patrimônio", "DESCRIÇÃO", "Localizacao", "Observação"],
            ["010", "Sofá", "Hall", "Novo", "anotação solta"],
          ],
        ],
      ]),
      // Outro modelo: vira tabela separada.
      arquivo("Roma/acervo.xlsx", [["Acervo", [["Tombo", "Título", "Autor", "Técnica"], ["T-1", "Paisagem", "Fulano", "Óleo"]]]]),
    ]);
    expect(r.tabelas).toHaveLength(2);
    const moveis = r.tabelas.find((t) => t.abas === 2)!;
    expect(["Móveis", "Moveis"]).toContain(moveis.nome);
    expect(moveis.linhas.map((l) => [l.posto, l.linha, l.valores.get("descricao")])).toEqual([
      ["Miami", 2, "Sofá"],
      ["Roma", 3, "Mesa"],
      ["Roma", 6, "Cadeira"],
    ]);
    // Todas as colunas, inclusive a extra e a sem título.
    expect(moveis.colunas.map((c) => c.titulo)).toEqual(
      expect.arrayContaining(["Valor", "Observação", "(sem título) coluna E"]),
    );
    expect(moveis.linhas[0]!.valores.get("(sem titulo) E")).toBe("anotação solta");
    // Número continua número.
    expect(moveis.linhas[1]!.valores.get("valor")).toBe(1500);
    const roma = r.abas.find((a) => a.arquivo === "Roma/inv.xlsx")!;
    expect([roma.lidas, roma.incluidas, roma.vazias, roma.cabecalhoRepetido]).toEqual([4, 2, 1, 1]);
    expect(r.verificacoes.every((v) => v.ok)).toBe(true);
  });

  it("arquivo idêntico entra uma vez e patrimônio repetido é classificado", () => {
    const linhas: unknown[][] = [CAB, ["001", "Mesa", "Sala 1", 10], ["1", "Mesa", "Sala 1", 10], ["002", "A", "X", 1]];
    const r = consolidar([
      arquivo("Roma/a.xlsx", [["Móveis", linhas]], "h1"),
      arquivo("Roma/copia de a.xlsx", [["Móveis", linhas]], "h1"),
      arquivo("Paris/b.xlsx", [["Móveis", [CAB, ["002", "B", "Y", 1]]]], "h2"),
    ]);
    expect(r.arquivos.map((a) => [a.caminho, a.situacao])).toEqual([
      ["Paris/b.xlsx", "lido"],
      ["Roma/a.xlsx", "lido"],
      ["Roma/copia de a.xlsx", "repetido"],
    ]);
    expect(r.tabelas[0]!.linhas).toHaveLength(4);
    const tipos = Object.fromEntries(r.repeticoes.map((x) => [x.patrimonio, x.tipo]));
    expect(tipos).toEqual({ "002": "conflitante", "001": "identica" });
    expect(r.verificacoes.every((v) => v.ok)).toBe(true);
  });

  it("separa linha de total e dá à tabela o nome de aba mais comum", () => {
    const r = consolidar([
      arquivo("A/x.xlsx", [["Móveis", [CAB, ["1", "Mesa", "S", 10], ["Total", "", "", 10]]]]),
      arquivo("B/y.xlsx", [["Moveis", [CAB, ["2", "Cadeira", "S", 5]]]]),
      arquivo("C/z.xlsx", [["Planilha1", [CAB, ["3", "Sofá", "S", 7]]]]),
    ]);
    expect(r.tabelas.map((t) => t.nome)).toEqual(["Móveis"]);
    expect(r.tabelas[0]!.linhas).toHaveLength(3);
    expect(r.abas.find((a) => a.arquivo === "A/x.xlsx")!.totais).toBe(1);
    expect(r.verificacoes.every((v) => v.ok)).toBe(true);
  });

  it("registra aba sem cabeçalho e arquivo com erro sem quebrar", () => {
    const r = consolidar([
      { caminho: "X/velho.xls", tamanho: 1, sha256: "e", abas: [], erro: "Formato .xls não suportado." },
      arquivo("Y/a.xlsx", [["Notas", [["texto solto"]]], ["Vazia", []]]),
    ]);
    expect(r.arquivos.map((a) => a.situacao)).toEqual(["erro", "lido"]);
    expect(r.abas.map((a) => a.motivo)).toEqual(["Cabeçalho não encontrado nas primeiras 50 linhas.", "Aba vazia."]);
    const abas = montarRelatorioConsolidacao(r, "agora");
    expect(abas.map((a) => a.nome)).toEqual(["Resumo", "Arquivos", "Abas", "Colunas", "Repetições", "Metodologia"]);
  });

  it("só acervo: mantém a conta 123110406, conta as outras e esvazia abas sem a coluna Conta", () => {
    const cab = ["Número", "Conta SIAFI", "Descrição", "Data de baixa"];
    const r = consolidar(
      [
        arquivo("Postos/Roma (E)/inv.xlsx", [
          [
            "Inventário",
            [
              cab,
              [1, 123110406, "Tela a óleo", ""],
              [2, 123110402, "Mesa", ""],
              [3, "1.2.3.1.1.04.06", "Escultura", ""],
              [],
              [4, 123110406, "Gravura baixada", "01/01/2024"],
            ],
          ],
        ]),
        arquivo("Postos/Roma (E)/Imóveis/reg.xlsx", [["Registro Imóveis", [["Endereço", "Área"], ["Via Roma 1", 300]]]]),
      ],
      { ...OPCOES_CONSOLIDACAO_PADRAO, contas: [CONTA_ACERVO] },
    );
    const inv = r.tabelas.find((t) => t.nome === "Inventário")!;
    expect(inv.linhas.map((l) => [l.valores.get("descricao"), l.linha])).toEqual([
      ["Tela a óleo", 2],
      ["Escultura", 4],
    ]);
    const aba = r.abas.find((a) => a.aba === "Inventário")!;
    expect([aba.lidas, aba.incluidas, aba.vazias, aba.baixadas, aba.outrasContas]).toEqual([5, 2, 1, 1, 1]);
    const imoveis = r.abas.find((a) => a.aba === "Registro Imóveis")!;
    expect([imoveis.incluidas, imoveis.outrasContas]).toEqual([0, 1]);
    expect(r.verificacoes.every((v) => v.ok)).toBe(true);
  });
});
