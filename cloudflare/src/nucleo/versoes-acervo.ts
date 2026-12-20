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
  modificados: number;
}

export interface MudancaCampo {
  campo: string;
  antes: string;
  depois: string;
}

export interface ItemModificado extends ExemploItem {
  mudancas: MudancaCampo[];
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
  /** Itens que estão nas duas versões com algum campo diferente (fora as colunas de cálculo). */
  modificados: number;
  exemplosModificados: ItemModificado[];
}

interface Contagem {
  vezes: number;
  exemplo: ExemploItem;
  valores: Array<string | number | null>;
}

/** Colunas que a planilha recalcula sozinha (depreciação, valor atual, meses): mudam sem ninguém mexer no bem. */
const RE_CALCULO = /^(valor atual|valor residual|vida util|depr|baixa.?virt|data.?incorp.?fict|meses|coluna vazia|\()/;

/** Valor comparável: datas e números como texto estável, espaços unidos. */
function textoValor(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(Math.round(v * 100) / 100);
  return String(v).replace(/\s+/g, " ").trim();
}

/** Valor para mostrar: datas ISO viram dd/mm/aaaa. */
export function mostrarValor(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(T00:00:00(\.000)?Z)?$/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v || "(vazio)";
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
    else chaves.set(chave, { vezes: 1, exemplo: { posto, numero: iNum >= 0 ? String(item.v[iNum] ?? "") : "", descricao }, valores: item.v });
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
      p = { nome, antes: a.porPosto.get(nome) ?? 0, depois: d.porPosto.get(nome) ?? 0, novos: 0, sairam: 0, modificados: 0 };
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
  // Modificados: o mesmo item (uma vez só em cada versão), coluna a coluna pelo título.
  const colunasComuns: Array<{ titulo: string; ia: number; id: number }> = [];
  depois.colunas.forEach((c, id) => {
    if (RE_CALCULO.test(semAcento(c.titulo))) return;
    const ia = antes.colunas.findIndex((x) => x.chave === c.chave);
    if (ia >= 0) colunasComuns.push({ titulo: c.titulo, ia, id });
  });
  const exemplosModificados: ItemModificado[] = [];
  let modificados = 0;
  for (const [chave, cd] of d.chaves) {
    const ca = a.chaves.get(chave);
    if (!ca || ca.vezes !== 1 || cd.vezes !== 1) continue;
    const mudancas: MudancaCampo[] = [];
    for (const col of colunasComuns) {
      const va = textoValor(ca.valores[col.ia]);
      const vd = textoValor(cd.valores[col.id]);
      if (va !== vd) mudancas.push({ campo: col.titulo, antes: va, depois: vd });
    }
    if (mudancas.length === 0) continue;
    modificados++;
    dif(cd.exemplo.posto).modificados++;
    if (exemplosModificados.length < maxExemplos) exemplosModificados.push({ ...cd.exemplo, mudancas });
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
    postos: [...postos.values()].sort(
      (x, y) => y.novos + y.sairam + y.modificados - (x.novos + x.sairam + x.modificados) || x.nome.localeCompare(y.nome, "pt-BR"),
    ),
    exemplosNovos,
    exemplosSairam,
    modificados,
    exemplosModificados,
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
