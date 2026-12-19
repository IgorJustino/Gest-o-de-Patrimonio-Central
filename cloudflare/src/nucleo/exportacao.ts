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

/** Uma aba de um arquivo `.xlsx` com várias abas. */
export interface AbaXlsx {
  nome: string;
  cabecalho: string[];
  linhas: unknown[][];
  larguras?: number[];
  coresFundo?: ReadonlyArray<ReadonlyArray<string | undefined>>;
  /** Linhas (índices de `linhas`) escritas em negrito. */
  negrito?: ReadonlySet<number>;
}

const COR_CABECALHO = "#1f4e8c";

/** O Excel não aceita []:*?/\ no nome da aba e corta em 31 caracteres; nomes repetidos ganham sufixo. */
export function nomesAbasValidos(nomes: string[]): string[] {
  const usados = new Set<string>();
  return nomes.map((nome) => {
    const base = (nome.replace(/[[\]:*?/\\]/g, "-").trim() || "Aba").slice(0, 31);
    let candidato = base;
    for (let n = 2; usados.has(candidato.toLowerCase()); n++) {
      const sufixo = ` (${n})`;
      candidato = base.slice(0, 31 - sufixo.length) + sufixo;
    }
    usados.add(candidato.toLowerCase());
    return candidato;
  });
}

/** Gera um `.xlsx` com várias abas; todas as células são texto, com cabeçalho destacado. */
export async function gerarXlsxAbas(abas: AbaXlsx[]): Promise<Blob> {
  const dados = abas.map((aba) => {
    const [cab, ...resto] = montarPlanilha(aba.cabecalho, aba.linhas, { coresFundo: aba.coresFundo });
    const cabecalho = cab!.map((celula) => ({
      ...(celula as object),
      fontWeight: "bold" as const,
      color: "#ffffff",
      backgroundColor: COR_CABECALHO,
    }));
    const linhas = resto.map((linha, i) =>
      aba.negrito?.has(i) ? linha.map((c) => ({ ...(c as object), fontWeight: "bold" as const })) : linha,
    );
    return [cabecalho, ...linhas] as SheetData;
  });
  return writeXlsxFile(dados, {
    sheets: nomesAbasValidos(abas.map((a) => a.nome)),
    columns: abas.map((aba) => (aba.larguras ?? aba.cabecalho.map(() => 20)).map((width) => ({ width }))),
    stickyRowsCount: 1,
  });
}
