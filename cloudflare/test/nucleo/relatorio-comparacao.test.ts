import { describe, expect, it } from "vitest";
import { compararFontes } from "../../src/nucleo/comparacao.js";
import { criarIndice } from "../../src/nucleo/consulta.js";
import { gerarXlsxAbas, nomesAbasValidos } from "../../src/nucleo/exportacao.js";
import { chaveBusca } from "../../src/nucleo/normalizacao.js";
import { COR_DIVERGENTE, montarRelatorioComparacao } from "../../src/nucleo/relatorio-comparacao.js";
import type { CampoComparavel, Item, Retrato } from "../../src/tipos.js";

const item = (patrimonio: string, campos: Partial<Record<CampoComparavel, string>>, linha = 2): Item => ({
  chave: patrimonio,
  patrimonio,
  busca: chaveBusca(patrimonio),
  campos,
  dados: {},
  linha,
});
const retrato = (fonte: string, itens: Item[]): Retrato =>
  ({ versao: 1, fonte, coleta: 1, itens, colunas: [] }) as unknown as Retrato;

describe("relatório completo da comparação", () => {
  const indice = criarIndice([
    retrato("cgph", [
      item("00123", { descricao: "Mesa", localizacao: "Sala 1", unidade: "CGPH", situacao: "Bom" }, 5),
      item("456", { descricao: "Cadeira", localizacao: "Sala 2", unidade: "CGPH", situacao: "Bom" }, 6),
      item("999", { descricao: "Quadro", localizacao: "Sala 9" }, 7),
    ]),
    retrato("cpat", [
      item("123", { localizacao: "SALA 1", unidade: "cgph", situacao: "bom" }, 10),
      item("456", { localizacao: "Sala 3", unidade: "CGPH", situacao: "Ruim" }, 11),
      item("555", { descricao: "Estante", localizacao: "Depósito" }, 12),
    ]),
  ]);
  const campos: CampoComparavel[] = ["localizacao", "unidade", "situacao"];
  const comp = compararFontes(indice, "cgph", "cpat", { campos });
  const abas = montarRelatorioComparacao(comp, { nomeA: "CGPH", nomeB: "CPAT", campos, geradoEm: "hoje" });

  it("tem as mesmas abas da ferramenta Python", () => {
    expect(abas.map((a) => a.nome)).toEqual(["Resumo", "Divergências", "Só na CGPH", "Só na CPAT"]);
  });

  it("lista só os divergentes, com o que diverge e as células destacadas", () => {
    const div = abas[1]!;
    expect(div.linhas).toEqual([
      ["456", "Localização, Situação", "Cadeira", "Sala 2", "Sala 3", "CGPH", "CGPH", "Bom", "Ruim", 6, 11],
    ]);
    expect(div.coresFundo![0]).toEqual([
      undefined, undefined, undefined, COR_DIVERGENTE, COR_DIVERGENTE, undefined, undefined,
      COR_DIVERGENTE, COR_DIVERGENTE, undefined, undefined,
    ]);
  });

  it("lista os exclusivos de cada lado e resume as contagens", () => {
    expect(abas[2]!.linhas).toEqual([["999", "Quadro", "Sala 9", "", "", 7]]);
    expect(abas[3]!.linhas).toEqual([["555", "Estante", "Depósito", "", "", 12]]);
    const resumo = new Map(abas[0]!.linhas.map((l) => [l[0], l.slice(1)]));
    expect(resumo.get("Bens nas duas planilhas")).toEqual([2, 2]);
    expect(resumo.get("Bens com divergência")?.[0]).toBe(1);
    expect(resumo.get("  divergem em Localização")?.[0]).toBe(1);
    expect(resumo.get("Bens iguais nos campos comparados")?.[0]).toBe(1);
  });

  it("gera um xlsx válido e nomes de aba aceitos pelo Excel", async () => {
    const blob = await gerarXlsxAbas(abas);
    expect(blob.size).toBeGreaterThan(1000);
    expect(nomesAbasValidos(["Só na CG/PH[1]", "Resumo", "resumo", "x".repeat(40)])).toEqual([
      "Só na CG-PH-1-", "Resumo", "resumo (2)", "x".repeat(31),
    ]);
  });
});
