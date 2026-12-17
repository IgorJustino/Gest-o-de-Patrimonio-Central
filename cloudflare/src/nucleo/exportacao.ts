import writeXlsxFile, { type SheetData } from "write-excel-file";

const CONTROLE_XLSX = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g;
const LIMITE_CELULA_XLSX = 32767;

function limparTextoExportacao(valor: unknown): string {
  if (valor === null || valor === undefined) {
    return "";
  }
  return String(valor).replace(CONTROLE_XLSX, "").slice(0, LIMITE_CELULA_XLSX);
}

export interface OpcoesExportacao {
  /** Cores de fundo por célula das linhas de dados (mesmos índices que `linhas`). */
  coresFundo?: ReadonlyArray<ReadonlyArray<string | undefined>>;
}

/**
 * Monta a matriz de células no formato do `write-excel-file` com todas as células
 * tipadas explicitamente como texto (`String`), evitando interpretação de fórmulas e
 * preservando zeros à esquerda.
 */
export function montarPlanilha(
  cabecalho: string[],
  linhas: unknown[][],
  opcoes?: OpcoesExportacao,
): SheetData {
  const coresFundo = opcoes?.coresFundo;
  const linhaCab = cabecalho.map((celula) => ({
    value: limparTextoExportacao(celula),
    type: String,
  }));
  const linhasDados = linhas.map((linha, idxLinha) => {
    const coresLinha = coresFundo?.[idxLinha];
    return linha.map((celula, idxCol) => {
      const cor = coresLinha?.[idxCol];
      if (cor) {
        return {
          value: limparTextoExportacao(celula),
          type: String,
          backgroundColor: cor,
        };
      }
      return {
        value: limparTextoExportacao(celula),
        type: String,
      };
    });
  });
  return [linhaCab, ...linhasDados];
}

/** Gera um arquivo `.xlsx` (Blob) com todas as células formatadas como texto. */
export async function gerarXlsx(
  cabecalho: string[],
  linhas: unknown[][],
  opcoes?: OpcoesExportacao,
): Promise<Blob> {
  return writeXlsxFile(montarPlanilha(cabecalho, linhas, opcoes), {});
}
