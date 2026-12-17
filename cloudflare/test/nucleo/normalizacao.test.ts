import { describe, expect, it } from "vitest";
import { chaveBusca, ehVago, limpar, semAcento } from "../../src/nucleo/normalizacao.js";

describe("normalizacao", () => {
  it("unifica representações numéricas em chaveBusca", () => {
    expect(chaveBusca("0012345")).toBe("12345");
    expect(chaveBusca("12345")).toBe("12345");
    expect(chaveBusca("12345.0")).toBe("12345");
    expect(chaveBusca("0")).toBe("0");
  });

  it("normaliza patrimônio alfanumérico preservando pontuação", () => {
    expect(chaveBusca(" Ácervo-07 /  Straße  ")).toBe("acervo-07 / strasse");
    expect(chaveBusca("A-1")).not.toBe(chaveBusca("A/1"));
    expect(chaveBusca("---")).toBe("---");
    expect(chaveBusca("/")).toBe("/");
    expect(chaveBusca("\u0301")).toBe("\u0301");
  });

  it("remove acentos, pontuação e maiúsculas em semAcento", () => {
    expect(semAcento("  ÓRGÃO, Seção Nº 2!  ")).toBe("orgao secao no 2");
  });

  it("remove invisíveis, _x000D_, \\r e espaços excedentes em limpar", () => {
    expect(limpar(" \ufeffCa\u200bdei\u202era\u2060\t de  aço\u200f\n")).toBe("Cadeira de aço");
    expect(limpar("Linha 1_x000D_\nLinha 2\r\n")).toBe("Linha 1 Linha 2");
    expect(limpar(null)).toBe("");
    expect(limpar(undefined)).toBe("");
  });

  it("identifica números reservados VAGO", () => {
    expect(ehVago("VAGO")).toBe(true);
    expect(ehVago(" vago 12 ")).toBe(true);
    expect(ehVago("Vago - reserva")).toBe(true);
    expect(ehVago("12345")).toBe(false);
    expect(ehVago("vaguely")).toBe(false);
  });
});
