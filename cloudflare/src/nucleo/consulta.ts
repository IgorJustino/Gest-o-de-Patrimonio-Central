import type { CampoComparavel, Item, Retrato } from "../tipos.js";
import { chaveBusca, limpar, semAcento } from "./normalizacao.js";

const NUMERICO = /^0*(\d+?)(?:\.0+)?$/;
const TERMOS = /"([^"]+)"|(\S+)/g;
const POR_PAGINA_PADRAO = 50;
const CAMPOS_COMPARAVEIS = new Set<string>([
  "descricao",
  "localizacao",
  "unidade",
  "situacao",
]);

export interface EntradaIndice {
  fonte: string;
  item: Item;
  textoBusca: string;
}

export interface IndiceConsulta {
  fontesPresentes: Set<string>;
  entradas: EntradaIndice[];
  porFonte: Map<string, EntradaIndice[]>;
  porBusca: Map<string, EntradaIndice[]>;
}

export interface ItemComFonte {
  fonte: string;
  item: Item;
  /** Outras planilhas em que o mesmo bem aparece (busca em todas: o bem conta uma vez só). */
  tambemEm?: string[];
}

export type CampoFiltro = "localizacao" | "unidade" | "situacao";

export interface OpcoesBusca {
  fonte?: string;
  /**
   * Em todas as planilhas, junta o mesmo patrimônio de planilhas diferentes numa linha só
   * (a lista da CGPH é parte da CPAT: somar contaria o bem duas vezes). Padrão: true.
   */
  unir?: boolean;
  /**
   * Filtros por campo, sem distinção de acentos. Localização e unidade: o campo contém todos
   * os termos. Situação: valor igual.
   */
  campos?: Partial<Record<CampoFiltro, string>>;
  pagina?: number;
  porPagina?: number;
}

export interface PaginaBusca {
  itens: ItemComFonte[];
  total: number;
  pagina: number;
  porPagina: number;
  totalPaginas: number;
}

export interface ResultadoAusentes {
  itens: Item[];
  aviso: string | null;
}

export interface Divergencia {
  busca: string;
  patrimonioA: string;
  descricaoA: string;
  valorA: string;
  patrimonioB: string;
  valorB: string;
}

export interface OpcoesDivergencias {
  ignorarVazios?: boolean;
}

function compararTexto(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function extrairTermos(texto: string): string[] {
  const termos: string[] = [];
  for (const match of texto.matchAll(TERMOS)) {
    const bruto = match[1] ?? match[2] ?? "";
    const norm = semAcento(bruto);
    if (norm) {
      termos.push(norm);
    }
  }
  return termos;
}

/** Pré-calcula o índice em memória a partir dos retratos carregados. */
export function criarIndice(retratos: Retrato[]): IndiceConsulta {
  const fontesPresentes = new Set<string>();
  const entradas: EntradaIndice[] = [];
  const porFonte = new Map<string, EntradaIndice[]>();
  const porBusca = new Map<string, EntradaIndice[]>();

  for (const retrato of retratos) {
    fontesPresentes.add(retrato.fonte);
    let listaFonte = porFonte.get(retrato.fonte);
    if (listaFonte === undefined) {
      listaFonte = [];
      porFonte.set(retrato.fonte, listaFonte);
    }

    for (const item of retrato.itens) {
      const textoBusca = semAcento(Object.values(item.dados).join(" "));
      const entrada: EntradaIndice = {
        fonte: retrato.fonte,
        item,
        textoBusca,
      };
      entradas.push(entrada);
      listaFonte.push(entrada);

      let listaBusca = porBusca.get(item.busca);
      if (listaBusca === undefined) {
        listaBusca = [];
        porBusca.set(item.busca, listaBusca);
      }
      listaBusca.push(entrada);
    }
  }

  return { fontesPresentes, entradas, porFonte, porBusca };
}

/**
 * Busca sem distinção de acentos em todas as colunas; termos combinados com E.
 * Número isolado também encontra o patrimônio exato por `chaveBusca`, priorizado no início.
 */
export function buscar(
  indice: IndiceConsulta,
  texto: string,
  opcoes: OpcoesBusca = {},
): PaginaBusca {
  const baseFonte = opcoes.fonte
    ? (indice.porFonte.get(opcoes.fonte) ?? [])
    : indice.entradas;
  const filtroCampos = prepararFiltroCampos(opcoes.campos);
  const base = filtroCampos ? baseFonte.filter(filtroCampos) : baseFonte;

  const textoLimpo = limpar(texto);
  const numero = NUMERICO.test(textoLimpo) ? chaveBusca(textoLimpo) : null;

  let filtrados: EntradaIndice[];
  if (numero !== null) {
    const termoNorm = semAcento(textoLimpo);
    filtrados = [];
    for (const entrada of base) {
      if (
        entrada.item.busca === numero ||
        (termoNorm !== "" && entrada.textoBusca.includes(termoNorm))
      ) {
        filtrados.push(entrada);
      }
    }
  } else {
    const termos = extrairTermos(texto);
    if (termos.length === 0) {
      filtrados = [...base];
    } else {
      filtrados = [];
      for (const entrada of base) {
        let casa = true;
        for (let i = 0; i < termos.length; i++) {
          if (!entrada.textoBusca.includes(termos[i]!)) {
            casa = false;
            break;
          }
        }
        if (casa) {
          filtrados.push(entrada);
        }
      }
    }
  }

  const unidos = !opcoes.fonte && opcoes.unir !== false ? unirPorBem(indice, filtrados) : null;
  if (unidos) filtrados = unidos.entradas;

  filtrados.sort((a, b) => {
    if (numero !== null) {
      const exatoA = a.item.busca === numero ? 0 : 1;
      const exatoB = b.item.busca === numero ? 0 : 1;
      if (exatoA !== exatoB) return exatoA - exatoB;
    }
    const diffTam = a.item.busca.length - b.item.busca.length;
    if (diffTam !== 0) return diffTam;
    const cmpBusca = compararTexto(a.item.busca, b.item.busca);
    if (cmpBusca !== 0) return cmpBusca;
    return compararTexto(a.fonte, b.fonte);
  });

  const porPagina =
    opcoes.porPagina !== undefined && opcoes.porPagina > 0
      ? Math.trunc(opcoes.porPagina)
      : POR_PAGINA_PADRAO;
  const total = filtrados.length;
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const paginaSolicitada = opcoes.pagina ?? 1;
  const pagina = Math.min(Math.max(1, Math.trunc(paginaSolicitada)), totalPaginas);
  const inicio = (pagina - 1) * porPagina;

  const itens = filtrados
    .slice(inicio, inicio + porPagina)
    .map((e) => {
      const outras = unidos?.outras.get(e);
      return outras ? { fonte: e.fonte, item: e.item, tambemEm: outras } : { fonte: e.fonte, item: e.item };
    });

  return { itens, total, pagina, porPagina, totalPaginas };
}

/** Ordem de preferência das planilhas: a maior primeiro (o inventário geral fica com a linha do bem). */
function ordemFontes(indice: IndiceConsulta): Map<string, number> {
  const fontes = [...indice.porFonte.entries()].sort((a, b) => b[1].length - a[1].length || compararTexto(a[0], b[0]));
  return new Map(fontes.map(([f], i) => [f, i]));
}

/**
 * Junta as entradas do mesmo bem em planilhas diferentes: mesmo patrimônio normalizado (e, se ele
 * se repete dentro de uma planilha, a mesma ocorrência). Fica a entrada da planilha preferida.
 */
function unirPorBem(
  indice: IndiceConsulta,
  entradas: EntradaIndice[],
): { entradas: EntradaIndice[]; outras: Map<EntradaIndice, string[]> } {
  const ordem = ordemFontes(indice);
  const grupos = new Map<string, EntradaIndice[]>();
  const vez = new Map<string, number>();
  const saida: EntradaIndice[] = [];
  for (const e of entradas) {
    if (!e.item.busca) {
      saida.push(e);
      continue;
    }
    const k = `${e.fonte}\u0000${e.item.busca}`;
    const n = (vez.get(k) ?? 0) + 1;
    vez.set(k, n);
    const chave = `${e.item.busca}#${n}`;
    const g = grupos.get(chave);
    if (g) g.push(e);
    else grupos.set(chave, [e]);
  }
  const outras = new Map<EntradaIndice, string[]>();
  for (const g of grupos.values()) {
    g.sort((a, b) => (ordem.get(a.fonte) ?? 99) - (ordem.get(b.fonte) ?? 99));
    const [principal, ...resto] = g;
    saida.push(principal!);
    if (resto.length) outras.set(principal!, resto.map((e) => e.fonte));
  }
  return { entradas: saida, outras };
}

/** Quantos bens há nas planilhas, contando uma vez o que aparece em mais de uma. */
const bensPorIndice = new WeakMap<IndiceConsulta, number>();
export function contarBens(indice: IndiceConsulta): number {
  let n = bensPorIndice.get(indice);
  if (n === undefined) {
    n = unirPorBem(indice, indice.entradas).entradas.length;
    bensPorIndice.set(indice, n);
  }
  return n;
}

function prepararFiltroCampos(
  campos: OpcoesBusca["campos"],
): ((entrada: EntradaIndice) => boolean) | null {
  if (!campos) return null;
  const contem: Array<[CampoFiltro, string[]]> = [];
  for (const campo of ["localizacao", "unidade"] as const) {
    const termos = extrairTermos(campos[campo] ?? "");
    if (termos.length > 0) contem.push([campo, termos]);
  }
  const situacao = semAcento(campos.situacao ?? "");
  if (contem.length === 0 && situacao === "") return null;
  return (entrada) => {
    if (situacao !== "" && semAcento(entrada.item.campos.situacao ?? "") !== situacao) return false;
    for (const [campo, termos] of contem) {
      const valor = semAcento(entrada.item.campos[campo] ?? "");
      for (const termo of termos) if (!valor.includes(termo)) return false;
    }
    return true;
  };
}

/** Valores distintos de um campo (ignorando acentos e caixa), do mais frequente ao menos. */
export function valoresDistintos(indice: IndiceConsulta, campo: CampoFiltro, fonte?: string): string[] {
  const contagem = new Map<string, { valor: string; n: number }>();
  for (const entrada of fonte ? (indice.porFonte.get(fonte) ?? []) : indice.entradas) {
    const valor = entrada.item.campos[campo] ?? "";
    const chave = semAcento(valor);
    if (chave === "") continue;
    const atual = contagem.get(chave);
    if (atual) atual.n++;
    else contagem.set(chave, { valor, n: 1 });
  }
  return [...contagem.values()]
    .sort((a, b) => b.n - a.n || compararTexto(a.valor, b.valor))
    .map((v) => v.valor);
}

/** Retorna todas as ocorrências de um patrimônio em todas as fontes (inclusive repetições). */
export function porPatrimonio(indice: IndiceConsulta, busca: string): ItemComFonte[] {
  const chave = chaveBusca(busca);
  if (!chave) {
    return [];
  }
  const lista = indice.porBusca.get(chave) ?? [];
  return [...lista]
    .sort((a, b) => compararTexto(a.fonte, b.fonte) || compararTexto(a.item.chave, b.item.chave))
    .map((e) => ({ fonte: e.fonte, item: e.item }));
}

/** Itens presentes em `fonteA` cuja chave de busca não existe em `fonteB`. */
export function ausentes(
  indice: IndiceConsulta,
  fonteA: string,
  fonteB: string,
): ResultadoAusentes {
  if (!indice.fontesPresentes.has(fonteB)) {
    return { itens: [], aviso: `Fonte '${fonteB}' sem coleta.` };
  }
  if (!indice.fontesPresentes.has(fonteA)) {
    return { itens: [], aviso: `Fonte '${fonteA}' sem coleta.` };
  }

  const entradasA = indice.porFonte.get(fonteA) ?? [];
  const entradasB = indice.porFonte.get(fonteB) ?? [];
  const buscasB = new Set<string>();
  for (const e of entradasB) {
    buscasB.add(e.item.busca);
  }

  const itens = entradasA
    .filter((e) => !buscasB.has(e.item.busca))
    .map((e) => e.item)
    .sort((a, b) => a.busca.length - b.busca.length || compararTexto(a.busca, b.busca));

  return { itens, aviso: null };
}

/** Patrimônios presentes em ambas as fontes com valor distinto no campo escolhido. */
export function divergencias(
  indice: IndiceConsulta,
  fonteA: string,
  fonteB: string,
  campo: CampoComparavel,
  opcoes: OpcoesDivergencias = {},
): Divergencia[] {
  if (!CAMPOS_COMPARAVEIS.has(campo)) {
    throw new Error(`Campo inválido: ${campo}`);
  }
  const ignorarVazios = opcoes.ignorarVazios ?? true;
  const entradasA = indice.porFonte.get(fonteA) ?? [];
  const entradasB = indice.porFonte.get(fonteB) ?? [];

  const mapaB = new Map<string, Item[]>();
  for (const e of entradasB) {
    let lista = mapaB.get(e.item.busca);
    if (lista === undefined) {
      lista = [];
      mapaB.set(e.item.busca, lista);
    }
    lista.push(e.item);
  }

  const resultado: Divergencia[] = [];
  for (const eA of entradasA) {
    const itensB = mapaB.get(eA.item.busca);
    if (itensB === undefined) {
      continue;
    }
    const valorA = eA.item.campos[campo] ?? "";
    const normA = semAcento(valorA);
    for (const itemB of itensB) {
      const valorB = itemB.campos[campo] ?? "";
      const normB = semAcento(valorB);
      if (normA === normB || (ignorarVazios && (!normA || !normB))) {
        continue;
      }
      resultado.push({
        busca: eA.item.busca,
        patrimonioA: eA.item.patrimonio,
        descricaoA: eA.item.campos.descricao ?? "",
        valorA,
        patrimonioB: itemB.patrimonio,
        valorB,
      });
    }
  }

  resultado.sort((a, b) => a.busca.length - b.busca.length || compararTexto(a.busca, b.busca));
  return resultado;
}
