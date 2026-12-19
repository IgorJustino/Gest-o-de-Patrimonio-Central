import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { conciliar, impressaoResultado, type LadoConciliacao } from "../../src/nucleo/conciliacao.js";
import { gerarXlsxAbas, letraColuna, nomesAbasValidos } from "../../src/nucleo/exportacao.js";
import { chaveBusca } from "../../src/nucleo/normalizacao.js";
import { montarRelatorioConciliacao, type OrigemPlanilha } from "../../src/nucleo/relatorio-comparacao.js";

const contrato = JSON.parse(readFileSync(new URL("../../../contrato/conciliacao.json", import.meta.url), "utf8"));
const caso = contrato.casos[0];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lado = (b: any): LadoConciliacao => ({ ...b, itens: b.itens.map((i: any) => ({ ...i, busca: chaveBusca(i.patrimonio) })) });
const origem = (arquivo: string): OrigemPlanilha => ({
  arquivo,
  tamanho: 10,
  sha256: "0".repeat(64),
  aba: "Plan1",
  linhaCabecalho: 1,
  colunas: "automática",
});

async function montar() {
  const r = conciliar(lado(caso.a), lado(caso.b), caso.opcoes);
  const abas = montarRelatorioConciliacao(r, {
    origemA: origem("a.xlsx"),
    origemB: origem("b.xlsx"),
    impressao: await impressaoResultado(r),
    geradoEm: "hoje",
  });
  return { r, abas };
}

describe("relatório de conciliação", () => {
  it("tem as abas e linhas do contrato (as mesmas do comparar.py)", async () => {
    const { abas } = await montar();
    expect(abas.map((a) => [a.nome, a.linhas.length])).toEqual(caso.esperado.abas);
  });

  it("separa as camadas e oferece a decisão em lista", async () => {
    const { abas } = await montar();
    const sug = abas.find((a) => a.nome === "Sugestões")!;
    const motivo = sug.cabecalho.indexOf("Motivo da sugestão");
    expect(sug.linhas.map((l) => [l[0], l[motivo]])).toEqual([
      ["3", "Unidade: Valor de A contido no de B"],
      ["4", "Localização: Difere só por espaços"],
      ["13", "Localização: Mesmas partes em outra ordem"],
      ["14", "Unidade: Possível sigla"],
    ]);
    expect(sug.listas).toEqual([{ coluna: motivo + 1, opcoes: ["Aprovar equivalência", "Divergência real", "Analisar"] }]);
    const amb = abas.find((a) => a.nome === "Ambíguos")!;
    expect(amb.linhas.map((l) => [l[1], (l[2] as { numero: number }).numero, l.at(-1)])).toEqual([
      ["CGPH", 11, "Repetição conflitante"],
      ["CGPH", 12, "Repetição conflitante"],
      ["CPAT", 11, "Sem repetição"],
    ]);
    const painel = abas[0]!;
    const verificacoes = painel.linhas.filter((l) => l[1] === "OK" || l[1] === "FALHA");
    expect(verificacoes.length).toBeGreaterThan(5);
    expect(verificacoes.every((l) => l[1] === "OK")).toBe(true);
  });

  it("grava filtro, listas de opções e fórmulas no xlsx", async () => {
    const { abas } = await montar();
    const zip = unzipSync(new Uint8Array(await (await gerarXlsxAbas(abas)).arrayBuffer()));
    const div = strFromU8(zip["xl/worksheets/sheet2.xml"]!);
    const colDecisao = letraColuna(abas[1]!.cabecalho.indexOf("Decisão"));
    expect(div).toContain(`<autoFilter ref="A1:${letraColuna(abas[1]!.cabecalho.length - 1)}2"/>`);
    expect(div).toContain(`sqref="${colDecisao}2:${colDecisao}2"`);
    expect(div).not.toContain("tabSelected");
    const painel = strFromU8(zip["xl/worksheets/sheet1.xml"]!);
    expect(painel).toContain(`<f>COUNTIF('Divergências'!${colDecisao}2:${colDecisao}2,"?*")</f>`);
    expect(painel).toMatch(/<f>IFERROR\(\(1\*B\d+\)/);
    expect(strFromU8(zip["xl/workbook.xml"]!)).toContain("_xlnm._FilterDatabase");
  });

  it("valida nomes de aba para o Excel", () => {
    expect(nomesAbasValidos(["Só em CG/PH[1]", "Resumo", "resumo", "x".repeat(40)])).toEqual([
      "Só em CG-PH-1-",
      "Resumo",
      "resumo (2)",
      "x".repeat(31),
    ]);
    expect([letraColuna(0), letraColuna(25), letraColuna(26), letraColuna(701)]).toEqual(["A", "Z", "AA", "ZZ"]);
  });
});
