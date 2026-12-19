// Comparação entre duas versões salvas: da lista do acervo (quais itens entraram ou saíram em
// cada posto) e da lista de fotos do AHAR (quais postos mudaram de situação).
import type { ResultadoFotos, SituacaoFotos } from "./fotos-ahar.js";
import type { ListaAcervo } from "./lista-acervo.js";
import { semAcento } from "./normalizacao.js";

const RE_NUMERO = /^(numero|n|no|patrimonio|n patrimonio|numero patrimonio|tombo)\b/;

/** Índice da coluna do número de patrimônio, ou -1. */
export function colunaNumero(lista: ListaAcervo): number {
  return lista.colunas.findIndex((c) => RE_NUMERO.test(semAcento(c.titulo)));
}

export function colunaPorTitulo(lista: ListaAcervo, re: RegExp): number {
  return lista.colunas.findIndex((c) => re.test(semAcento(c.titulo)));
}

/** Número de patrimônio comparável: sem espaços, pontos, traços e zeros à esquerda. */
export function normalizarNumero(v: unknown): string {
  return semAcento(String(v ?? ""))
    .replace(/[\s.\-/]/g, "")
    .replace(/^0+(?=\d)/, "");
}

export interface DiferencaPosto {
  nome: string;
  antes: number;
  depois: number;
  novos: number;
  sairam: number;
}

export interface ExemploItem {
  posto: string;
  numero: string;
  descricao: string;
}

export interface ComparacaoListas {
  /** Como os itens foram reconhecidos entre as versões. */
  chave: "numero" | "descricao";
  totalAntes: number;
  totalDepois: number;
  novos: number;
  sairam: number;
  /** Só os postos em que algo mudou, do que mais mudou para o que menos mudou. */
  postos: DiferencaPosto[];
  exemplosNovos: ExemploItem[];
  exemplosSairam: ExemploItem[];
}

interface Contagem {
  vezes: number;
  exemplo: ExemploItem;
}

function contar(lista: ListaAcervo, porNumero: boolean): { porPosto: Map<string, number>; chaves: Map<string, Contagem> } {
  const iNum = colunaNumero(lista);
  const iDesc = colunaPorTitulo(lista, /descri/);
  const porPosto = new Map<string, number>();
  const chaves = new Map<string, Contagem>();
  for (const item of lista.itens) {
    const posto = lista.arquivos[item.a]?.posto || "(sem posto)";
    porPosto.set(posto, (porPosto.get(posto) ?? 0) + 1);
    const numero = iNum >= 0 ? normalizarNumero(item.v[iNum]) : "";
    const descricao = iDesc >= 0 ? String(item.v[iDesc] ?? "") : "";
    const id = porNumero && numero ? numero : semAcento(descricao);
    const chave = `${posto}|${id}`;
    const c = chaves.get(chave);
    if (c) c.vezes++;
    else chaves.set(chave, { vezes: 1, exemplo: { posto, numero: iNum >= 0 ? String(item.v[iNum] ?? "") : "", descricao } });
  }
  for (const p of lista.postos) if (!porPosto.has(p.nome)) porPosto.set(p.nome, 0);
  return { porPosto, chaves };
}

export function compararListas(antes: ListaAcervo, depois: ListaAcervo, maxExemplos = 200): ComparacaoListas {
  const porNumero = colunaNumero(antes) >= 0 && colunaNumero(depois) >= 0;
  const a = contar(antes, porNumero);
  const d = contar(depois, porNumero);
  const postos = new Map<string, DiferencaPosto>();
  const dif = (nome: string) => {
    let p = postos.get(nome);
    if (!p) {
      p = { nome, antes: a.porPosto.get(nome) ?? 0, depois: d.porPosto.get(nome) ?? 0, novos: 0, sairam: 0 };
      postos.set(nome, p);
    }
    return p;
  };
  const exemplosNovos: ExemploItem[] = [];
  const exemplosSairam: ExemploItem[] = [];
  let novos = 0;
  let sairam = 0;
  for (const [chave, c] of d.chaves) {
    const n = c.vezes - (a.chaves.get(chave)?.vezes ?? 0);
    if (n > 0) {
      novos += n;
      dif(c.exemplo.posto).novos += n;
      if (exemplosNovos.length < maxExemplos) exemplosNovos.push(c.exemplo);
    }
  }
  for (const [chave, c] of a.chaves) {
    const n = c.vezes - (d.chaves.get(chave)?.vezes ?? 0);
    if (n > 0) {
      sairam += n;
      dif(c.exemplo.posto).sairam += n;
      if (exemplosSairam.length < maxExemplos) exemplosSairam.push(c.exemplo);
    }
  }
  for (const nome of new Set([...a.porPosto.keys(), ...d.porPosto.keys()])) {
    if ((a.porPosto.get(nome) ?? 0) !== (d.porPosto.get(nome) ?? 0)) dif(nome);
  }
  return {
    chave: porNumero ? "numero" : "descricao",
    totalAntes: antes.itens.length,
    totalDepois: depois.itens.length,
    novos,
    sairam,
    postos: [...postos.values()].sort((x, y) => y.novos + y.sairam - (x.novos + x.sairam) || x.nome.localeCompare(y.nome, "pt-BR")),
    exemplosNovos,
    exemplosSairam,
  };
}

export interface MudancaFotos {
  posto: string;
  antes: SituacaoFotos | null;
  depois: SituacaoFotos | null;
}

/** Postos cuja situação nas fotos do AHAR mudou entre duas listas. */
export function compararFotos(antes: ResultadoFotos, depois: ResultadoFotos): MudancaFotos[] {
  const mapa = (r: ResultadoFotos) => new Map(r.postos.map((p) => [semAcento(p.posto), p]));
  const a = mapa(antes);
  const d = mapa(depois);
  const saida: MudancaFotos[] = [];
  for (const chave of new Set([...a.keys(), ...d.keys()])) {
    const pa = a.get(chave);
    const pd = d.get(chave);
    if (pa?.situacao !== pd?.situacao) saida.push({ posto: (pd ?? pa)!.posto, antes: pa?.situacao ?? null, depois: pd?.situacao ?? null });
  }
  return saida.sort((x, y) => x.posto.localeCompare(y.posto, "pt-BR"));
}
