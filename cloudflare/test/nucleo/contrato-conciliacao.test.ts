import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  classificarCelula,
  conciliar,
  impressaoResultado,
  VERSAO_REGRAS,
  type ConjuntoEquivalencias,
  type LadoConciliacao,
} from "../../src/nucleo/conciliacao.js";
import { chaveBusca } from "../../src/nucleo/normalizacao.js";
import type { CampoComparavel } from "../../src/tipos.js";

interface LadoBruto {
  nome: string;
  semNumero: number;
  vagos: number;
  itens: Array<{ patrimonio: string; linha: number; campos: Partial<Record<CampoComparavel, string>> }>;
}

const contrato = JSON.parse(
  readFileSync(new URL("../../../contrato/conciliacao.json", import.meta.url), "utf8"),
);

function lado(bruto: LadoBruto): LadoConciliacao {
  return {
    nome: bruto.nome,
    semNumero: bruto.semNumero,
    vagos: bruto.vagos,
    itens: bruto.itens.map((i) => ({ ...i, busca: chaveBusca(i.patrimonio) })),
  };
}

describe("contrato de conciliação", () => {
  it("usa a versão de regras do contrato", () => {
    expect(VERSAO_REGRAS).toBe(contrato.versaoRegras);
  });

  for (const caso of contrato.casos) {
    it(caso.nome, async () => {
      const r = conciliar(lado(caso.a), lado(caso.b), {
        campos: caso.opcoes.campos,
        semente: caso.opcoes.semente,
        amostraPorEstrato: caso.opcoes.amostraPorEstrato,
        equivalencias: caso.opcoes.equivalencias as ConjuntoEquivalencias,
      });
      const e = caso.esperado;
      expect(r.linhas.map((l) => [l.busca, l.status, r.campos.map((c) => l.celulas[c]?.classe).filter(Boolean)])).toEqual(
        e.linhas.map(([b, s, cl]: [string, string, string[]]) => [b, s, cl]),
      );
      expect(r.contagem).toEqual(e.contagem);
      expect(r.repeticoes.map((x) => [x.lado, x.busca, x.tipo, x.ocorrencias.map((o) => o.linha)])).toEqual(e.repeticoes);
      expect(r.linhas.filter((l) => l.atipico).map((l) => l.busca)).toEqual(e.atipicos);
      for (const [busca, motivo] of Object.entries(e.motivos)) {
        const l = r.linhas.find((x) => x.busca === busca)!;
        expect(Object.values(l.celulas).find((c) => c?.classe === "sugestao")?.motivo).toBe(motivo);
      }
      for (const [busca, regra] of Object.entries(e.regras)) {
        const l = r.linhas.find((x) => x.busca === busca)!;
        expect(Object.values(l.celulas).find((c) => c?.classe === "equivalente")?.regra).toBe(regra);
      }
      expect(Object.fromEntries(r.metricas.map((m) => [m.id, [m.numerador, m.denominador]]))).toEqual(e.metricas);
      expect(r.verificacoes.every((v) => v.ok)).toBe(true);
      expect(r.amostra.map((a) => [a.estrato, a.linha.busca])).toEqual(e.amostra);
      expect(await impressaoResultado(r)).toBe(e.impressao);
    });
  }

  it("letra isolada não é sigla; sigla de duas letras é sugestão", () => {
    expect(classificarCelula("localizacao", "A", "Almoxarifado", new Map()).classe).toBe("diverge");
    expect(classificarCelula("unidade", "SG", "Secretaria Geral", new Map()).classe).toBe("sugestao");
  });
});
