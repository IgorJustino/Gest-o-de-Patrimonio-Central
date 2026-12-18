import type { Alteracao, Item, Retrato, TipoAlteracao } from "../tipos.js";
import { semAcento } from "./normalizacao.js";

/** Um item que mudou entre a coleta anterior e a planilha nova, com todas as suas colunas alteradas. */
export interface Mudanca {
  chave: string;
  busca: string;
  tipo: TipoAlteracao;
  descricao: string;
  colunas: Array<{ campo: string; antes: string; depois: string }>;
  textoBusca: string;
}

const ORDEM_TIPO: Record<TipoAlteracao, number> = { alterado: 0, incluido: 1, removido: 2 };

/** Agrupa as alterações por item, com a descrição do item (da planilha nova, ou da anterior se retirado). */
export function agruparMudancas(
  alteracoes: readonly Alteracao[],
  itensNovos: readonly Item[],
  anterior: Retrato | null,
): Mudanca[] {
  const novos = new Map(itensNovos.map((i) => [i.chave, i]));
  const antigos = new Map((anterior?.itens ?? []).map((i) => [i.chave, i]));
  const porChave = new Map<string, Mudanca>();
  for (const a of alteracoes) {
    let m = porChave.get(a.chave);
    if (!m) {
      const item = a.tipo === "removido" ? antigos.get(a.chave) : novos.get(a.chave) ?? antigos.get(a.chave);
      m = {
        chave: a.chave,
        busca: a.busca,
        tipo: a.tipo,
        descricao: item?.campos.descricao ?? "",
        colunas: [],
        textoBusca: "",
      };
      porChave.set(a.chave, m);
    }
    if (a.tipo === "alterado" && a.campo !== null) {
      m.colunas.push({ campo: a.campo, antes: a.antes ?? "", depois: a.depois ?? "" });
    }
  }
  const lista = [...porChave.values()];
  for (const m of lista) {
    m.textoBusca = semAcento(
      [m.chave, m.descricao, ...m.colunas.flatMap((c) => [c.campo, c.antes, c.depois])].join(" "),
    );
  }
  return lista.sort(
    (x, y) =>
      ORDEM_TIPO[x.tipo] - ORDEM_TIPO[y.tipo] ||
      x.busca.length - y.busca.length ||
      (x.busca < y.busca ? -1 : x.busca > y.busca ? 1 : 0),
  );
}

/** Filtra por tipo, coluna alterada e texto (termos sem acento, todos presentes). */
export function filtrarMudancas(
  mudancas: readonly Mudanca[],
  filtro: { tipo?: TipoAlteracao | ""; coluna?: string; texto?: string },
): Mudanca[] {
  const termos = semAcento(filtro.texto ?? "").split(" ").filter(Boolean);
  return mudancas.filter(
    (m) =>
      (!filtro.tipo || m.tipo === filtro.tipo) &&
      (!filtro.coluna || m.colunas.some((c) => c.campo === filtro.coluna)) &&
      termos.every((t) => m.textoBusca.includes(t)),
  );
}
