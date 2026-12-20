// Lista do acervo para consultar no site: os itens da tabela principal da consolidação, a
// situação de cada posto (quantos itens, quando a planilha foi atualizada) e os links para a
// planilha e a pasta de cada posto no SharePoint. Tudo serializável (vai para o IndexedDB).
import type { ColunaConsolidada, LinhaConsolidada, ResultadoConsolidacao, TabelaConsolidada } from "./consolidacao.js";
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

/** Nome da tabela sem o "(2)" que a consolidação acrescenta a modelos parecidos. */
function nomeBase(nome: string): string {
  return semAcento(nome.replace(/\s*\(\d+\)\s*$/, ""));
}

/**
 * Para cada coluna de `outra`, a coluna correspondente da tabela principal: pela mesma chave ou,
 * quando o título veio diferente (ex.: "l" no lugar de "Número"), pela posição entre duas colunas
 * que casam, se só sobra uma possível. As que não casam ficam como colunas novas.
 */
export function casarColunas(principal: ColunaConsolidada[], outra: ColunaConsolidada[]): Map<string, string> {
  const posP = new Map(principal.map((c, i) => [c.chave, i]));
  const mapa = new Map<string, string>();
  for (const c of outra) if (posP.has(c.chave)) mapa.set(c.chave, c.chave);
  const usadas = new Set(mapa.values());
  outra.forEach((c, k) => {
    if (mapa.has(c.chave) || c.chave.startsWith("(")) return;
    // Só casa quando, entre as mesmas vizinhas que casaram, sobra exatamente uma coluna de cada lado.
    let antes = -1;
    let kAntes = -1;
    for (let j = k - 1; j >= 0; j--) if (mapa.has(outra[j]!.chave)) { antes = posP.get(mapa.get(outra[j]!.chave)!)!; kAntes = j; break; }
    let depois = principal.length;
    let kDepois = outra.length;
    for (let j = k + 1; j < outra.length; j++) if (mapa.has(outra[j]!.chave)) { depois = posP.get(mapa.get(outra[j]!.chave)!)!; kDepois = j; break; }
    const livres = principal.slice(antes + 1, depois).filter((p) => !usadas.has(p.chave) && !p.chave.startsWith("("));
    const soltasDaOutra = outra.slice(kAntes + 1, kDepois).filter((o) => !mapa.has(o.chave) && !o.chave.startsWith("("));
    if (livres.length === 1 && soltasDaOutra.length === 1) {
      mapa.set(c.chave, livres[0]!.chave);
      usadas.add(livres[0]!.chave);
    }
  });
  return mapa;
}

export function montarListaAcervo(r: ResultadoConsolidacao, base = BASE_SHAREPOINT_POSTOS, limite = LIMITE_ITENS_LISTA): ListaAcervo {
  const principal = [...r.tabelas].sort((x, y) => y.linhas.length - x.linhas.length)[0];
  const colunas = principal ? principal.colunas.map((c) => ({ chave: c.chave, titulo: c.titulo })) : [];
  // Tabelas do mesmo modelo que a consolidação separou ("Inventário (2)") entram na lista.
  const juntas: Array<{ tabela: TabelaConsolidada; chaveNaLista: Map<string, string> }> = principal
    ? [{ tabela: principal, chaveNaLista: new Map(principal.colunas.map((c) => [c.chave, c.chave])) }]
    : [];
  if (principal) {
    for (const t of r.tabelas) {
      if (t === principal || nomeBase(t.nome) !== nomeBase(principal.nome)) continue;
      const mapa = casarColunas(principal.colunas, t.colunas);
      for (const c of t.colunas) {
        if (mapa.has(c.chave)) continue;
        if (!colunas.some((x) => x.chave === c.chave)) colunas.push({ chave: c.chave, titulo: c.titulo });
        mapa.set(c.chave, c.chave);
      }
      juntas.push({ tabela: t, chaveNaLista: mapa });
    }
  }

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
  const todas: Array<{ linha: LinhaConsolidada; chaveNaLista: Map<string, string> }> = [];
  for (const j of juntas) for (const linha of j.tabela.linhas) todas.push({ linha, chaveNaLista: j.chaveNaLista });
  const guardar = todas.length <= limite;
  const posColuna = new Map(colunas.map((c, i) => [c.chave, i]));
  for (const { linha, chaveNaLista } of todas) {
    let a = indice.get(linha.arquivo);
    if (a === undefined) {
      a = arquivos.length;
      indice.set(linha.arquivo, a);
      arquivos.push({ caminho: linha.arquivo, posto: linha.posto, modificado: "", situacao: "lido", detalhe: "", itens: 0, link: linkPlanilha(linha.arquivo, base) });
    }
    arquivos[a]!.itens++;
    if (guardar) {
      const v: Array<string | number | null> = colunas.map(() => null);
      for (const [chave, valor] of linha.valores) {
        const k = posColuna.get(chaveNaLista.get(chave) ?? chave);
        if (k !== undefined) v[k] = valor;
      }
      itens.push({ a, l: linha.linha, v });
    }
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
    outrasTabelas: r.tabelas.filter((t) => !juntas.some((j) => j.tabela === t)).map((t) => ({ nome: t.nome, linhas: t.linhas.length })),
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

export type SituacaoItens = "ativos" | "baixados" | "todos";

/** Índice da coluna que diz se o bem foi baixado (Data de baixa, ou Situação), e o teste. */
export function testeBaixado(lista: ListaAcervo): ((item: ItemLista) => boolean) | null {
  const iData = lista.colunas.findIndex((c) => semAcento(c.titulo) === "data de baixa");
  const iSit = lista.colunas.findIndex((c) => semAcento(c.titulo) === "situacao");
  if (iData < 0 && iSit < 0) return null;
  return (item) =>
    (iData >= 0 && item.v[iData] !== null && String(item.v[iData]).trim() !== "") ||
    (iSit >= 0 && /^baixad/.test(semAcento(String(item.v[iSit] ?? ""))));
}

/** Quantos itens da lista são baixados (0 quando a consolidação já deixou só os ativos). */
export function contarBaixados(lista: ListaAcervo): number {
  const baixado = testeBaixado(lista);
  return baixado ? lista.itens.filter(baixado).length : 0;
}

/**
 * A mesma lista só com os ativos ou só com os baixados: itens, e a contagem por planilha e por
 * posto refeitas. Com "todos" (ou sem itens guardados) devolve a própria lista.
 */
export function filtrarPorSituacao(lista: ListaAcervo, s: SituacaoItens): ListaAcervo {
  const baixado = testeBaixado(lista);
  // Lista sem baixados (consolidada só com os ativos): o filtro guardado não se aplica.
  if (s === "todos" || !baixado || lista.itensOmitidos > 0 || !lista.itens.some(baixado)) return lista;
  const itens = lista.itens.filter((i) => baixado(i) === (s === "baixados"));
  const porArquivo = new Array<number>(lista.arquivos.length).fill(0);
  for (const i of itens) porArquivo[i.a]!++;
  const arquivos = lista.arquivos.map((a, k) => ({ ...a, itens: porArquivo[k]! }));
  const porPosto = new Map<string, number>();
  for (const a of arquivos) porPosto.set(a.posto || "(sem posto)", (porPosto.get(a.posto || "(sem posto)") ?? 0) + a.itens);
  const postos = lista.postos.map((p) => {
    const n = porPosto.get(p.nome) ?? 0;
    return { ...p, itens: n, situacao: (n > 0 ? "com_itens" : p.erros > 0 ? "erro" : "sem_itens") as SituacaoPosto };
  });
  return { ...lista, itens, arquivos, postos };
}
