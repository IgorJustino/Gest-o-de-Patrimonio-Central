import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chaveBusca, limpar, semAcento } from "../../src/nucleo/normalizacao.js";

const casos = JSON.parse(readFileSync(
  new URL("../../../contrato/normalizacao.json", import.meta.url),
  "utf8",
)) as { entrada: string; limpar: string; sem_acento: string; chave_busca: string }[];

describe("contrato de normalização", () => {
  it.each(casos)("normaliza $entrada", (caso) => {
    expect(limpar(caso.entrada)).toBe(caso.limpar);
    expect(semAcento(caso.entrada)).toBe(caso.sem_acento);
    expect(chaveBusca(caso.entrada)).toBe(caso.chave_busca);
  });
});
