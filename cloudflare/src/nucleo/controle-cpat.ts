// Controle dos inventários da CPAT, lido do SharePoint pelo favorito "Ler controle da CPAT":
// situação do inventário anual por posto (e da SERE e dos escritórios regionais), o Histórico de
// Alterações das planilhas dos postos e a Conciliação Contábil. Aqui só a leitura e os cruzamentos.
import { semAcento } from "./normalizacao.js";

export interface TabelaSharePoint {
  titulo: string;
  colunas: string[];
  linhas: Array<Record<string, string | null>>;
}

export interface ControleCpat {
  tipo: "controle-cpat";
  versao: number;
  geradoEm: string;
  site: string;
  postos: TabelaSharePoint | null;
  sere: TabelaSharePoint | null;
  regionais: TabelaSharePoint | null;
  historico: TabelaSharePoint | null;
  naoSiafizados: TabelaSharePoint | null;
  conciliacao: Array<{ arquivo: string; modificado: string; link: string }> | null;
  faltando: string[];
}

export interface PostoControle {
  posto: string;
  nome: string;
  continente: string;
  pais: string;
  /** Situação do inventário anual por ano ("2025" → "Recebido"). */
  anos: Record<string, string>;
  siafizado: boolean;
}

export interface Alteracao {
  posto: string;
  arquivo: string;
  versao: string;
  data: string;
  /** Caminho no site ("Shared Documents/Postos/Caracas (E)/…"). */
  caminho: string;
  /** Cópia guardada na subpasta "Histórico" do posto, não a planilha em uso. */
  copiaHistorico: boolean;
}

export interface ResumoAlteracoesPosto {
  posto: string;
  ultima: string;
  /** Gravações no período pedido. */
  vezes: number;
  arquivos: string[];
}

/** Nome do posto comparável entre o SharePoint e as pastas: sem acento, caixa e espaços extras. */
export function chaveNomePosto(nome: string): string {
  return semAcento(nome).replace(/\s+/g, " ").trim();
}

function coluna(t: TabelaSharePoint, re: RegExp): string | undefined {
  return t.colunas.find((c) => re.test(semAcento(c)));
}

/** Aceita só o .json do favorito: confere o tipo e o formato básico. */
export function lerControle(texto: string): ControleCpat {
  let dados: unknown;
  try {
    dados = JSON.parse(texto);
  } catch {
    throw new Error("O arquivo não é um .json válido.");
  }
  const d = dados as Partial<ControleCpat>;
  if (!d || d.tipo !== "controle-cpat" || typeof d.geradoEm !== "string") {
    throw new Error('Este não é o arquivo do favorito "Ler controle da CPAT" (controle-cpat-….json).');
  }
  for (const k of ["postos", "sere", "regionais", "historico", "naoSiafizados"] as const) {
    const t = d[k];
    if (t !== null && t !== undefined && (!Array.isArray(t.colunas) || !Array.isArray(t.linhas) || t.linhas.some((l) => !l || typeof l !== "object"))) {
      throw new Error(`O arquivo está incompleto (${k}).`);
    }
  }
  if (d.conciliacao !== null && d.conciliacao !== undefined && !Array.isArray(d.conciliacao)) {
    throw new Error("O arquivo está incompleto (conciliação).");
  }
  if (d.faltando !== undefined && !Array.isArray(d.faltando)) throw new Error("O arquivo está incompleto.");
  return {
    tipo: "controle-cpat",
    versao: d.versao ?? 1,
    geradoEm: d.geradoEm,
    site: d.site ?? "",
    postos: d.postos ?? null,
    sere: d.sere ?? null,
    regionais: d.regionais ?? null,
    historico: d.historico ?? null,
    naoSiafizados: d.naoSiafizados ?? null,
    conciliacao: d.conciliacao ?? null,
    faltando: d.faltando ?? [],
  };
}

/** Colunas de ano ("2021", "2025") de uma tabela, do mais recente para o mais antigo. */
export function colunasAno(t: TabelaSharePoint | null): string[] {
  return (t?.colunas ?? []).filter((c) => /^\d{4}$/.test(c.trim())).sort((a, b) => b.localeCompare(a));
}

/**
 * O ano mais recente com pelo menos um quarto das linhas preenchidas: no começo do ano o novo
 * inventário ainda tem poucas respostas (em dez/2026, 3 de 234), e o que vale é o do ano anterior.
 */
export function anoAtual(t: TabelaSharePoint | null): string | null {
  const anos = colunasAno(t);
  let melhor: [string, number] | null = null;
  for (const a of anos) {
    const preenchidas = t!.linhas.filter((l) => limparSituacao(l[a]) !== "").length;
    if (preenchidas > 0 && preenchidas > t!.linhas.length / 4) return a;
    if (!melhor || preenchidas > melhor[1]) melhor = [a, preenchidas];
  }
  // Nenhum ano com respostas suficientes: o que tem mais respostas.
  return melhor?.[0] ?? null;
}

export function postosDoControle(c: ControleCpat): PostoControle[] {
  const t = c.postos;
  if (!t) return [];
  const naoSiaf = new Set((c.naoSiafizados?.linhas ?? []).map((l) => chaveNomePosto(l["Title"] ?? l["Título"] ?? "")));
  const cNome = coluna(t, /^titulo$/) ?? coluna(t, /^nome/);
  const cCont = coluna(t, /^continente/);
  const cPais = coluna(t, /^pais/);
  const anos = colunasAno(t);
  return t.linhas
    .map((l) => {
      const posto = (l["Title"] ?? "").trim();
      return {
        posto,
        nome: (cNome ? l[cNome] : null)?.trim() || posto,
        continente: (cCont ? l[cCont] : null)?.trim() ?? "",
        pais: (cPais ? l[cPais] : null)?.trim() ?? "",
        anos: Object.fromEntries(anos.map((a) => [a, limparSituacao(l[a])]).filter(([, v]) => v !== "")),
        siafizado: !naoSiaf.has(chaveNomePosto(posto)),
      };
    })
    .filter((p) => p.posto !== "");
}

export function alteracoesDoControle(c: ControleCpat): Alteracao[] {
  const t = c.historico;
  if (!t) return [];
  const cData = coluna(t, /^data/) ?? "_modificado";
  const cArq = coluna(t, /^arquivo/);
  const cVer = coluna(t, /^vers/);
  const cCaminho = coluna(t, /^dependencia/);
  return t.linhas
    .map((l) => {
      const caminho = (cCaminho ? l[cCaminho] : null) ?? "";
      return {
        posto: (l["Posto"] ?? "").trim(),
        arquivo: (cArq ? l[cArq] : null) ?? "",
        versao: (cVer ? l[cVer] : null) ?? "",
        data: dataIso(l[cData] || l["_modificado"] || ""),
        caminho,
        copiaHistorico: /\/hist[oó]rico\//i.test(decodificar(caminho)),
      };
    })
    .filter((a) => a.posto !== "" && a.data !== "")
    .sort((a, b) => b.data.localeCompare(a.data));
}

/** Data em ISO UTC com milissegundos, para comparar como texto ("…17Z" e "…17.000Z" iguais). */
export function dataIso(v: string): string {
  const d = new Date(v);
  return v && !Number.isNaN(d.getTime()) ? d.toISOString() : "";
}

/** Só endereços http(s); qualquer outro vira vazio (o nome aparece sem link). */
export function linkSeguro(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch {
    return "";
  }
}

function decodificar(t: string): string {
  try {
    return decodeURIComponent(t);
  } catch {
    return t;
  }
}

/** Link para abrir o arquivo no SharePoint, a partir do caminho no site. */
export function linkAlteracao(site: string, a: Alteracao): string {
  if (!a.caminho) return "";
  return linkSeguro(`${site.replace(/\/$/, "")}/${a.caminho.split("/").map(encodeURIComponent).join("/")}?web=1`);
}

/**
 * Por posto: última gravação, quantas no período e em quais arquivos. `desde` vazio = todo o
 * histórico. As cópias guardadas na subpasta "Histórico" não contam: não são a planilha em uso.
 */
export function resumoAlteracoes(alteracoes: Alteracao[], desde = ""): Map<string, ResumoAlteracoesPosto> {
  const m = new Map<string, ResumoAlteracoesPosto>();
  for (const a of alteracoes) {
    if (a.copiaHistorico) continue;
    const k = chaveNomePosto(a.posto);
    let r = m.get(k);
    if (!r) {
      r = { posto: a.posto, ultima: a.data, vezes: 0, arquivos: [] };
      m.set(k, r);
    }
    if (a.data > r.ultima) r.ultima = a.data;
    if (!desde || a.data >= desde) {
      r.vezes++;
      if (a.arquivo && !r.arquivos.includes(a.arquivo)) r.arquivos.push(a.arquivo);
    }
  }
  return m;
}

/** Situação como na tela: sem espaços extras, "*" vira vazio, e listas antigas ('["Recebido"]') viram texto. */
export function limparSituacao(v: string | null | undefined): string {
  let t = String(v ?? "").trim();
  if (t.startsWith("[")) {
    try {
      const lista = JSON.parse(t) as unknown;
      if (Array.isArray(lista)) t = lista.map((x) => String(x).trim()).join(" + ");
    } catch {
      // fica como veio
    }
  }
  t = t.replace(/\s+/g, " ").trim();
  if (/^\*+$/.test(t)) return "";
  // "falta dependência" e "Falta Dependência" são a mesma situação.
  return t.charAt(0).toUpperCase() + t.slice(1).replace(/\b(Recebido|Dependência|Assinatura|Inventário|Fechado|Prorrogado|Entregue)\b/gi, (p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase());
}

/** Contagem por situação ("Recebido", "Não Recebido"…), da maior para a menor. */
export function contarSituacoes(valores: string[]): Array<[string, number]> {
  const c = new Map<string, number>();
  for (const v of valores) {
    const k = v.trim() || "Sem informação";
    c.set(k, (c.get(k) ?? 0) + 1);
  }
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR"));
}

export type TomSituacao = "ok" | "pendente" | "parcial" | "fora" | "vazio";

/** Cor de cada situação do inventário anual. */
export function tomSituacao(s: string): TomSituacao {
  const t = semAcento(s);
  if (!t || t === "em branco") return "vazio";
  if (/^(recebid|entregue)/.test(t)) return "ok";
  if (/extint|fechad|nao se aplica/.test(t)) return "fora";
  if (/^nao (recebid|entregue)/.test(t)) return "pendente";
  return "parcial";
}
