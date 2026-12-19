// Consolidação de muitas planilhas (por exemplo, uma pasta por posto no exterior) numa tabela
// geral auditável. Tudo roda no navegador de quem usa: nenhum arquivo sai do computador.
//
// Garantias:
// - nenhuma coluna some: a tabela é a união das colunas de todas as abas do mesmo modelo;
// - cada linha guarda posto, arquivo, aba e linha de origem;
// - por aba, linhas lidas = incluídas + vazias + cabeçalho repetido (conferência);
// - arquivos idênticos (mesmo SHA-256) entram uma vez só, e o repetido fica registrado;
// - números de patrimônio repetidos são separados em idênticos e conflitantes, nunca apagados.

import type { AbaXlsx, CelulaEspecial } from "./exportacao.js";
import { celulaParaTexto } from "./leitura.js";
import { chaveBusca, semAcento } from "./normalizacao.js";

export const VERSAO_CONSOLIDACAO = "1.0.0";
const LINHAS_PROCURA_CABECALHO = 50;
/** Abas com cabeçalhos ao menos tão parecidos assim (Jaccard) entram na mesma tabela. */
const SEMELHANCA_MINIMA = 0.5;

/** Sinônimos da coluna do número de patrimônio (comparados sem acento e sem maiúsculas). */
const SINONIMOS_PATRIMONIO = [
  "Nº Patrim. Atual",
  "Nº Patrim.",
  "Nº Patrimônio",
  "N° Patrimônio",
  "No Patrimônio",
  "Número de Patrimônio",
  "Número do Patrimônio",
  "Patrimônio",
  "Tombo",
  "Nº de Tombo",
  "Número de Tombo",
  "RP",
  "Nº RP",
].map((s) => chaveTitulo(s));

/**
 * Chave de um título de coluna: sem acento, maiúsculas e pontuação, e com "Nº", "N°", "No.",
 * "Nr." e "Número de" tratados como "numero" ("Nº Patrimônio" = "N° Patrimônio").
 */
export function chaveTitulo(titulo: unknown): string {
  return semAcento(titulo).replace(/^(?:n|no|nr|num|numero)(?: (?:de|do|da|dos|das))? /, "numero ");
}

export interface AbaLida {
  nome: string;
  /** Células como vêm do leitor de xlsx (texto, número, data, booleano, nulo). */
  linhas: unknown[][];
}

export interface ArquivoLido {
  /** Caminho dentro do zip ou da pasta, com "/" como separador. */
  caminho: string;
  tamanho: number;
  sha256: string;
  abas: AbaLida[];
  /** Data de modificação informada pela coleta (opcional). */
  modificado?: string;
  /** Preenchido quando o arquivo não pôde ser lido. */
  erro?: string;
}

export interface ColunaConsolidada {
  chave: string;
  /** Título mais frequente entre as abas. */
  titulo: string;
  /** Todos os títulos encontrados para a mesma coluna, com quantas abas usam cada um. */
  variantes: Map<string, number>;
  abas: number;
}

export interface LinhaConsolidada {
  posto: string;
  arquivo: string;
  aba: string;
  linha: number;
  /** Valores por chave de coluna: texto, ou número quando a célula original era número. */
  valores: Map<string, string | number>;
  busca: string;
}

export interface AbaConferida {
  posto: string;
  arquivo: string;
  aba: string;
  tabela: string | null;
  linhaCabecalho: number | null;
  /** Linhas depois do cabeçalho até a última linha da aba. */
  lidas: number;
  incluidas: number;
  vazias: number;
  cabecalhoRepetido: number;
  /** Linhas de total ou subtotal (somam outras linhas; não são bens). */
  totais: number;
  /** Colunas do modelo da tabela que não existem nesta aba. */
  ausentes: string[];
  motivo: string | null;
}

export interface Repeticao {
  tabela: string;
  patrimonio: string;
  tipo: "identica" | "conflitante";
  ocorrencias: LinhaConsolidada[];
}

export interface TabelaConsolidada {
  nome: string;
  colunas: ColunaConsolidada[];
  chavePatrimonio: string | null;
  linhas: LinhaConsolidada[];
  abas: number;
}

export interface ArquivoConferido {
  posto: string;
  caminho: string;
  tamanho: number;
  sha256: string;
  modificado: string;
  abas: number;
  situacao: "lido" | "repetido" | "erro";
  detalhe: string;
}

export interface ResultadoConsolidacao {
  versao: string;
  tabelas: TabelaConsolidada[];
  arquivos: ArquivoConferido[];
  abas: AbaConferida[];
  repeticoes: Repeticao[];
  verificacoes: Array<{ descricao: string; esperado: number; obtido: number; ok: boolean }>;
}

// --- Posto -----------------------------------------------------------------------------------

function partes(caminho: string): string[] {
  return caminho.split("/").filter((p) => p.length > 0);
}

/**
 * O posto é a primeira pasta depois da raiz comum a todos os arquivos
 * ("Documentos/Embaixada em Roma/Inventário.xlsx" → "Embaixada em Roma").
 * Arquivo solto, sem pasta própria, usa o nome do arquivo.
 */
export function inferirPostos(caminhos: string[]): Map<string, string> {
  const listas = caminhos.map((c) => partes(c));
  const pastas = listas.map((l) => l.slice(0, -1));
  let comum = 0;
  if (pastas.length > 0) {
    const menor = Math.min(...pastas.map((p) => p.length));
    while (comum < menor && pastas.every((p) => p[comum] === pastas[0]![comum])) comum++;
  }
  const saida = new Map<string, string>();
  caminhos.forEach((c, i) => {
    const l = listas[i]!;
    const resto = l.slice(comum);
    const posto = resto.length >= 2 ? resto[0]! : (resto[0] ?? c).replace(/\.[^.]+$/, "");
    saida.set(c, posto);
  });
  return saida;
}

// --- Cabeçalho -------------------------------------------------------------------------------

function textoDe(celula: unknown): string {
  return celulaParaTexto(celula);
}

function pareceNumero(texto: string): boolean {
  return /^[-+]?[\d.,/\s:]+$/.test(texto);
}

/**
 * O cabeçalho é, entre as primeiras linhas, a que tem mais células preenchidas com cara de
 * título (texto, não número nem data); empate fica com a primeira. Exige ao menos 2 títulos.
 */
export function acharCabecalho(linhas: unknown[][]): number | null {
  let melhor: number | null = null;
  let melhorQtd = 1;
  const limite = Math.min(linhas.length, LINHAS_PROCURA_CABECALHO);
  for (let i = 0; i < limite; i++) {
    const textos = (linhas[i] ?? []).map(textoDe).filter((t) => t.length > 0);
    if (textos.length < 2) continue;
    const titulos = textos.filter((t) => !pareceNumero(t) && t.length <= 120).length;
    if (titulos / textos.length < 0.8) continue;
    if (titulos > melhorQtd) {
      melhor = i;
      melhorQtd = titulos;
    }
  }
  return melhor;
}

/** Chaves das colunas de um cabeçalho; títulos repetidos ganham "#2", "#3". */
function chavesCabecalho(cabecalho: unknown[]): Array<{ indice: number; chave: string; titulo: string }> {
  const vistos = new Map<string, number>();
  const saida: Array<{ indice: number; chave: string; titulo: string }> = [];
  cabecalho.forEach((celula, indice) => {
    const titulo = textoDe(celula);
    const base = chaveTitulo(titulo);
    if (!base) return;
    const n = (vistos.get(base) ?? 0) + 1;
    vistos.set(base, n);
    saida.push({ indice, chave: n === 1 ? base : `${base}#${n}`, titulo });
  });
  return saida;
}

function letraDe(indice: number): string {
  let s = "";
  for (let i = indice + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let comuns = 0;
  for (const x of a) if (b.has(x)) comuns++;
  const uniao = a.size + b.size - comuns;
  return uniao === 0 ? 0 : comuns / uniao;
}

// --- Consolidação ----------------------------------------------------------------------------

interface AbaPreparada {
  posto: string;
  arquivo: string;
  aba: AbaLida;
  cabecalho: number;
  colunas: Array<{ indice: number; chave: string; titulo: string }>;
  chaves: Set<string>;
}

function chaveLinha(valores: Map<string, string | number>, ignorar: string | null): string {
  return [...valores.entries()]
    .filter(([k]) => k !== ignorar)
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${semAcento(v)}`)
    .join("\u0001");
}

export function consolidar(arquivos: ArquivoLido[]): ResultadoConsolidacao {
  const postos = inferirPostos(arquivos.map((a) => a.caminho));
  const arquivosConferidos: ArquivoConferido[] = [];
  const abasConferidas: AbaConferida[] = [];
  const preparadas: AbaPreparada[] = [];

  // Entre arquivos idênticos fica o que não parece cópia ("- Cópia", "(2)") e tem o caminho mais curto.
  const pareceCopia = (c: string) => (/c[oó]pia|copy|\(\d+\)\.[^.]+$/i.test(c.split("/").pop() ?? "") ? 1 : 0);
  const preferido = new Map<string, string>();
  for (const a of arquivos) {
    if (a.erro) continue;
    const atual = preferido.get(a.sha256);
    const melhor =
      atual === undefined ||
      pareceCopia(a.caminho) - pareceCopia(atual) < 0 ||
      (pareceCopia(a.caminho) === pareceCopia(atual) &&
        (a.caminho.length < atual.length || (a.caminho.length === atual.length && a.caminho < atual)));
    if (melhor) preferido.set(a.sha256, a.caminho);
  }
  const ordenados = [...arquivos].sort((x, y) => (x.caminho < y.caminho ? -1 : x.caminho > y.caminho ? 1 : 0));
  for (const arq of ordenados) {
    const posto = postos.get(arq.caminho) ?? "";
    const base = {
      posto,
      caminho: arq.caminho,
      tamanho: arq.tamanho,
      sha256: arq.sha256,
      modificado: arq.modificado ?? "",
      abas: arq.abas.length,
    };
    if (arq.erro) {
      arquivosConferidos.push({ ...base, situacao: "erro", detalhe: arq.erro });
      continue;
    }
    const original = preferido.get(arq.sha256);
    if (original !== undefined && original !== arq.caminho) {
      arquivosConferidos.push({ ...base, situacao: "repetido", detalhe: `Idêntico a ${original}: não incluído.` });
      continue;
    }
    arquivosConferidos.push({ ...base, situacao: "lido", detalhe: "" });

    for (const aba of arq.abas) {
      const cabecalho = acharCabecalho(aba.linhas);
      const linhasDepois = cabecalho === null ? 0 : aba.linhas.length - cabecalho - 1;
      const conferida: AbaConferida = {
        posto,
        arquivo: arq.caminho,
        aba: aba.nome,
        tabela: null,
        linhaCabecalho: cabecalho === null ? null : cabecalho + 1,
        lidas: linhasDepois,
        incluidas: 0,
        vazias: 0,
        cabecalhoRepetido: 0,
        totais: 0,
        ausentes: [],
        motivo: null,
      };
      if (cabecalho === null) {
        const preenchidas = aba.linhas.filter((l) => l.some((c) => textoDe(c))).length;
        conferida.motivo = preenchidas === 0 ? "Aba vazia." : "Cabeçalho não encontrado nas primeiras 50 linhas.";
        abasConferidas.push(conferida);
        continue;
      }
      const colunas = chavesCabecalho(aba.linhas[cabecalho] ?? []);
      // Coluna sem título mas com dados também entra, para nada se perder.
      const comTitulo = new Set(colunas.map((c) => c.indice));
      const semTitulo = new Set<number>();
      for (let i = cabecalho + 1; i < aba.linhas.length; i++) {
        (aba.linhas[i] ?? []).forEach((celula, idx) => {
          if (!comTitulo.has(idx) && textoDe(celula)) semTitulo.add(idx);
        });
      }
      for (const idx of [...semTitulo].sort((x, y) => x - y)) {
        const letra = letraDe(idx);
        colunas.push({ indice: idx, chave: `(sem titulo) ${letra}`, titulo: `(sem título) coluna ${letra}` });
      }
      preparadas.push({
        posto,
        arquivo: arq.caminho,
        aba,
        cabecalho,
        colunas,
        // O modelo considera só colunas com título.
        chaves: new Set(colunas.filter((c) => !c.chave.startsWith("(sem titulo)")).map((c) => c.chave)),
      });
      abasConferidas.push(conferida);
    }
  }

  // Agrupa as abas em tabelas pelo modelo do cabeçalho: os modelos mais frequentes primeiro.
  const freq = new Map<string, number>();
  for (const p of preparadas) {
    const assinatura = [...p.chaves].sort().join("|");
    freq.set(assinatura, (freq.get(assinatura) ?? 0) + 1);
  }
  const grupos: Array<{ modelo: Set<string>; membros: AbaPreparada[] }> = [];
  const emOrdem = [...preparadas].sort((x, y) => {
    const fx = freq.get([...x.chaves].sort().join("|"))!;
    const fy = freq.get([...y.chaves].sort().join("|"))!;
    return fy - fx;
  });
  for (const p of emOrdem) {
    let destino: (typeof grupos)[number] | undefined;
    let melhor = SEMELHANCA_MINIMA;
    for (const g of grupos) {
      const s = jaccard(p.chaves, g.modelo);
      if (s >= melhor) {
        melhor = s;
        destino = g;
      }
    }
    if (destino) destino.membros.push(p);
    else grupos.push({ modelo: new Set(p.chaves), membros: [p] });
  }

  const nomesUsados = new Set<string>();
  const tabelas: TabelaConsolidada[] = [];
  const repeticoes: Repeticao[] = [];
  const conferidaDe = new Map(abasConferidas.map((c) => [`${c.arquivo}\u0000${c.aba}`, c]));

  for (const g of grupos) {
    // Nome da tabela: o nome de aba mais comum no grupo.
    // Nome da tabela: o nome de aba mais comum (sem acento), ignorando nomes genéricos.
    const generico = (t: string) => /^(planilha|plan|sheet|folha|hoja|feuil|tabelle)\s*\d*$/.test(semAcento(t));
    const contagemNomes = new Map<string, { n: number; variantes: Map<string, number> }>();
    for (const m of g.membros) {
      if (generico(m.aba.nome)) continue;
      const k = semAcento(m.aba.nome);
      const item = contagemNomes.get(k) ?? { n: 0, variantes: new Map<string, number>() };
      item.n++;
      item.variantes.set(m.aba.nome, (item.variantes.get(m.aba.nome) ?? 0) + 1);
      contagemNomes.set(k, item);
    }
    const escolhido = [...contagemNomes.values()].sort((x, y) => y.n - x.n)[0];
    const maisComum = escolhido
      ? [...escolhido.variantes.entries()].sort((x, y) => y[1] - x[1])[0]![0]
      : `Tabela ${tabelas.length + 1}`;
    let nome = maisComum;
    for (let n = 2; nomesUsados.has(nome.toLowerCase()); n++) nome = `${maisComum} (${n})`;
    nomesUsados.add(nome.toLowerCase());

    // Colunas: ordem do modelo mais frequente, depois as demais na ordem em que aparecem.
    const colunas = new Map<string, ColunaConsolidada>();
    for (const m of g.membros) {
      for (const c of m.colunas) {
        let col = colunas.get(c.chave);
        if (!col) {
          col = { chave: c.chave, titulo: c.titulo, variantes: new Map(), abas: 0 };
          colunas.set(c.chave, col);
        }
        col.abas++;
        col.variantes.set(c.titulo, (col.variantes.get(c.titulo) ?? 0) + 1);
      }
    }
    for (const col of colunas.values()) {
      col.titulo = [...col.variantes.entries()].sort((x, y) => y[1] - x[1])[0]![0];
    }
    const listaColunas = [...colunas.values()];
    const chavePatrimonio =
      SINONIMOS_PATRIMONIO.find((s) => colunas.has(s)) ??
      listaColunas.find((c) => /patrim|tombo/.test(c.chave))?.chave ??
      null;
    const metade = g.membros.length / 2;
    const doModelo = listaColunas.filter((c) => c.abas > metade).map((c) => c.chave);

    const tabela: TabelaConsolidada = { nome, colunas: listaColunas, chavePatrimonio, linhas: [], abas: g.membros.length };
    for (const m of g.membros) {
      const conferida = conferidaDe.get(`${m.arquivo}\u0000${m.aba.nome}`)!;
      conferida.tabela = nome;
      conferida.ausentes = doModelo.filter((k) => !m.chaves.has(k)).map((k) => colunas.get(k)!.titulo);
      const assinaturaCab = m.colunas.map((c) => (c.chave.startsWith("(sem titulo)") ? "" : semAcento(c.titulo))).join("|");
      for (let i = m.cabecalho + 1; i < m.aba.linhas.length; i++) {
        const bruta = m.aba.linhas[i] ?? [];
        const valores = new Map<string, string | number>();
        for (const c of m.colunas) {
          const celula = bruta[c.indice];
          if (typeof celula === "number" && Number.isFinite(celula)) {
            valores.set(c.chave, celula);
            continue;
          }
          const texto = textoDe(celula);
          if (texto) valores.set(c.chave, texto);
        }
        if (valores.size === 0) {
          conferida.vazias++;
          continue;
        }
        if (m.colunas.map((c) => semAcento(textoDe(bruta[c.indice]))).join("|") === assinaturaCab) {
          conferida.cabecalhoRepetido++;
          continue;
        }
        const primeiros = m.colunas.slice(0, 2).map((c) => textoDe(bruta[c.indice]));
        if (primeiros.some((t) => /^(sub-?\s?)?total\b/i.test(t))) {
          conferida.totais++;
          continue;
        }
        const patrimonio = chavePatrimonio ? valores.get(chavePatrimonio) : undefined;
        tabela.linhas.push({
          posto: m.posto,
          arquivo: m.arquivo,
          aba: m.aba.nome,
          linha: i + 1,
          valores,
          busca: patrimonio === undefined ? "" : chaveBusca(String(patrimonio)),
        });
        conferida.incluidas++;
      }
    }

    if (chavePatrimonio) {
      const porNumero = new Map<string, LinhaConsolidada[]>();
      for (const l of tabela.linhas) {
        if (!l.busca) continue;
        const lista = porNumero.get(l.busca);
        if (lista) lista.push(l);
        else porNumero.set(l.busca, [l]);
      }
      for (const [, ocorrencias] of porNumero) {
        if (ocorrencias.length < 2) continue;
        const chaves = new Set(ocorrencias.map((o) => chaveLinha(o.valores, chavePatrimonio)));
        repeticoes.push({
          tabela: nome,
          patrimonio: String(ocorrencias[0]!.valores.get(chavePatrimonio)),
          tipo: chaves.size === 1 ? "identica" : "conflitante",
          ocorrencias,
        });
      }
    }
    tabelas.push(tabela);
  }

  const lidas = abasConferidas.filter((a) => a.linhaCabecalho !== null);
  const somaLidas = lidas.reduce((s, a) => s + a.lidas, 0);
  const somaPartes = lidas.reduce((s, a) => s + a.incluidas + a.vazias + a.cabecalhoRepetido + a.totais, 0);
  const somaTabelas = tabelas.reduce((s, t) => s + t.linhas.length, 0);
  const somaIncluidas = lidas.reduce((s, a) => s + a.incluidas, 0);
  const verificacoes = [
    { descricao: "Linhas lidas = incluídas + vazias + cabeçalho repetido + totais", esperado: somaLidas, obtido: somaPartes },
    { descricao: "Linhas nas tabelas = linhas incluídas por aba", esperado: somaIncluidas, obtido: somaTabelas },
    {
      descricao: "Arquivos = lidos + repetidos + com erro",
      esperado: arquivos.length,
      obtido: arquivosConferidos.length,
    },
  ].map((v) => ({ ...v, ok: v.esperado === v.obtido }));

  return {
    versao: VERSAO_CONSOLIDACAO,
    tabelas,
    arquivos: arquivosConferidos,
    abas: abasConferidas,
    repeticoes,
    verificacoes,
  };
}

// --- Relatório -------------------------------------------------------------------------------

const n = (valor: number): CelulaEspecial => ({ numero: valor });
const COR_FALHA = "#F8CBAD";
const COR_AVISO = "#FFE699";

export function montarRelatorioConsolidacao(r: ResultadoConsolidacao, geradoEm: string): AbaXlsx[] {
  const abas: AbaXlsx[] = [];
  const lidos = r.arquivos.filter((a) => a.situacao === "lido").length;
  const repetidos = r.arquivos.filter((a) => a.situacao === "repetido").length;
  const erros = r.arquivos.filter((a) => a.situacao === "erro").length;
  const semCabecalho = r.abas.filter((a) => a.motivo !== null).length;
  const conflitantes = r.repeticoes.filter((x) => x.tipo === "conflitante").length;

  const resumo: unknown[][] = [
    ["Arquivos encontrados", n(r.arquivos.length), ""],
    ["Arquivos lidos", n(lidos), ""],
    ["Arquivos idênticos a outro (não incluídos)", n(repetidos), "Mesmo conteúdo (SHA-256) que um arquivo já lido."],
    ["Arquivos com erro de leitura", n(erros), "Ver aba Arquivos."],
    ["Abas sem cabeçalho (não incluídas)", n(semCabecalho), "Ver aba Abas."],
    ["Postos", n(new Set(r.arquivos.map((a) => a.posto)).size), ""],
    ...r.tabelas.map((t) => [`Linhas na tabela "${t.nome}"`, n(t.linhas.length), `${t.abas} abas, ${t.colunas.length} colunas.`]),
    ["Números de patrimônio repetidos — idênticos", n(r.repeticoes.length - conflitantes), "Mesmos dados em todas as ocorrências."],
    ["Números de patrimônio repetidos — conflitantes", n(conflitantes), "Dados diferentes entre as ocorrências: conferir."],
    ["", "", ""],
    ["CONFERÊNCIA DOS TOTAIS", "", ""],
    ...r.verificacoes.map((v) => [v.descricao, v.ok ? "OK" : "FALHA", `${v.esperado} × ${v.obtido}`]),
    ["", "", ""],
    ["Versão da consolidação", r.versao, ""],
    ["Gerado em", geradoEm, ""],
  ];
  abas.push({
    nome: "Resumo",
    cabecalho: ["Indicador", "Valor", "Observação"],
    linhas: resumo,
    larguras: [52, 14, 70],
    negrito: new Set([resumo.findIndex((l) => l[0] === "CONFERÊNCIA DOS TOTAIS")]),
  });

  for (const t of r.tabelas) {
    abas.push({
      nome: t.nome,
      cabecalho: ["Posto", "Arquivo", "Aba", "Linha", ...t.colunas.map((c) => c.titulo)],
      linhas: t.linhas.map((l) => [
        l.posto,
        l.arquivo,
        l.aba,
        n(l.linha),
        ...t.colunas.map((c) => {
          const v = l.valores.get(c.chave);
          return typeof v === "number" ? n(v) : (v ?? "");
        }),
      ]),
      larguras: [28, 40, 18, 8, ...t.colunas.map(() => 22)],
      filtro: true,
    });
  }

  abas.push({
    nome: "Arquivos",
    cabecalho: ["Posto", "Arquivo", "Situação", "Detalhe", "Abas", "Tamanho (bytes)", "Modificado", "SHA-256"],
    linhas: r.arquivos.map((a) => [
      a.posto,
      a.caminho,
      { lido: "Lido", repetido: "Idêntico a outro", erro: "Erro" }[a.situacao],
      a.detalhe,
      n(a.abas),
      n(a.tamanho),
      a.modificado,
      a.sha256,
    ]),
    coresFundo: r.arquivos.map((a) =>
      a.situacao === "lido" ? [] : Array(8).fill(a.situacao === "erro" ? COR_FALHA : COR_AVISO),
    ),
    larguras: [28, 50, 16, 50, 7, 14, 20, 66],
    filtro: true,
  });

  abas.push({
    nome: "Abas",
    cabecalho: [
      "Posto",
      "Arquivo",
      "Aba",
      "Tabela",
      "Linha do cabeçalho",
      "Linhas lidas",
      "Incluídas",
      "Vazias",
      "Cabeçalho repetido",
      "Linhas de total",
      "Conferência",
      "Colunas do modelo ausentes",
      "Motivo",
    ],
    linhas: r.abas.map((a) => [
      a.posto,
      a.arquivo,
      a.aba,
      a.tabela ?? "",
      a.linhaCabecalho === null ? "" : n(a.linhaCabecalho),
      n(a.lidas),
      n(a.incluidas),
      n(a.vazias),
      n(a.cabecalhoRepetido),
      n(a.totais),
      a.motivo ? "Não incluída" : a.lidas === a.incluidas + a.vazias + a.cabecalhoRepetido + a.totais ? "OK" : "FALHA",
      a.ausentes.join("; "),
      a.motivo ?? "",
    ]),
    coresFundo: r.abas.map((a) => (a.motivo ? Array(13).fill(COR_AVISO) : a.ausentes.length > 0 ? [...Array(11).fill(undefined), COR_AVISO] : [])),
    larguras: [28, 50, 18, 18, 10, 10, 10, 8, 10, 10, 12, 50, 40],
    filtro: true,
  });

  abas.push({
    nome: "Colunas",
    cabecalho: ["Tabela", "Coluna", "Presente em (abas)", "Total de abas da tabela", "Títulos encontrados"],
    linhas: r.tabelas.flatMap((t) =>
      t.colunas.map((c) => [
        t.nome,
        c.titulo,
        n(c.abas),
        n(t.abas),
        [...c.variantes.entries()].map(([titulo, q]) => `${titulo} (${q})`).join("; "),
      ]),
    ),
    coresFundo: r.tabelas.flatMap((t) => t.colunas.map((c) => (c.abas < t.abas ? Array(5).fill(COR_AVISO) : []))),
    larguras: [20, 36, 12, 12, 80],
    filtro: true,
  });

  abas.push({
    nome: "Repetições",
    cabecalho: ["Tabela", "Patrimônio", "Tipo", "Ocorrências", "Postos", "Origens (arquivo:linha)"],
    linhas: r.repeticoes.map((x) => [
      x.tabela,
      x.patrimonio,
      x.tipo === "identica" ? "Idêntica" : "Conflitante",
      n(x.ocorrencias.length),
      [...new Set(x.ocorrencias.map((o) => o.posto))].join("; "),
      x.ocorrencias.map((o) => `${o.arquivo}:${o.linha}`).join("; "),
    ]),
    coresFundo: r.repeticoes.map((x) => (x.tipo === "conflitante" ? Array(6).fill(COR_AVISO) : [])),
    larguras: [20, 18, 12, 11, 40, 90],
    filtro: true,
  });

  const metodo: Array<[string, string]> = [
    ["Objetivo", "Reunir as planilhas de todos os postos numa tabela geral sem perder linha nem coluna, com origem rastreável."],
    ["Posto", "Primeira pasta depois da pasta comum a todos os arquivos. Arquivo solto usa o próprio nome."],
    ["Cabeçalho", "Em cada aba, entre as 50 primeiras linhas, a linha com mais células com cara de título (texto, não número nem data)."],
    ["Tabelas", "Abas com cabeçalhos parecidos (ao menos metade das colunas em comum) formam uma tabela. Modelos diferentes, como móveis e acervo histórico, viram tabelas separadas. O nome é o nome de aba mais comum, ignorando nomes genéricos como Planilha1."],
    ["Colunas", "União das colunas de todas as abas da tabela; títulos iguais sem acento e sem maiúsculas são a mesma coluna. Nenhuma coluna é descartada. A aba Colunas mostra em quantas abas cada uma aparece e as grafias encontradas."],
    ["Valores", "Preservados como estão; números continuam números. Espaços repetidos são unidos, como no resto da Central."],
    ["Linhas excluídas", "Só linhas vazias, linhas que repetem o cabeçalho e linhas de total ou subtotal (\"Total\" numa das duas primeiras colunas). A aba Abas confere, para cada aba: lidas = incluídas + vazias + cabeçalho repetido + totais."],
    ["Arquivos repetidos", "Arquivos com o mesmo conteúdo (SHA-256) entram uma vez, preferindo o que não parece cópia; os demais ficam registrados na aba Arquivos."],
    ["Patrimônio repetido", "Mesmo número em mais de uma linha: idêntica (mesmos dados) ou conflitante. Nada é apagado; a aba Repetições lista todas as origens."],
    ["Privacidade", "A consolidação roda no navegador de quem usa; os arquivos não são enviados a nenhum servidor."],
  ];
  abas.push({ nome: "Metodologia", cabecalho: ["Item", "Descrição"], linhas: metodo, larguras: [22, 120] });
  return abas;
}
