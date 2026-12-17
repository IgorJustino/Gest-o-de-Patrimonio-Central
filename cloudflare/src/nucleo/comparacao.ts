import type { CampoComparavel, Item } from "../tipos.js";
import type { IndiceConsulta } from "./consulta.js";
import { semAcento } from "./normalizacao.js";

export type EstadoCelula = "igual" | "diferente" | "vazio_a" | "vazio_b" | "vazio";
export type StatusLinha = "so_a" | "so_b" | "divergente" | "igual";

export interface CelulaComparacao {
  a: string;
  b: string;
  estado: EstadoCelula;
}

export interface LinhaComparacao {
  busca: string;
  patrimonio: string;
  status: StatusLinha;
  itemA: Item | null;
  itemB: Item | null;
  celulas: Partial<Record<CampoComparavel, CelulaComparacao>>;
  camposDiferentes: CampoComparavel[];
}

export interface ResumoComparacao {
  totalA: number;
  totalB: number;
  emAmbas: number;
  iguais: number;
  divergentes: number;
  soA: number;
  soB: number;
  repetidosA: number;
  repetidosB: number;
}

export interface ContagemCampo {
  iguais: number;
  diferentes: number;
  vazioA: number;
  vazioB: number;
  vazios: number;
}

export interface Comparacao {
  resumo: ResumoComparacao;
  porCampo: Partial<Record<CampoComparavel, ContagemCampo>>;
  linhas: LinhaComparacao[];
}

function ehDigitos(s: string): boolean {
  if (s.length === 0) return false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 48 || c > 57) return false;
  }
  return true;
}

function chaveNumerica(s: string): number {
  if (s.length === 0 || s.length > 15) return -1;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 48 || c > 57) return -1;
  }
  return Number(s);
}

function ordenarGrupo(linhas: LinhaComparacao[]): LinhaComparacao[] {
  if (linhas.length <= 1) return linhas;
  linhas.sort((x, y) => {
    const a = x.busca;
    const b = y.busca;
    const na = chaveNumerica(a);
    const nb = chaveNumerica(b);
    if (na >= 0 && nb >= 0) return na - nb;
    const digA = na >= 0 || ehDigitos(a);
    const digB = nb >= 0 || ehDigitos(b);
    if (digA && digB) {
      if (a.length !== b.length) return a.length - b.length;
      return a < b ? -1 : a > b ? 1 : 0;
    }
    if (digA !== digB) return digA ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return linhas;
}

function indexarUnicos(
  indice: IndiceConsulta,
  fonte: string,
): { mapa: Map<string, Item>; total: number; repetidos: number } {
  const entradas = indice.porFonte.get(fonte) ?? [];
  const mapa = new Map<string, Item>();
  let repetidos = 0;
  for (let i = 0; i < entradas.length; i++) {
    const item = entradas[i]!.item;
    if (mapa.has(item.busca)) {
      repetidos++;
    } else {
      mapa.set(item.busca, item);
    }
  }
  return { mapa, total: entradas.length, repetidos };
}

const CELULA_VAZIA: CelulaComparacao = { a: "", b: "", estado: "vazio" };
const CAMPOS_DIFERENTES_VAZIO: CampoComparavel[] = [];

function criarContagemCampo(): ContagemCampo {
  return { iguais: 0, diferentes: 0, vazioA: 0, vazioB: 0, vazios: 0 };
}

function normalizarComCache(valor: string, cache: Map<string, string>): string {
  if (valor === "") return "";
  let norm = cache.get(valor);
  if (norm === undefined) {
    norm = semAcento(valor);
    if (cache.size < 20_000) {
      cache.set(valor, norm);
    }
  }
  return norm;
}

function estaVazio(valor: string, cache: Map<string, string>): boolean {
  if (valor === "") return true;
  const c0 = valor.charCodeAt(0);
  if ((c0 >= 48 && c0 <= 57) || (c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122)) {
    return false;
  }
  for (let i = 1; i < valor.length; i++) {
    const c = valor.charCodeAt(i);
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      return false;
    }
  }
  return normalizarComCache(valor, cache) === "";
}

/**
 * Compara duas fontes pareando itens pela chave `busca`.
 * Em caso de repetições na mesma fonte, usa a primeira ocorrência e contabiliza as demais.
 */
export function compararFontes(
  indice: IndiceConsulta,
  fonteA: string,
  fonteB: string,
  opcoes: { campos: CampoComparavel[] },
): Comparacao {
  const campos = opcoes.campos;
  const cacheNorm = new Map<string, string>();
  const { mapa: mapaA, total: totalA, repetidos: repetidosA } = indexarUnicos(indice, fonteA);
  const entradasB = indice.porFonte.get(fonteB) ?? [];
  const totalB = entradasB.length;

  const porCampo: Partial<Record<CampoComparavel, ContagemCampo>> = {};
  for (const campo of campos) {
    porCampo[campo] = criarContagemCampo();
  }

  const linDivergentes: LinhaComparacao[] = [];
  const linSoA: LinhaComparacao[] = [];
  const linIguais: LinhaComparacao[] = [];
  const linSoB: LinhaComparacao[] = [];
  const vistosB = new Set<string>();
  let repetidosB = 0;
  let emAmbas = 0;

  for (let idx = 0; idx < entradasB.length; idx++) {
    const itemB = entradasB[idx]!.item;
    const busca = itemB.busca;
    if (vistosB.has(busca)) {
      repetidosB++;
      continue;
    }
    vistosB.add(busca);

    const itemA = mapaA.get(busca);
    const celulas: Partial<Record<CampoComparavel, CelulaComparacao>> = {};

    if (itemA === undefined) {
      for (let i = 0; i < campos.length; i++) {
        const campo = campos[i]!;
        const b = itemB.campos[campo] ?? "";
        celulas[campo] = estaVazio(b, cacheNorm) ? CELULA_VAZIA : { a: "", b, estado: "vazio_a" };
      }
      linSoB.push({
        busca,
        patrimonio: itemB.patrimonio,
        status: "so_b",
        itemA: null,
        itemB,
        celulas,
        camposDiferentes: CAMPOS_DIFERENTES_VAZIO,
      });
      continue;
    }

    mapaA.delete(busca);
    emAmbas++;
    const camposDiferentes: CampoComparavel[] = [];

    for (let i = 0; i < campos.length; i++) {
      const campo = campos[i]!;
      const a = itemA.campos[campo] ?? "";
      const b = itemB.campos[campo] ?? "";
      const normA = normalizarComCache(a, cacheNorm);
      const normB = normalizarComCache(b, cacheNorm);
      const contagem = porCampo[campo]!;

      let estado: EstadoCelula;
      if (!normA && !normB) {
        estado = "vazio";
        contagem.vazios++;
      } else if (!normA) {
        estado = "vazio_a";
        contagem.vazioA++;
      } else if (!normB) {
        estado = "vazio_b";
        contagem.vazioB++;
      } else if (normA === normB) {
        estado = "igual";
        contagem.iguais++;
      } else {
        estado = "diferente";
        contagem.diferentes++;
        camposDiferentes.push(campo);
      }

      celulas[campo] = { a, b, estado };
    }

    if (camposDiferentes.length > 0) {
      linDivergentes.push({
        busca,
        patrimonio: itemA.patrimonio,
        status: "divergente",
        itemA,
        itemB,
        celulas,
        camposDiferentes,
      });
    } else {
      linIguais.push({
        busca,
        patrimonio: itemA.patrimonio,
        status: "igual",
        itemA,
        itemB,
        celulas,
        camposDiferentes: CAMPOS_DIFERENTES_VAZIO,
      });
    }
  }

  for (const [busca, itemA] of mapaA) {
    const celulas: Partial<Record<CampoComparavel, CelulaComparacao>> = {};
    for (let i = 0; i < campos.length; i++) {
      const campo = campos[i]!;
      const a = itemA.campos[campo] ?? "";
      celulas[campo] = estaVazio(a, cacheNorm) ? CELULA_VAZIA : { a, b: "", estado: "vazio_b" };
    }
    linSoA.push({
      busca,
      patrimonio: itemA.patrimonio,
      status: "so_a",
      itemA,
      itemB: null,
      celulas,
      camposDiferentes: CAMPOS_DIFERENTES_VAZIO,
    });
  }

  ordenarGrupo(linDivergentes);
  ordenarGrupo(linSoA);
  ordenarGrupo(linIguais);
  ordenarGrupo(linSoB);

  const linhas = linDivergentes.concat(linSoA, linIguais, linSoB);

  return {
    resumo: {
      totalA,
      totalB,
      emAmbas,
      iguais: linIguais.length,
      divergentes: linDivergentes.length,
      soA: linSoA.length,
      soB: linSoB.length,
      repetidosA,
      repetidosB,
    },
    porCampo,
    linhas,
  };
}
