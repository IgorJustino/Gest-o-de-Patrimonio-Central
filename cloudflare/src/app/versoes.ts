// Versões salvas neste navegador (IndexedDB): cada consolidação do acervo ou lista de fotos do
// AHAR que o usuário escolheu guardar, para abrir de novo ou comparar com outra depois.
import { gravarLocal, lerLocal } from "./armazem-local.js";

export type TipoVersao = "acervo" | "fotos";

export interface MetaVersao {
  id: string;
  tipo: TipoVersao;
  nome: string;
  /** Quando foi salva. */
  salvoEm: string;
  /** Quando os dados foram gerados (consolidação) ou carregados (fotos): identifica a versão. */
  geradoEm: string;
  arquivo: string;
  /** Resumo curto para a lista (ex.: "11.481 itens · 168 postos com acervo"). */
  resumo: string;
}

const CHAVE_INDICE = "versoes-v1";
const chaveDados = (id: string) => `versao-${id}`;

export async function listarVersoes(tipo?: TipoVersao): Promise<MetaVersao[]> {
  const todas = (await lerLocal<MetaVersao[]>(CHAVE_INDICE)) ?? [];
  return todas.filter((v) => !tipo || v.tipo === tipo).sort((a, b) => b.geradoEm.localeCompare(a.geradoEm));
}

export async function versaoSalva(tipo: TipoVersao, geradoEm: string): Promise<MetaVersao | null> {
  return (await listarVersoes(tipo)).find((v) => v.geradoEm === geradoEm) ?? null;
}

export async function salvarVersao(meta: Omit<MetaVersao, "id" | "salvoEm">, dados: unknown): Promise<MetaVersao | null> {
  const ja = await versaoSalva(meta.tipo, meta.geradoEm);
  if (ja) return ja;
  const nova: MetaVersao = { ...meta, id: `${meta.tipo}-${Date.now().toString(36)}`, salvoEm: new Date().toISOString() };
  if (!(await gravarLocal(chaveDados(nova.id), dados))) return null;
  const todas = (await lerLocal<MetaVersao[]>(CHAVE_INDICE)) ?? [];
  if (!(await gravarLocal(CHAVE_INDICE, [...todas, nova]))) return null;
  return nova;
}

export async function lerVersao<T>(id: string): Promise<T | null> {
  return lerLocal<T>(chaveDados(id));
}

export async function renomearVersao(id: string, nome: string): Promise<void> {
  const todas = (await lerLocal<MetaVersao[]>(CHAVE_INDICE)) ?? [];
  await gravarLocal(CHAVE_INDICE, todas.map((v) => (v.id === id ? { ...v, nome } : v)));
}

export async function apagarVersao(id: string): Promise<void> {
  const todas = (await lerLocal<MetaVersao[]>(CHAVE_INDICE)) ?? [];
  await gravarLocal(CHAVE_INDICE, todas.filter((v) => v.id !== id));
  await gravarLocal(chaveDados(id), null);
}
