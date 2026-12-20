// Consolidação de muitas planilhas (por exemplo, uma pasta por posto no exterior) numa tabela
// geral auditável. Tudo roda no navegador de quem usa: nenhum arquivo sai do computador.
//
// Garantias:
// - nenhuma coluna some: a tabela é a união das colunas de todas as abas do mesmo modelo;
// - cada linha guarda posto, arquivo, aba e linha de origem;
// - por aba, linhas lidas = incluídas + vazias + cabeçalho repetido (conferência);
// - arquivos idênticos (mesmo SHA-256) entram uma vez só, e o repetido fica registrado;
// - números de patrimônio repetidos são separados em idênticos e conflitantes, nunca apagados;
// - o que fica de fora por opção (abas não usadas, bens baixados, colunas de cálculo) é contado.

import type { AbaXlsx, CelulaEspecial } from "./exportacao.js";
import { celulaParaTexto } from "./leitura.js";
import { chaveBusca, semAcento } from "./normalizacao.js";

export const VERSAO_CONSOLIDACAO = "1.1.0";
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
  "Número",
].map((s) => chaveTitulo(s));

/** Chave de patrimônio que é só "Número": numeração própria de cada planilha. */
const CHAVE_NUMERO_LOCAL = chaveTitulo("Número");

export interface OpcoesConsolidacao {
  /** Abas a usar quando existem no arquivo (as outras ficam de fora); se nenhuma existir, todas. */
  abasPreferidas: string[];
  /** Deixa de fora as linhas com data de baixa ou situação "Baixado", contando quantas. */
  soAtivos: boolean;
  /** Contas SIAFI a manter (só dígitos); vazio = todas. Aba sem a coluna Conta fica sem linhas. */
  contas: string[];
  /** Título de coluna a partir do qual tudo à direita é descartado (colunas de cálculo). */
  cortarEmTitulo: string | null;
  /** Rótulos procurados acima do cabeçalho; o valor ao lado vira uma coluna da tabela. */
  camposAcima: string[];
}

/** Conta SIAFI das obras de arte e peças de exposição: o acervo (AHAR, antigo grupo 44). */
export const CONTA_ACERVO = "123110406";

/** Grupo antigo equivalente a cada conta: usado quando a Conta SIAFI vem com erro (#N/A) ou vazia. */
export const GRUPO_ANTIGO_DA_CONTA: Record<string, string> = { [CONTA_ACERVO]: "44" };

export const OPCOES_CONSOLIDACAO_PADRAO: OpcoesConsolidacao = {
  abasPreferidas: ["Inventário", "Registro Imóveis"],
  soAtivos: true,
  contas: [],
  cortarEmTitulo: "coluna vazia",
  camposAcima: ["Unidade Gestora Responsável"],
};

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
  /** Linhas de bens baixados já retiradas por `reduzirArquivo`. */
  baixadas?: number;
  /** Linhas de outras contas já retiradas por `reduzirArquivo` (opção `contas`). */
  outrasContas?: number;
  /** Linhas mantidas pelo Grupo antigo porque a Conta SIAFI veio vazia ou com erro (#N/A). */
  contaPeloGrupo?: number;
  /** Linhas (número na planilha) que entraram pelo Grupo antigo: a redução pode rodar duas vezes. */
  peloGrupoLinhas?: number[];
  /** Número da linha na planilha original de cada linha (quando alguma foi retirada). */
  origem?: number[];
  /** Colunas de cálculo já retiradas por `reduzirArquivo`. */
  colunasCortadas?: number;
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
  /** Abas que existem no arquivo mas não foram usadas (ver `abasPreferidas`). */
  abasNaoUsadas?: string[];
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
  /** Bens baixados, deixados de fora por opção. */
  baixadas: number;
  /** Bens de outras contas SIAFI, deixados de fora por opção. */
  outrasContas: number;
  /** Incluídas pelo Grupo antigo (Conta SIAFI com #N/A ou vazia): revisar no arquivo. */
  contaPeloGrupo: number;
  /** Colunas de cálculo descartadas por opção. */
  colunasCortadas: number;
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
  abasNaoUsadas: string[];
  situacao: "lido" | "repetido" | "erro";
  detalhe: string;
}

export interface ResultadoConsolidacao {
  versao: string;
  opcoes: OpcoesConsolidacao;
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

/** Hash de 53 bits (cyrb53): só para comparar conteúdo sem guardar textos grandes. */
function hash53(texto: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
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

// --- Redução (opções) --------------------------------------------------------------------------

/** Aplica o corte de colunas e o filtro de baixados a uma aba. Pode ser aplicada de novo sem efeito. */
export function reduzirAba(aba: AbaLida, o: OpcoesConsolidacao): AbaLida {
  const cab = acharCabecalho(aba.linhas);
  if (cab === null) return aba;
  let linhas = aba.linhas;
  let colunasCortadas = aba.colunasCortadas ?? 0;
  let baixadas = aba.baixadas ?? 0;
  if (o.cortarEmTitulo) {
    const alvo = chaveTitulo(o.cortarEmTitulo);
    const corte = (linhas[cab] ?? []).findIndex((c) => chaveTitulo(textoDe(c)) === alvo);
    if (corte >= 0) {
      let largura = 0;
      for (const l of linhas) largura = Math.max(largura, l.length);
      colunasCortadas += largura - corte;
      linhas = linhas.map((l) => (l.length > corte ? l.slice(0, corte) : l));
    }
  }
  let outrasContas = aba.outrasContas ?? 0;
  const peloGrupoLinhas = new Set(aba.peloGrupoLinhas ?? []);
  const colunas = chavesCabecalho(linhas[cab] ?? []);
  const iBaixa = o.soAtivos ? colunas.find((c) => c.chave === "data de baixa")?.indice : undefined;
  const iSituacao = o.soAtivos ? colunas.find((c) => c.chave === "situacao")?.indice : undefined;
  const contas = new Set(o.contas.map((c) => c.replace(/\D/g, "")).filter((c) => c));
  const iConta = colunas.find((c) => c.chave === "conta siafi")?.indice ?? colunas.find((c) => /^conta\b/.test(c.chave))?.indice;
  const iGrupo = colunas.find((c) => c.chave === "grupo antigo")?.indice ?? colunas.find((c) => /^grupo\b/.test(c.chave))?.indice;
  const gruposAceitos = new Set([...contas].map((c) => GRUPO_ANTIGO_DA_CONTA[c]).filter((g): g is string => !!g));
  if (iBaixa !== undefined || iSituacao !== undefined || contas.size > 0) {
    const mantidas = linhas.slice(0, cab + 1);
    const numeros = linhas.slice(0, cab + 1).map((_, i) => aba.origem?.[i] ?? i + 1);
    for (let i = cab + 1; i < linhas.length; i++) {
      const l = linhas[i] ?? [];
      const comData = iBaixa !== undefined && textoDe(l[iBaixa]) !== "";
      const situacaoBaixado = iSituacao !== undefined && /^baixad/.test(semAcento(textoDe(l[iSituacao])));
      // Linha vazia fica, para ser contada como vazia; as outras precisam ser da conta pedida.
      const vazia = l.every((c) => textoDe(c) === "");
      const conta = iConta === undefined ? "" : textoDe(l[iConta]).replace(/\D/g, "");
      // Conta vazia ou com erro (#N/A chega vazio), nunca texto qualquer; e o grupo exato.
      const peloGrupo =
        contas.size > 0 &&
        !vazia &&
        iConta !== undefined &&
        textoDe(l[iConta]).trim() === "" &&
        iGrupo !== undefined &&
        gruposAceitos.has(textoDe(l[iGrupo]).replace(/\s/g, ""));
      const foraDaConta = contas.size > 0 && !vazia && !contas.has(conta) && !peloGrupo;
      if (comData || situacaoBaixado) baixadas++;
      else if (foraDaConta) outrasContas++;
      else {
        if (peloGrupo) peloGrupoLinhas.add(aba.origem?.[i] ?? i + 1);
        mantidas.push(l);
        numeros.push(aba.origem?.[i] ?? i + 1);
      }
    }
    if (mantidas.length !== linhas.length) {
      return { ...aba, linhas: mantidas, origem: numeros, baixadas, outrasContas, ...grupo(peloGrupoLinhas), colunasCortadas };
    }
  }
  return { ...aba, linhas, baixadas, outrasContas, ...grupo(peloGrupoLinhas), colunasCortadas };
}

function grupo(linhas: Set<number>): Pick<AbaLida, "contaPeloGrupo" | "peloGrupoLinhas"> {
  return { contaPeloGrupo: linhas.size, peloGrupoLinhas: [...linhas] };
}

/** Escolhe as abas e reduz cada uma; usada logo depois da leitura, para poupar memória. */
export function reduzirArquivo(arq: ArquivoLido, o: OpcoesConsolidacao): ArquivoLido {
  if (arq.erro) return arq;
  const preferidas = new Set(o.abasPreferidas.map((a) => semAcento(a)).filter((a) => a));
  const escolhidas = arq.abas.filter((a) => preferidas.has(semAcento(a.nome)));
  const naoUsadas = [...(arq.abasNaoUsadas ?? [])];
  let abas = arq.abas;
  if (escolhidas.length > 0) {
    naoUsadas.push(...arq.abas.filter((a) => !preferidas.has(semAcento(a.nome))).map((a) => a.nome));
    abas = escolhidas;
  }
  return { ...arq, abas: abas.map((a) => reduzirAba(a, o)), abasNaoUsadas: naoUsadas };
}

/** Valores ao lado dos rótulos pedidos, nas linhas acima do cabeçalho. */
function camposAcima(linhas: unknown[][], cabecalho: number, rotulos: string[]): Map<string, { titulo: string; valor: string }> {
  const saida = new Map<string, { titulo: string; valor: string }>();
  for (const rotulo of rotulos) {
    const alvo = chaveTitulo(rotulo);
    for (let i = 0; i < cabecalho; i++) {
      const l = linhas[i] ?? [];
      const j = l.findIndex((c) => chaveTitulo(textoDe(c)) === alvo);
      if (j < 0) continue;
      const valor = l.slice(j + 1).map(textoDe).find((t) => t.length > 0);
      if (valor) saida.set(`(campo) ${alvo}`, { titulo: rotulo, valor });
      break;
    }
  }
  return saida;
}

// --- Consolidação ----------------------------------------------------------------------------

interface AbaPreparada {
  posto: string;
  arquivo: string;
  aba: AbaLida;
  cabecalho: number;
  colunas: Array<{ indice: number; chave: string; titulo: string }>;
  chaves: Set<string>;
  campos: Map<string, { titulo: string; valor: string }>;
}

function chaveLinha(valores: Map<string, string | number>, ignorar: string | null): string {
  return [...valores.entries()]
    .filter(([k]) => k !== ignorar)
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${semAcento(v)}`)
    .join("\u0001");
}

export function consolidar(
  entrada: ArquivoLido[],
  opcoes: OpcoesConsolidacao = OPCOES_CONSOLIDACAO_PADRAO,
): ResultadoConsolidacao {
  const arquivos = entrada.map((a) => reduzirArquivo(a, opcoes));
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
      abasNaoUsadas: arq.abasNaoUsadas ?? [],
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
      const baixadas = aba.baixadas ?? 0;
      const outrasContas = aba.outrasContas ?? 0;
      const linhasDepois = cabecalho === null ? 0 : aba.linhas.length - cabecalho - 1 + baixadas + outrasContas;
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
        baixadas,
        outrasContas,
        contaPeloGrupo: aba.contaPeloGrupo ?? 0,
        colunasCortadas: aba.colunasCortadas ?? 0,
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
        campos: camposAcima(aba.linhas, cabecalho, opcoes.camposAcima),
      });
      abasConferidas.push(conferida);
    }
  }

  // Cópias com outro nome ("- Copiar", subpasta) e mesmo conteúdo: no mesmo posto, arquivos com
  // exatamente as mesmas linhas contam uma vez só. Fica o que não parece cópia e tem o caminho mais curto.
  {
    const porArquivo = new Map<string, number[]>();
    for (const p of preparadas) {
      const hashes = porArquivo.get(p.arquivo) ?? [];
      for (let i = p.cabecalho + 1; i < p.aba.linhas.length; i++) {
        const bruta = p.aba.linhas[i] ?? [];
        const partes = p.colunas.map((c) => `${c.chave}=${semAcento(textoDe(bruta[c.indice]))}`).filter((t) => !t.endsWith("="));
        if (partes.length) hashes.push(hash53(`${semAcento(p.aba.nome)}\u0001${partes.sort().join("\u0001")}`));
      }
      porArquivo.set(p.arquivo, hashes);
    }
    const descartados = new Map<string, { fica: string; motivo: string }>();
    // 1) Versão antiga guardada noutra pasta do mesmo posto (ex.: "Imóveis/IMÓVEL 3/Patrim_x_chancelaria.xlsx"):
    // planilhas de inventário com o mesmo nome contam uma vez; fica a modificada por último. Sem a data
    // de todas (pasta enviada sem o manifesto), não dá para saber qual é a nova: ficam todas.
    const abaInventario = semAcento(opcoes.abasPreferidas[0] ?? "");
    const modificadoDe = new Map(arquivos.map((a) => [a.caminho, a.modificado ?? ""]));
    const temInventario = new Set(preparadas.filter((p) => semAcento(p.aba.nome) === abaInventario).map((p) => p.arquivo));
    const porNome = new Map<string, string[]>();
    for (const arquivo of porArquivo.keys()) {
      if (!temInventario.has(arquivo)) continue;
      const nome = semAcento(
        (arquivo.split("/").pop() ?? "")
          .replace(/\.[^.]+$/, "")
          .replace(/\(\s*\d+\s*\)/g, " ")
          .replace(/[-_\s]*\b(copiar|c[oó]pia|copy)\b/gi, " "),
      )
        .replace(/[\s_\-]+/g, " ")
        .trim();
      const chave = `${postos.get(arquivo) ?? ""}\u0000${nome}`;
      porNome.set(chave, [...(porNome.get(chave) ?? []), arquivo]);
    }
    for (const lista of porNome.values()) {
      if (lista.length < 2 || lista.some((a) => !modificadoDe.get(a))) continue;
      const [fica, ...saem] = [...lista].sort(
        (x, y) =>
          modificadoDe.get(y)!.localeCompare(modificadoDe.get(x)!) ||
          pareceCopia(x) - pareceCopia(y) ||
          x.split("/").length - y.split("/").length ||
          (x < y ? -1 : x > y ? 1 : 0),
      );
      for (const s of saem) {
        descartados.set(s, {
          fica: fica!,
          motivo: `Versão de ${modificadoDe.get(s)!.slice(0, 10)}; a mais recente é ${fica} (${modificadoDe.get(fica!)!.slice(0, 10)}): não incluída.`,
        });
      }
    }
    // 2) Cópias com outro nome e o mesmo conteúdo ("- Copiar", subpasta): contam uma vez.
    const grupos = new Map<string, string[]>();
    for (const [arquivo, hashes] of porArquivo) {
      if (hashes.length === 0 || descartados.has(arquivo)) continue;
      const assinatura = `${postos.get(arquivo) ?? ""}\u0000${hashes.length}\u0000${hash53(hashes.sort((a, b) => a - b).join(","))}`;
      grupos.set(assinatura, [...(grupos.get(assinatura) ?? []), arquivo]);
    }
    for (const lista of grupos.values()) {
      if (lista.length < 2) continue;
      const [fica, ...saem] = [...lista].sort(
        (x, y) => pareceCopia(x) - pareceCopia(y) || x.length - y.length || (x < y ? -1 : x > y ? 1 : 0),
      );
      for (const s of saem) descartados.set(s, { fica: fica!, motivo: `Mesmas linhas de ${fica}: não incluído.` });
    }
    if (descartados.size > 0) {
      for (let i = preparadas.length - 1; i >= 0; i--) if (descartados.has(preparadas[i]!.arquivo)) preparadas.splice(i, 1);
      for (let i = abasConferidas.length - 1; i >= 0; i--) if (descartados.has(abasConferidas[i]!.arquivo)) abasConferidas.splice(i, 1);
      for (const a of arquivosConferidos) {
        const d = descartados.get(a.caminho);
        if (d) {
          a.situacao = "repetido";
          a.detalhe = d.motivo;
        }
      }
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
    // Campos de acima do cabeçalho (ex.: Unidade Gestora) vêm primeiro.
    for (const m of g.membros) {
      for (const [chave, campo] of m.campos) {
        let col = colunas.get(chave);
        if (!col) {
          col = { chave, titulo: campo.titulo, variantes: new Map(), abas: 0 };
          colunas.set(chave, col);
        }
        col.abas++;
        col.variantes.set(campo.titulo, (col.variantes.get(campo.titulo) ?? 0) + 1);
      }
    }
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
    const doModelo = listaColunas.filter((c) => c.abas > metade && !c.chave.startsWith("(campo)")).map((c) => c.chave);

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
        for (const [chave, campo] of m.campos) valores.set(chave, campo.valor);
        const patrimonio = chavePatrimonio ? valores.get(chavePatrimonio) : undefined;
        tabela.linhas.push({
          posto: m.posto,
          arquivo: m.arquivo,
          aba: m.aba.nome,
          linha: m.aba.origem?.[i] ?? i + 1,
          valores,
          busca: patrimonio === undefined ? "" : chaveBusca(String(patrimonio)),
        });
        conferida.incluidas++;
      }
    }

    if (chavePatrimonio) {
      const porNumero = new Map<string, LinhaConsolidada[]>();
      // "Número" sozinho é a numeração de cada planilha: repetição só conta dentro do mesmo arquivo.
      const local = chavePatrimonio === CHAVE_NUMERO_LOCAL;
      for (const l of tabela.linhas) {
        if (!l.busca) continue;
        const chave = local ? `${l.arquivo}\u0000${l.busca}` : l.busca;
        const lista = porNumero.get(chave);
        if (lista) lista.push(l);
        else porNumero.set(chave, [l]);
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
  const somaPartes = lidas.reduce((s, a) => s + a.incluidas + a.vazias + a.cabecalhoRepetido + a.totais + a.baixadas + a.outrasContas,
    0,
  );
  const somaTabelas = tabelas.reduce((s, t) => s + t.linhas.length, 0);
  const somaIncluidas = lidas.reduce((s, a) => s + a.incluidas, 0);
  const verificacoes = [
    {
      descricao: "Linhas lidas = incluídas + vazias + cabeçalho repetido + totais + baixadas + outras contas",
      esperado: somaLidas,
      obtido: somaPartes,
    },
    { descricao: "Linhas nas tabelas = linhas incluídas por aba", esperado: somaIncluidas, obtido: somaTabelas },
    {
      descricao: "Arquivos = lidos + repetidos + com erro",
      esperado: arquivos.length,
      obtido: arquivosConferidos.length,
    },
  ].map((v) => ({ ...v, ok: v.esperado === v.obtido }));

  return {
    versao: VERSAO_CONSOLIDACAO,
    opcoes,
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
/** Linhas de dados por aba do Excel (o limite é 1.048.576 com o cabeçalho). */
const LINHAS_POR_ABA = 1_000_000;

export interface ResumoConsolidacao {
  arquivos: number;
  lidos: number;
  repetidos: number;
  erros: number;
  postos: number;
  baixadas: number;
  outrasContas: number;
  /** Linhas incluídas pelo Grupo antigo porque a Conta SIAFI veio com #N/A ou vazia. */
  contaPeloGrupo: number;
  abasNaoUsadas: number;
  tabelas: Array<{ nome: string; linhas: number; colunas: number; abas: number }>;
  conflitantes: number;
  falhas: string[];
}

/** Números para a tela, sem as linhas (que ficam no Worker). */
export function resumirConsolidacao(r: ResultadoConsolidacao): ResumoConsolidacao {
  const cont = (s: ArquivoConferido["situacao"]) => r.arquivos.filter((a) => a.situacao === s).length;
  return {
    arquivos: r.arquivos.length,
    lidos: cont("lido"),
    repetidos: cont("repetido"),
    erros: cont("erro"),
    postos: new Set(r.arquivos.map((a) => a.posto)).size,
    baixadas: r.abas.reduce((s, a) => s + a.baixadas, 0),
    outrasContas: r.abas.reduce((s, a) => s + a.outrasContas, 0),
    contaPeloGrupo: r.abas.reduce((s, a) => s + (a.contaPeloGrupo ?? 0), 0),
    abasNaoUsadas: r.arquivos.reduce((s, a) => s + a.abasNaoUsadas.length, 0),
    tabelas: r.tabelas.map((t) => ({ nome: t.nome, linhas: t.linhas.length, colunas: t.colunas.length, abas: t.abas })),
    conflitantes: r.repeticoes.filter((x) => x.tipo === "conflitante").length,
    falhas: r.verificacoes.filter((v) => !v.ok).map((v) => v.descricao),
  };
}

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
    [
      "Abas não usadas (outras abas dos arquivos)",
      n(r.arquivos.reduce((s, a) => s + a.abasNaoUsadas.length, 0)),
      r.opcoes.abasPreferidas.length > 0 ? `Usadas só: ${r.opcoes.abasPreferidas.join(", ")}, quando existem.` : "",
    ],
    [
      "Bens baixados (não incluídos)",
      n(r.abas.reduce((s, a) => s + a.baixadas, 0)),
      r.opcoes.soAtivos ? "Linhas com data de baixa ou situação Baixado." : "Opção desligada: baixados incluídos.",
    ],
    [
      "Bens de outras contas (não incluídos)",
      n(r.abas.reduce((s, a) => s + a.outrasContas, 0)),
      r.opcoes.contas.length > 0 ? `Mantida só a conta ${r.opcoes.contas.join(", ")}.` : "Opção desligada: todas as contas.",
    ],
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
    const partes = Math.max(1, Math.ceil(t.linhas.length / LINHAS_POR_ABA));
    for (let p = 0; p < partes; p++) {
    abas.push({
      nome: partes === 1 ? t.nome : `${t.nome} (${p + 1})`,
      cabecalho: ["Posto", "Arquivo", "Aba", "Linha", ...t.colunas.map((c) => c.titulo)],
      linhas: t.linhas.slice(p * LINHAS_POR_ABA, (p + 1) * LINHAS_POR_ABA).map((l) => [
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
  }

  abas.push({
    nome: "Arquivos",
    cabecalho: ["Posto", "Arquivo", "Situação", "Detalhe", "Abas", "Tamanho (bytes)", "Modificado", "SHA-256"],
    linhas: r.arquivos.map((a) => [
      a.posto,
      a.caminho,
      { lido: "Lido", repetido: "Idêntico a outro", erro: "Erro" }[a.situacao],
      [a.detalhe, a.abasNaoUsadas.length > 0 ? `Abas não usadas: ${a.abasNaoUsadas.join(", ")}.` : ""]
        .filter((t) => t)
        .join(" "),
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
      "Baixadas",
      "Outras contas",
      "Colunas de cálculo descartadas",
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
      n(a.baixadas),
      n(a.outrasContas),
      n(a.colunasCortadas),
      a.motivo
        ? "Não incluída"
        : a.lidas === a.incluidas + a.vazias + a.cabecalhoRepetido + a.totais + a.baixadas + a.outrasContas
          ? "OK"
          : "FALHA",
      a.ausentes.join("; "),
      a.motivo ?? "",
    ]),
    coresFundo: r.abas.map((a) => (a.motivo ? Array(16).fill(COR_AVISO) : a.ausentes.length > 0 ? [...Array(14).fill(undefined), COR_AVISO] : [])),
    larguras: [28, 50, 18, 18, 10, 10, 10, 8, 10, 10, 10, 10, 12, 12, 50, 40],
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
    ["Abas usadas", r.opcoes.abasPreferidas.length > 0 ? `Quando o arquivo tem uma destas abas, só elas entram: ${r.opcoes.abasPreferidas.join(", ")}. As demais (relatórios, configurações) ficam listadas na aba Arquivos. Arquivo sem nenhuma delas tem todas as abas lidas.` : "Todas as abas de cada arquivo."],
    ["Colunas de cálculo", r.opcoes.cortarEmTitulo ? `A coluna \"${r.opcoes.cortarEmTitulo}\" e todas à direita dela (cálculos de depreciação do modelo) são descartadas; a aba Abas mostra quantas.` : "Nenhuma coluna é descartada."],
    ["Campos acima do cabeçalho", r.opcoes.camposAcima.length > 0 ? `O valor ao lado de ${r.opcoes.camposAcima.map((c) => `\"${c}\"`).join(", ")} vira uma coluna, repetida em cada linha da aba.` : "Nenhum."],
    ["Bens baixados", r.opcoes.soAtivos ? "Linhas com Data de baixa preenchida ou Situação \"Baixado\" ficam de fora e são contadas na aba Abas (coluna Baixadas)." : "Incluídos, como as demais linhas."],
    ["Conta SIAFI", r.opcoes.contas.length > 0 ? `Só bens da conta ${r.opcoes.contas.join(", ")} (Conta SIAFI, comparada só pelos dígitos). Abas sem a coluna Conta, como as de imóveis, ficam sem linhas. Os demais são contados na aba Abas (coluna Outras contas).` : "Todas as contas."],
    ["Linhas excluídas", "Só linhas vazias, linhas que repetem o cabeçalho, linhas de total ou subtotal (\"Total\" numa das duas primeiras colunas) e, por opção, bens baixados e de outras contas. A aba Abas confere, para cada aba: lidas = incluídas + vazias + cabeçalho repetido + totais + baixadas + outras contas."],
    ["Arquivos repetidos", "Arquivos com o mesmo conteúdo (SHA-256) entram uma vez, preferindo o que não parece cópia; os demais ficam registrados na aba Arquivos."],
    ["Patrimônio repetido", "Mesmo número em mais de uma linha: idêntica (mesmos dados) ou conflitante. Nada é apagado; a aba Repetições lista todas as origens. Quando a coluna é só \"Número\" (numeração própria de cada planilha), a repetição é procurada dentro do mesmo arquivo."],
    ["Limite do Excel", "Tabela com mais de 1.000.000 de linhas é dividida em abas numeradas, na mesma ordem."],
    ["Privacidade", "A consolidação roda no navegador de quem usa; os arquivos não são enviados a nenhum servidor."],
  ];
  abas.push({ nome: "Metodologia", cabecalho: ["Item", "Descrição"], linhas: metodo, larguras: [22, 120] });
  return abas;
}
