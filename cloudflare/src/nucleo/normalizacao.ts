const INVISIVEIS = /[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;
const CONTROLE_EXCEL = /_x000D_|\r/g;
const ESPACOS = /\s+/g;
const NAO_ALFANUMERICO = /[^a-z0-9]+/g;
const COMBINANDO = /\p{M}/gu;
// "0012345", "12345" e "12345.0" representam o mesmo patrimônio numérico.
const NUMERICO = /^0*(\d+?)(?:\.0+)?$/;

function casefold(texto: string): string {
  return texto.toLowerCase().replace(/ß/g, "ss");
}

/** Remove caracteres invisíveis, `_x000D_`, `\r` e espaços excedentes. */
export function limpar(valor: unknown): string {
  if (valor === null || valor === undefined) {
    return "";
  }
  const texto = String(valor)
    .normalize("NFC")
    .replace(INVISIVEIS, "")
    .replace(CONTROLE_EXCEL, "");
  return texto.replace(ESPACOS, " ").trim();
}

/** Forma de comparação: minúsculas, sem acentos e sem pontuação. */
export function semAcento(valor: unknown): string {
  const texto = limpar(valor)
    .normalize("NFKD")
    .replace(COMBINANDO, "");
  return casefold(texto)
    .replace(NAO_ALFANUMERICO, " ")
    .replace(ESPACOS, " ")
    .trim();
}

/**
 * Chave de cruzamento entre planilhas.
 * Números puramente numéricos perdem zeros à esquerda e o sufixo ".0";
 * os demais preservam a pontuação, sem distinção de acentos ou maiúsculas.
 */
export function chaveBusca(patrimonio: unknown): string {
  const texto = limpar(patrimonio);
  const correspondencia = NUMERICO.exec(texto);
  if (correspondencia?.[1] !== undefined) {
    return correspondencia[1];
  }
  const semAcentos = casefold(texto)
    .normalize("NFD")
    .replace(COMBINANDO, "");
  return limpar(semAcentos) || texto;
}

/** Indica se o patrimônio representa número reservado sem bem ("VAGO"). */
export function ehVago(valor: unknown): boolean {
  const normalizado = semAcento(valor);
  return normalizado === "vago" || normalizado.startsWith("vago ");
}
