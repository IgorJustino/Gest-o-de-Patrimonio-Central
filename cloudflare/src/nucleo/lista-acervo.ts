// Lista do acervo para consultar no site: os itens da tabela principal da consolidação, a
// situação de cada posto (quantos itens, quando a planilha foi atualizada) e os links para a
// planilha e a pasta de cada posto no SharePoint. Tudo serializável (vai para o IndexedDB).
import type { ResultadoConsolidacao } from "./consolidacao.js";
import { semAcento } from "./normalizacao.js";

export const VERSAO_LISTA_ACERVO = 1;

/** Biblioteca do site CPAT onde ficam as pastas dos postos (o caminho no zip começa em "Postos/"). */
export const BASE_SHAREPOINT_POSTOS = "https://mregovbr.sharepoint.com/sites/CPAT/Shared Documents/";

export interface ArquivoLista {
  caminho: string;
  posto: string;
  modificado: string;
  situacao: "lido" | "repetido" | "erro";
  detalhe: string;
  /** Itens desta planilha na lista. */
  itens: number;
  /** Abre a planilha no Excel do navegador. */
  link: string | null;
}

export type SituacaoPosto = "com_itens" | "sem_itens" | "erro";

export interface PostoLista {
  nome: string;
  itens: number;
  planilhas: number;
  /** Data de modificação mais recente entre as planilhas do posto (ISO), ou "". */
  atualizado: string;
  erros: number;
  situacao: SituacaoPosto;
  pasta: string | null;
}

export interface ItemLista {
  /** Índice em `arquivos`. */
  a: number;
  /** Linha na planilha original. */
  l: number;
  /** Valores na ordem de `colunas`. */
  v: Array<string | number | null>;
}

export interface ListaAcervo {
  versao: number;
  tabela: string;
  colunas: Array<{ chave: string; titulo: string }>;
  arquivos: ArquivoLista[];
  postos: PostoLista[];
  itens: ItemLista[];
  /** Itens que não vieram por serem muitos para o navegador (ver `LIMITE_ITENS_LISTA`). */
  itensOmitidos: number;
  /** Linhas de outras tabelas (ex.: Imóveis), que não entram na lista. */
  outrasTabelas: Array<{ nome: string; linhas: number }>;
}

function codificar(caminho: string): string {
  return encodeURI(caminho).replace(/#/g, "%23").replace(/\?/g, "%3F");
}

/** Link da planilha no SharePoint, quando o caminho veio da coleta da pasta Postos. */
export function linkPlanilha(caminho: string, base = BASE_SHAREPOINT_POSTOS): string | null {
  return caminho.startsWith("Postos/") ? `${base}${codificar(caminho)}?web=1` : null;
}

/** Link da pasta do posto: o caminho até a pasta com o nome do posto. */
export function linkPasta(caminho: string, posto: string, base = BASE_SHAREPOINT_POSTOS): string | null {
  if (!caminho.startsWith("Postos/")) return null;
  const partes = caminho.split("/");
  const i = partes.indexOf(posto);
  const pasta = i > 0 ? partes.slice(0, i + 1) : partes.slice(0, -1);
  return `${base}${codificar(pasta.join("/"))}`;
}

/** Acima disso a lista guarda só a situação dos postos: o navegador não aguenta bem mais itens. */
export const LIMITE_ITENS_LISTA = 120_000;

export function montarListaAcervo(r: ResultadoConsolidacao, base = BASE_SHAREPOINT_POSTOS, limite = LIMITE_ITENS_LISTA): ListaAcervo {
  const principal = [...r.tabelas].sort((x, y) => y.linhas.length - x.linhas.length)[0];
  const colunas = principal ? principal.colunas.map((c) => ({ chave: c.chave, titulo: c.titulo })) : [];

  const indice = new Map<string, number>();
  const arquivos: ArquivoLista[] = r.arquivos.map((a, i) => {
    indice.set(a.caminho, i);
    return {
      caminho: a.caminho,
      posto: a.posto,
      modificado: a.modificado,
      situacao: a.situacao,
      detalhe: a.detalhe,
      itens: 0,
      link: linkPlanilha(a.caminho, base),
    };
  });

  const itens: ItemLista[] = [];
  const todas = principal?.linhas ?? [];
  const guardar = todas.length <= limite;
  for (const linha of todas) {
    let a = indice.get(linha.arquivo);
    if (a === undefined) {
      a = arquivos.length;
      indice.set(linha.arquivo, a);
      arquivos.push({ caminho: linha.arquivo, posto: linha.posto, modificado: "", situacao: "lido", detalhe: "", itens: 0, link: linkPlanilha(linha.arquivo, base) });
    }
    arquivos[a]!.itens++;
    if (guardar) itens.push({ a, l: linha.linha, v: colunas.map((c) => linha.valores.get(c.chave) ?? null) });
  }

  const porPosto = new Map<string, PostoLista>();
  for (const arq of arquivos) {
    const nome = arq.posto || "(sem posto)";
    let p = porPosto.get(nome);
    if (!p) {
      p = { nome, itens: 0, planilhas: 0, atualizado: "", erros: 0, situacao: "sem_itens", pasta: linkPasta(arq.caminho, arq.posto, base) };
      porPosto.set(nome, p);
    }
    p.planilhas++;
    p.itens += arq.itens;
    if (arq.situacao === "erro") p.erros++;
    if (arq.modificado > p.atualizado) p.atualizado = arq.modificado;
  }
  const postos = [...porPosto.values()]
    .map((p) => ({ ...p, situacao: (p.itens > 0 ? "com_itens" : p.erros > 0 ? "erro" : "sem_itens") as SituacaoPosto }))
    .sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"));

  return {
    versao: VERSAO_LISTA_ACERVO,
    tabela: principal?.nome ?? "",
    colunas,
    arquivos,
    postos,
    itens,
    itensOmitidos: guardar ? 0 : todas.length,
    outrasTabelas: r.tabelas.filter((t) => t !== principal).map((t) => ({ nome: t.nome, linhas: t.linhas.length })),
  };
}

/** Chave para cruzar nomes de posto entre bibliotecas ("Roma (E)" e "roma (e)" são o mesmo). */
export function chavePosto(nome: string): string {
  return semAcento(nome).replace(/\s+/g, " ").trim();
}

/** Texto de busca de cada item, sem acento e em minúsculas. */
export function textoBuscaItem(lista: ListaAcervo, item: ItemLista): string {
  const arq = lista.arquivos[item.a];
  return semAcento([arq?.posto ?? "", ...item.v.map((x) => (x === null ? "" : String(x)))].join(" "));
}
