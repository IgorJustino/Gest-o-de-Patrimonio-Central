import { describe, expect, it } from "vitest";
import { compararRetrato } from "../../src/nucleo/diferenca.js";
import type { Item, Leitura, Retrato } from "../../src/tipos.js";

function criarItem(
  chave: string,
  patrimonio: string,
  busca: string,
  dados: Record<string, string>,
): Item {
  return { chave, patrimonio, busca, campos: {}, dados, linha: 2 };
}

function criarRetrato(colunas: string[], itens: Item[]): Retrato {
  return {
    versao: 1,
    fonte: "a",
    coleta: 1,
    geradoEm: "2026-01-01T00:00:00Z",
    arquivo: { nome: "a.csv", tamanho: 10, sha256: "0".repeat(64) },
    impressao: "0".repeat(64) + ":" + "0".repeat(16),
    aba: null,
    linhaCabecalho: 1,
    colunas,
    itens,
  };
}

function criarLeitura(colunas: string[], itens: Item[]): Leitura {
  return {
    aba: null,
    linhaCabecalho: 1,
    colunas,
    mapa: { patrimonio: "Número" },
    itens,
    avisos: [],
    semNumero: 0,
    repetidos: 0,
    vagos: 0,
  };
}

describe("diferenca", () => {
  it("marca carga inicial quando não há retrato anterior", () => {
    const leitura = criarLeitura(["Número", "Descrição"], [criarItem("10", "10", "10", { Número: "10", Descrição: "Mesa" })]);
    const diff = compararRetrato(null, leitura);

    expect(diff.inicial).toBe(true);
    expect(diff.alteracoes).toEqual([]);
    expect(diff.bloqueio).toBeNull();
    expect(diff.avisos[0]).toContain("Carga inicial");
  });

  it("registra incluídos, removidos e alterados por coluna", () => {
    const anterior = criarRetrato(
      ["Número", "Descrição", "Local"],
      [
        criarItem("10", "10", "10", { Número: "10", Descrição: "Mesa", Local: "Sala 1" }),
        criarItem("20", "20", "20", { Número: "20", Descrição: "Cadeira", Local: "Sala 2" }),
      ],
    );
    const leitura = criarLeitura(
      ["Número", "Descrição", "Local"],
      [
        criarItem("10", "10", "10", { Número: "10", Descrição: "Mesa redonda", Local: "Sala 3" }),
        criarItem("30", "30", "30", { Número: "30", Descrição: "Estante", Local: "Sala 4" }),
      ],
    );

    const diff = compararRetrato(anterior, leitura);

    expect(diff.inicial).toBe(false);
    expect(diff.incluidos).toBe(1);
    expect(diff.removidos).toBe(1);
    expect(diff.alterados).toBe(1);
    expect(diff.bloqueio).toBeNull();
    expect(diff.alteracoes).toEqual([
      { chave: "10", busca: "10", tipo: "alterado", campo: "Descrição", antes: "Mesa", depois: "Mesa redonda" },
      { chave: "10", busca: "10", tipo: "alterado", campo: "Local", antes: "Sala 1", depois: "Sala 3" },
      { chave: "30", busca: "30", tipo: "incluido", campo: null, antes: null, depois: null },
      { chave: "20", busca: "20", tipo: "removido", campo: null, antes: null, depois: null },
    ]);
  });

  it("avisa colunas novas e retiradas sem gerar alterações em massa", () => {
    const anterior = criarRetrato(
      ["Número", "Descrição", "Observação"],
      [
        criarItem("10", "10", "10", { Número: "10", Descrição: "Mesa", Observação: "A" }),
        criarItem("20", "20", "20", { Número: "20", Descrição: "Cadeira", Observação: "B" }),
      ],
    );
    const leitura = criarLeitura(
      ["Número", "Descrição", "Conservação"],
      [
        criarItem("10", "10", "10", { Número: "10", Descrição: "Mesa", Conservação: "Boa" }),
        criarItem("20", "20", "20", { Número: "20", Descrição: "Cadeira", Conservação: "Regular" }),
      ],
    );

    const diff = compararRetrato(anterior, leitura);

    expect(diff.colunasNovas).toEqual(["Conservação"]);
    expect(diff.colunasRetiradas).toEqual(["Observação"]);
    expect(diff.alteracoes).toEqual([]);
    expect(diff.avisos.some((a) => a.includes("Colunas novas"))).toBe(true);
    expect(diff.avisos.some((a) => a.includes("Colunas retiradas"))).toBe(true);
  });

  it("ativa trava de segurança apenas quando removidos > 20 e > 30%", () => {
    const itens40 = Array.from({ length: 40 }, (_, i) =>
      criarItem(String(i), String(i), String(i), { Número: String(i), Descrição: "Mesa" }),
    );
    const retrato40 = criarRetrato(["Número", "Descrição"], itens40);

    const diff25 = compararRetrato(retrato40, criarLeitura(["Número", "Descrição"], itens40.slice(25)));
    expect(diff25.removidos).toBe(25);
    expect(diff25.bloqueio).not.toBeNull();
    expect(diff25.bloqueio).toContain("25 dos 40");

    const diff5 = compararRetrato(retrato40, criarLeitura(["Número", "Descrição"], itens40.slice(5)));
    expect(diff5.removidos).toBe(5);
    expect(diff5.bloqueio).toBeNull();

    const diff20 = compararRetrato(retrato40, criarLeitura(["Número", "Descrição"], itens40.slice(20)));
    expect(diff20.removidos).toBe(20);
    expect(diff20.bloqueio).toBeNull();

    const itens70 = Array.from({ length: 70 }, (_, i) =>
      criarItem(String(i), String(i), String(i), { Número: String(i), Descrição: "Mesa" }),
    );
    const diff21de70 = compararRetrato(
      criarRetrato(["Número", "Descrição"], itens70),
      criarLeitura(["Número", "Descrição"], itens70.slice(21)),
    );
    expect(diff21de70.removidos).toBe(21);
    expect(diff21de70.bloqueio).toBeNull();
  });

  it("avisa e exige confirmação quando alteracoes.length > 30000", () => {
    const itensAntes = Array.from({ length: 30001 }, (_, i) =>
      criarItem(String(i), String(i), String(i), { Número: String(i), Descrição: "Antes" }),
    );
    const itensDepois = Array.from({ length: 30001 }, (_, i) =>
      criarItem(String(i), String(i), String(i), { Número: String(i), Descrição: "Depois" }),
    );
    const diff = compararRetrato(
      criarRetrato(["Número", "Descrição"], itensAntes),
      criarLeitura(["Número", "Descrição"], itensDepois),
    );

    expect(diff.alteracoes).toHaveLength(30001);
    expect(diff.avisos.some((a) => a.includes("limite diário de gravações"))).toBe(true);
    expect(diff.bloqueio).not.toBeNull();
    expect(diff.bloqueio).toContain("limite diário de gravações");
  });
});
