import readXlsxFile from "read-excel-file/node";
import writeXlsxFile from "write-excel-file/node";
import { describe, expect, it } from "vitest";
import { montarPlanilha } from "../../src/nucleo/exportacao.js";
import {
  compactar,
  descompactar,
  impressaoFonte,
  sha256Hex,
} from "../../src/nucleo/impressao.js";

describe("exportacao", () => {
  it("limpa caracteres de controle, trunca em 32767 e grava todas as células como texto", async () => {
    const longa = "x".repeat(40_000);
    const controle = "abc\x00\x07\x0b\x0c\x1fdef\n";
    const planilha = montarPlanilha(
      ["Patrimônio", "Fórmula", "Controle", "Longa"],
      [["0012", "=1+1", controle, longa]],
    );
    expect(planilha[1]?.[2]).toEqual({ value: "abcdef\n", type: String });

    const buffer = await writeXlsxFile(planilha, { buffer: true });
    const lidas = await readXlsxFile(buffer);

    expect(lidas[0]).toEqual(["Patrimônio", "Fórmula", "Controle", "Longa"]);
    expect(lidas[1]?.[0]).toBe("0012");
    expect(typeof lidas[1]?.[0]).toBe("string");
    expect(lidas[1]?.[1]).toBe("=1+1");
    expect(typeof lidas[1]?.[1]).toBe("string");
    expect(lidas[1]?.[2]).toBe("abcdef");
    expect(String(lidas[1]?.[3]).length).toBe(32767);
  });

  it("aplica cores de fundo opcionais mantendo células como texto", async () => {
    const planilha = montarPlanilha(
      ["Patrimônio", "Local (A)", "Local (B)"],
      [
        ["001", "Sala 1", "Sala 2"],
        ["002", "Sala 3", ""],
      ],
      {
        coresFundo: [
          [undefined, "#fde2e2", "#fde2e2"],
          ["#fef3c7", "#fef3c7", "#fef3c7"],
        ],
      },
    );
    expect(planilha[1]?.[1]).toEqual({
      value: "Sala 1",
      type: String,
      backgroundColor: "#fde2e2",
    });
    expect(planilha[2]?.[0]).toEqual({
      value: "002",
      type: String,
      backgroundColor: "#fef3c7",
    });

    const buffer = await writeXlsxFile(planilha, { buffer: true });
    const lidas = await readXlsxFile(buffer);
    expect(lidas[1]).toEqual(["001", "Sala 1", "Sala 2"]);
  });
});

describe("impressao", () => {
  it("calcula sha256Hex e impressaoFonte determinística de 16 hex", async () => {
    const hex = await sha256Hex(new TextEncoder().encode("abc"));
    expect(hex).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

    const f1 = await impressaoFonte({
      abas: ["A"],
      linhaCabecalho: null,
      colunas: { patrimonio: ["Número"], descricao: ["Descrição"] },
    });
    const f2 = await impressaoFonte({
      abas: ["A"],
      linhaCabecalho: null,
      colunas: { descricao: ["Descrição"], patrimonio: ["Número"] },
    });
    expect(f1).toMatch(/^[0-9a-f]{16}$/);
    expect(f1).toBe(f2);
  });

  it("compacta e descompacta texto UTF-8 com gzip", async () => {
    const original = JSON.stringify({ nome: "Inventário – Seção Nº 2", itens: [1, 2, 3] });
    const comprimido = await compactar(original);
    expect(comprimido[0]).toBe(0x1f);
    expect(comprimido[1]).toBe(0x8b);
    expect(await descompactar(comprimido)).toBe(original);
  });
});
