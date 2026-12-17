// Usado dentro do Web Worker de leitura: a versão "web-worker" não depende de DOMParser.
import readXlsxFile, { readSheetNames } from "read-excel-file/web-worker";
import type { LeitorXlsx } from "../tipos.js";

export const leitorNavegador: LeitorXlsx = {
  async nomesAbas(bytes: Uint8Array): Promise<string[]> {
    return readSheetNames(new Blob([new Uint8Array(bytes)]));
  },

  async linhas(bytes: Uint8Array, aba: string): Promise<unknown[][]> {
    return readXlsxFile(new Blob([new Uint8Array(bytes)]), { sheet: aba });
  },
};
