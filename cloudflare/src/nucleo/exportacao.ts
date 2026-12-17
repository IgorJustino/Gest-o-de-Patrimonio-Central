import writeXlsxFile, { type SheetData } from "write-excel-file";

const CONTROLE_XLSX = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;
const LIMITE_CELULA_XLSX = 32767;

function limparTextoExportacao(valor: unknown): string {
  if (valor === null || valor === undefined) {
    return "";
  }
  return String(valor).replace(CONTROLE_XLSX, "").slice(0, LIMITE_CELULA_XLSX);
}

/**
 * Monta a matriz de células no formato do `write-excel-file` com todas as células
 * tipadas explicitamente como texto (`String`), evitando interpretação de fórmulas e
 * preservando zeros à esquerda.
 */
export function montarPlanilha(cabecalho: string[], linhas: unknown[][]): SheetData {
  const todas = [cabecalho, ...linhas];
  return todas.map((linha) =>
    linha.map((celula) => ({
      value: limparTextoExportacao(celula),
      type: String,
    })),
  );
}

/** Gera um arquivo `.xlsx` (Blob) com todas as células formatadas como texto. */
export async function gerarXlsx(cabecalho: string[], linhas: unknown[][]): Promise<Blob> {
  return writeXlsxFile(montarPlanilha(cabecalho, linhas), {});
}
