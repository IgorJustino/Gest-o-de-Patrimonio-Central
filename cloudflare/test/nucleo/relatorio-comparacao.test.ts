import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { conciliar, impressaoResultado, type LadoConciliacao } from "../../src/nucleo/conciliacao.js";
import { gerarXlsxAbas, letraColuna, nomesAbasValidos } from "../../src/nucleo/exportacao.js";
import { chaveBusca } from "../../src/nucleo/normalizacao.js";
import { formulaRevocacao, montarRelatorioConciliacao, type OrigemPlanilha } from "../../src/nucleo/relatorio-comparacao.js";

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
    const faixa = `'Divergências'!${colDecisao}2:${colDecisao}2`;
    // "Analisar" não confirma divergência.
    // Só "Corrigir ..." confirma; "Analisar" e "Equivalente (propor regra)" não.
    expect(painel).toContain(`<f>COUNTIF(${faixa},"Corrigir*")</f>`);
    // A revocação inclui as sugestões (falsos negativos possíveis), não só os iguais.
    // Sugestões (4), incompletos (1), equivalentes (1) e iguais (3) entram como possíveis perdidos.
    expect(painel).toMatch(
      /<f>IFERROR\(\(1\*B\d+\)\/\(\(1\*B\d+\)\+\(4\*\(1-B\d+\)\)\+\(1\*\(1-B\d+\)\)\+\(1\*\(1-B\d+\)\)\+\(3\*\(1-B\d+\)\)\),""\)<\/f>/,
    );
    // O acerto conta só Correto e Incorreto, não qualquer texto.
    expect(painel).toContain(',"Correto")+COUNTIFS(');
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

  it("corta o nome da aba sem partir caractere e omite lista acima de 255", async () => {
    // O Excel conta 31 unidades UTF-16: o caractere fora do plano básico (2 unidades) não cabe.
    const [nome, comApostrofo] = nomesAbasValidos(["A".repeat(30) + "𐐀𐐀", "'CGPH'"]);
    expect(nome).toBe("A".repeat(30));
    expect(comApostrofo).toBe("CGPH");
    const [curto] = nomesAbasValidos(["A".repeat(29) + "𐐀𐐀"]);
    expect(curto).toBe("A".repeat(29) + "𐐀");
    await gerarXlsxAbas([{ nome: "A".repeat(29) + "𐐀𐐀", cabecalho: ["a"], linhas: [["1"]] }]);
    const longa = Array.from({ length: 30 }, (_, i) => `Opção número ${i}`);
    const zip = unzipSync(
      new Uint8Array(
        await (
          await gerarXlsxAbas([{ nome: "X", cabecalho: ["a"], linhas: [["1"]], listas: [{ coluna: 0, opcoes: longa }] }])
        ).arrayBuffer(),
      ),
    );
    expect(strFromU8(zip["xl/worksheets/sheet1.xml"]!)).not.toContain("dataValidation");
  });

  it("cobertura sem registro das linhas ignoradas fica não registrada", async () => {
    const r = conciliar({ ...lado(caso.a), ignoradasConhecidas: false }, lado(caso.b), caso.opcoes);
    expect(r.metricas.find((m) => m.id === "cobertura_a")!.numerador).toBeNull();
    const abas = montarRelatorioConciliacao(r, {
      origemA: origem("a"),
      origemB: origem("b"),
      impressao: await impressaoResultado(r),
      geradoEm: "h",
    });
    expect(abas[0]!.linhas.find((l) => String(l[0]).startsWith("Cobertura (CGPH)"))![1]).toBe("não registrado");
  });

  it("revocação ignora estratos vazios e sem divergentes não dá erro", () => {
    const zero = { divergente: 0, sugestao: 0, ambiguo: 0, incompleto: 0, equivalente: 0, igual: 0, so_a: 0, so_b: 0 };
    const acerto = (e: string) => `P_${e}`;
    expect(formulaRevocacao({ ...zero, divergente: 20, igual: 200 }, acerto)).toBe(
      'IFERROR((20*P_divergente)/((20*P_divergente)+(200*(1-P_igual))),"")',
    );
    expect(formulaRevocacao({ ...zero, igual: 5 }, acerto)).toBe('IFERROR(0/(0+(5*(1-P_igual))),"")');
  });

  it("escapa curingas no critério do estrato", async () => {
    const r = conciliar({ ...lado(caso.a), nome: "CG*" }, { ...lado(caso.b), nome: "CG1" }, caso.opcoes);
    const abas = montarRelatorioConciliacao(r, {
      origemA: origem("a"),
      origemB: origem("b"),
      impressao: await impressaoResultado(r),
      geradoEm: "h",
    });
    const formulas = JSON.stringify(abas[0]!.linhas);
    expect(formulas).toContain('Amostra!$A:$A,\\"Só em CG~*\\"');
  });

  it("Ambíguos não repete a descrição quando ela é comparada", async () => {
    const r = conciliar(lado(caso.a), lado(caso.b), { ...caso.opcoes, campos: ["descricao", "localizacao"] });
    const abas = montarRelatorioConciliacao(r, {
      origemA: origem("a"),
      origemB: origem("b"),
      impressao: await impressaoResultado(r),
      geradoEm: "h",
    });
    const cab = abas.find((a) => a.nome === "Ambíguos")!.cabecalho;
    expect(cab.filter((c) => c === "Descrição")).toHaveLength(1);
  });

  it("mostra o patrimônio como está em cada planilha", async () => {
    const { abas } = await montar();
    const iguais = abas.find((a) => a.nome === "Iguais")!;
    expect(iguais.cabecalho.slice(0, 2)).toEqual(["Patrimônio (CGPH)", "Patrimônio (CPAT)"]);
    expect(iguais.linhas.find((l) => l[0] === "1")!.slice(0, 2)).toEqual(["1", "001"]);
  });
});
