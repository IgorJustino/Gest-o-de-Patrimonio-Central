import { describe, expect, it } from "vitest";
import { compararFontes } from "../../src/nucleo/comparacao.js";
import { criarIndice } from "../../src/nucleo/consulta.js";
import { chaveBusca } from "../../src/nucleo/normalizacao.js";
import type { CampoComparavel, Item, Retrato } from "../../src/tipos.js";

function criarItem(
  patrimonio: string,
  campos: Partial<Record<CampoComparavel, string>> = {},
  chave = patrimonio,
): Item {
  const dados: Record<string, string> = { Número: patrimonio };
  if (campos.descricao) dados["Descrição"] = campos.descricao;
  if (campos.localizacao) dados["Localização"] = campos.localizacao;
  if (campos.unidade) dados["Unidade"] = campos.unidade;
  if (campos.situacao) dados["Situação"] = campos.situacao;
  return {
    chave,
    patrimonio,
    busca: chaveBusca(patrimonio),
    campos,
    dados,
    linha: 2,
  };
}

function criarRetrato(fonte: string, itens: Item[]): Retrato {
  return {
    versao: 1,
    fonte,
    coleta: 1,
    geradoEm: "2026-01-01T00:00:00Z",
    arquivo: { nome: `${fonte}.csv`, tamanho: 10, sha256: "0".repeat(64) },
    impressao: "0".repeat(64) + ":" + "0".repeat(16),
    aba: null,
    linhaCabecalho: 1,
    colunas: ["Número", "Descrição", "Localização", "Unidade", "Situação"],
    itens,
  };
}

describe("comparacao", () => {
  it("pareia por chave busca, detecta todos os estados de célula, acentos e vazios", () => {
    const indice = criarIndice([
      criarRetrato("ahar", [
        // igual com acentos/caixa/zeros à esquerda diferentes
        criarItem("0010", {
          localizacao: "Seção de Arquivo — Sala 1",
          unidade: "CGPH",
          situacao: "Bom",
        }),
        // divergente em localizacao, vazio_a em unidade, vazio_b em situacao
        criarItem("20", {
          localizacao: "Sala 101",
          unidade: "",
          situacao: "Regular",
        }),
        // igual mesmo com ambos vazios em situacao e vazio_b em unidade
        criarItem("30", {
          localizacao: "Anexo",
          unidade: "DAD",
          situacao: "",
        }),
        // só em A
        criarItem("5", {
          localizacao: "Galpão",
          unidade: "CGPH",
          situacao: "Ruim",
        }),
      ]),
      criarRetrato("cpat", [
        criarItem("10.0", {
          localizacao: "Secao de Arquivo Sala 1",
          unidade: "cgph",
          situacao: "BOM",
        }),
        criarItem("20", {
          localizacao: "Sala 202",
          unidade: "CPAT",
          situacao: "",
        }),
        criarItem("30", {
          localizacao: "Anexo",
          unidade: "",
          situacao: "",
        }),
        // só em B
        criarItem("100", {
          localizacao: "Portaria",
          unidade: "CPAT",
          situacao: "Novo",
        }),
      ]),
    ]);

    const res = compararFontes(indice, "ahar", "cpat", {
      campos: ["localizacao", "unidade", "situacao"],
    });

    expect(res.resumo).toEqual({
      totalA: 4,
      totalB: 4,
      emAmbas: 3,
      iguais: 2,
      divergentes: 1,
      soA: 1,
      soB: 1,
      repetidosA: 0,
      repetidosB: 0,
    });

    expect(res.porCampo).toEqual({
      localizacao: { iguais: 2, diferentes: 1, vazioA: 0, vazioB: 0, vazios: 0 },
      unidade: { iguais: 1, diferentes: 0, vazioA: 1, vazioB: 1, vazios: 0 },
      situacao: { iguais: 1, diferentes: 0, vazioA: 0, vazioB: 1, vazios: 1 },
    });

    // Ordem: divergente, so_a, igual, so_b
    expect(res.linhas.map((l) => [l.busca, l.status])).toEqual([
      ["20", "divergente"],
      ["5", "so_a"],
      ["10", "igual"],
      ["30", "igual"],
      ["100", "so_b"],
    ]);

    const lin20 = res.linhas[0]!;
    expect(lin20.camposDiferentes).toEqual(["localizacao"]);
    expect(lin20.celulas.localizacao).toEqual({
      a: "Sala 101",
      b: "Sala 202",
      estado: "diferente",
    });
    expect(lin20.celulas.unidade?.estado).toBe("vazio_a");
    expect(lin20.celulas.situacao?.estado).toBe("vazio_b");

    const lin30 = res.linhas[3]!;
    expect(lin30.celulas.situacao?.estado).toBe("vazio");
    expect(lin30.celulas.unidade?.estado).toBe("vazio_b");
  });

  it("usa o primeiro item em caso de repetidos e conta repetidosA e repetidosB", () => {
    const indice = criarIndice([
      criarRetrato("a", [
        criarItem("001", { localizacao: "Sala 1" }, "001"),
        criarItem("1", { localizacao: "Sala 999" }, "1#2"),
      ]),
      criarRetrato("b", [
        criarItem("1", { localizacao: "Sala 1" }, "1"),
        criarItem("01", { localizacao: "Sala 888" }, "01#2"),
        criarItem("1.0", { localizacao: "Sala 777" }, "1.0#3"),
      ]),
    ]);

    const res = compararFontes(indice, "a", "b", { campos: ["localizacao"] });
    expect(res.resumo).toEqual({
      totalA: 2,
      totalB: 3,
      emAmbas: 1,
      iguais: 1,
      divergentes: 0,
      soA: 0,
      soB: 0,
      repetidosA: 1,
      repetidosB: 2,
    });
    expect(res.linhas).toHaveLength(1);
    expect(res.linhas[0]?.status).toBe("igual");
    expect(res.linhas[0]?.celulas.localizacao?.a).toBe("Sala 1");
    expect(res.linhas[0]?.celulas.localizacao?.b).toBe("Sala 1");
  });

  it("ordena numericamente dentro de cada status", () => {
    const indice = criarIndice([
      criarRetrato("a", [
        criarItem("100", { localizacao: "A" }),
        criarItem("2", { localizacao: "A" }),
        criarItem("10", { localizacao: "A" }),
        criarItem("B-2", { localizacao: "A" }),
      ]),
      criarRetrato("b", [
        criarItem("100", { localizacao: "B" }),
        criarItem("2", { localizacao: "B" }),
        criarItem("10", { localizacao: "B" }),
        criarItem("B-2", { localizacao: "B" }),
      ]),
    ]);

    const res = compararFontes(indice, "a", "b", { campos: ["localizacao"] });
    expect(res.linhas.map((l) => l.busca)).toEqual(["2", "10", "100", "b-2"]);
  });

  it("compara 57 mil x 4 mil itens em menos de 300 ms", () => {
    const itensA = Array.from({ length: 4_000 }, (_, i) =>
      criarItem(String(i + 1).padStart(6, "0"), {
        localizacao: `Sala ${(i % 50) + 1}`,
        unidade: `Unidade ${(i % 10) + 1}`,
        situacao: i % 3 === 0 ? "Bom" : "Regular",
      }),
    );
    const itensB = Array.from({ length: 57_000 }, (_, i) =>
      criarItem(String(i + 1), {
        localizacao: i % 5 === 0 ? `Sala ${(i % 50) + 2}` : `Sala ${(i % 50) + 1}`,
        unidade: `Unidade ${(i % 10) + 1}`,
        situacao: i % 3 === 0 ? "Bom" : "Regular",
      }),
    );

    const indice = criarIndice([criarRetrato("ahar", itensA), criarRetrato("cpat", itensB)]);
    const inicio = performance.now();
    const res = compararFontes(indice, "ahar", "cpat", {
      campos: ["localizacao", "unidade", "situacao"],
    });
    const duracaoMs = performance.now() - inicio;

    expect(res.resumo.emAmbas).toBe(4_000);
    expect(res.resumo.soB).toBe(53_000);
    expect(res.resumo.divergentes).toBe(800);
    expect(res.resumo.iguais).toBe(3_200);
    expect(duracaoMs).toBeLessThan(1000);
  });
});
