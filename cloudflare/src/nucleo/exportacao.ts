import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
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
/** Célula numérica (opcionalmente formatada, ex.: "0.0%") ou fórmula escrita pelo próprio relatório. */
export type CelulaEspecial = { numero: number; formato?: string } | { formula: string; formato?: string };

function ehEspecial(valor: unknown): valor is CelulaEspecial {
  return typeof valor === "object" && valor !== null && ("numero" in valor || "formula" in valor);
}

function montarCelula(valor: unknown): Record<string, unknown> {
  if (ehEspecial(valor)) {
    const formato = valor.formato ? { format: valor.formato } : {};
    if ("formula" in valor) return { value: valor.formula.replace(/^=/, ""), type: "Formula", ...formato };
    return { value: valor.numero, type: Number, ...formato };
  }
  return { value: limparTextoExportacao(valor), type: String };
}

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
      const base = montarCelula(celula);
      return cor ? { ...base, backgroundColor: cor } : base;
    });
  });
  return [linhaCab, ...linhasDados] as SheetData;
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
  /** Texto (sempre gravado como texto) ou CelulaEspecial. */
  linhas: unknown[][];
  larguras?: number[];
  coresFundo?: ReadonlyArray<ReadonlyArray<string | undefined>>;
  /** Linhas (índices de `linhas`) escritas em negrito. */
  negrito?: ReadonlySet<number>;
  /** Filtro automático sobre o cabeçalho e os dados. */
  filtro?: boolean;
  /** Listas de opções (validação de dados) por coluna, índice a partir de 0. */
  listas?: Array<{ coluna: number; opcoes: string[] }>;
  /** Congela a primeira linha (padrão: sim). */
  congelar?: boolean;
}

const COR_CABECALHO = "#1f4e8c";

/** O Excel não aceita []:*?/\ no nome da aba e corta em 31 caracteres; nomes repetidos ganham sufixo. */
export function nomesAbasValidos(nomes: string[]): string[] {
  const usados = new Set<string>();
  return nomes.map((nome) => {
    // O Excel limita a 31 unidades UTF-16: corta por caractere inteiro, sem partir um par
    // substituto e sem passar do limite.
    const corte = (t: string, n: number) => {
      let saida = "";
      for (const ch of t) {
        if (saida.length + ch.length > n) break;
        saida += ch;
      }
      return saida;
    };
    // Apóstrofo não pode abrir nem fechar o nome.
    const semApostrofo = (t: string) => t.replace(/^'+|'+$/g, "").trim();
    const base = semApostrofo(corte(semApostrofo(nome.replace(/[[\]:*?/\\]/g, "-").trim()) || "Aba", 31)) || "Aba";
    let candidato = base;
    for (let n = 2; usados.has(candidato.toLowerCase()); n++) {
      const sufixo = ` (${n})`;
      candidato = corte(base, 31 - sufixo.length) + sufixo;
    }
    usados.add(candidato.toLowerCase());
    return candidato;
  });
}

/** Letra da coluna (0 → A, 26 → AA). */
export function letraColuna(indice: number): string {
  let n = indice + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function escaparXml(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * O `write-excel-file` não grava filtro automático nem validação de dados: acrescenta-os ao
 * XML de cada aba (na ordem exigida pelo esquema: autoFilter e dataValidations após sheetData).
 */
function acrescentarExtras(bytes: Uint8Array, abas: AbaXlsx[], nomes: string[]): Uint8Array {
  const arquivos = unzipSync(bytes);
  const nomesDefinidos: string[] = [];
  abas.forEach((aba, i) => {
    const caminho = `xl/worksheets/sheet${i + 1}.xml`;
    const xmlOriginal = arquivos[caminho];
    if (!xmlOriginal) return;
    let xml = strFromU8(xmlOriginal);
    if (i > 0) xml = xml.replace(' tabSelected="1"', "");
    const ultima = aba.linhas.length + 1;
    let extra = "";
    if (aba.filtro) {
      const ref = `A1:${letraColuna(aba.cabecalho.length - 1)}${ultima}`;
      extra += `<autoFilter ref="${ref}"/>`;
      const absoluto = ref.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
      nomesDefinidos.push(
        `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${escaparXml(nomes[i]!.replace(/'/g, "''"))}'!${absoluto}</definedName>`,
      );
    }
    // O Excel limita a lista de opções a 255 caracteres; acima disso a lista é omitida.
    const listas = (aba.listas ?? []).filter(
      (l) => l.opcoes.length > 0 && l.opcoes.map((o) => o.replace(/[",]/g, " ")).join(",").length <= 255,
    );
    if (listas.length > 0) {
      extra += `<dataValidations count="${listas.length}">`;
      for (const l of listas) {
        const col = letraColuna(l.coluna);
        const opcoes = l.opcoes.map((o) => o.replace(/[",]/g, " ")).join(",");
        extra +=
          `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${col}2:${col}${Math.max(ultima, 2)}">` +
          `<formula1>"${escaparXml(opcoes)}"</formula1></dataValidation>`;
      }
      extra += "</dataValidations>";
    }
    if (extra) xml = xml.replace("</sheetData>", `</sheetData>${extra}`);
    arquivos[caminho] = strToU8(xml);
  });
  if (nomesDefinidos.length > 0 && arquivos["xl/workbook.xml"]) {
    const wb = strFromU8(arquivos["xl/workbook.xml"]).replace(
      /<definedNames\/>|<definedNames>([\s\S]*?)<\/definedNames>/,
      (_m, dentro: string | undefined) => `<definedNames>${dentro ?? ""}${nomesDefinidos.join("")}</definedNames>`,
    );
    arquivos["xl/workbook.xml"] = strToU8(wb);
  }
  // Pastas vazias do zip original (ex.: "xl/media/") não são necessárias.
  for (const nome of Object.keys(arquivos)) if (nome.endsWith("/")) delete arquivos[nome];
  return zipSync(arquivos, { level: 6 });
}

/** Gera um `.xlsx` com várias abas; texto é sempre texto, com cabeçalho destacado. */
export async function gerarXlsxAbas(abas: AbaXlsx[]): Promise<Blob> {
  const nomes = nomesAbasValidos(abas.map((a) => a.nome));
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
  const blob = await writeXlsxFile(dados, {
    sheets: nomes,
    columns: abas.map((aba) => (aba.larguras ?? aba.cabecalho.map(() => 20)).map((width) => ({ width }))),
    stickyRowsCount: 1,
  });
  const bytes = acrescentarExtras(new Uint8Array(await blob.arrayBuffer()), abas, nomes);
  return new Blob([bytes as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
