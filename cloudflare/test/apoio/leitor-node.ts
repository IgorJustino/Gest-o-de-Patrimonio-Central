import readXlsxFile, { readSheetNames } from "read-excel-file/node";
import type { LeitorXlsx } from "../../src/tipos.js";

/** Implementação de `LeitorXlsx` para testes em Node.js usando `read-excel-file/node`. */
export const leitorNode: LeitorXlsx = {
  async nomesAbas(bytes: Uint8Array): Promise<string[]> {
    return readSheetNames(Buffer.from(bytes));
  },
  async linhas(bytes: Uint8Array, aba: string): Promise<unknown[][]> {
    return readXlsxFile(Buffer.from(bytes), { sheet: aba });
  },
};
