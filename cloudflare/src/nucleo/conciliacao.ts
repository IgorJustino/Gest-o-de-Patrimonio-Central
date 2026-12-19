/**
 * Conciliação de duas planilhas pelo número de patrimônio (regras versionadas).
 *
 * A mesma especificação está implementada em `src/central_planilhas/comparar.py`; as duas
 * implementações são verificadas pelo contrato `contrato/conciliacao.json`, inclusive pela
 * impressão (SHA-256) do resultado. Mudou uma regra: atualize as duas, o contrato e
 * `VERSAO_REGRAS`.
 *
 * Camadas, da mais forte para a mais fraca, nunca promovidas automaticamente:
 *  1. correspondência determinística: valores iguais, ou iguais após a normalização;
 *  2. equivalência aprovada: par de valores numa regra de equivalência validada;
 *  3. sugestão heurística: diferença só de espaços, mesmas partes em outra ordem, um valor
 *     contido no outro ou sigla;
 *  4. divergência: o resto. Só vira "confirmada" quando alguém registra a decisão.
 * Os valores originais são preservados; a normalização só é usada para comparar.
 */
import type { CampoComparavel } from "../tipos.js";
import { semAcento } from "./normalizacao.js";

export const VERSAO_REGRAS = "2.0.0";
export const SEMENTE_PADRAO = "conciliacao-v2";
export const AMOSTRA_POR_ESTRATO_PADRAO = 30;

export interface ItemConciliacao {
  patrimonio: string;
  /** Chave de cruzamento (chaveBusca do patrimônio). */
  busca: string;
  campos: Partial<Record<CampoComparavel, string>>;
  /** Linha real na planilha de origem (1 = primeira). */
  linha: number;
}

export interface LadoConciliacao {
  nome: string;
  /** Todas as linhas com número, inclusive as repetidas, na ordem da planilha. */
  itens: ItemConciliacao[];
  /** Linhas preenchidas sem número de patrimônio. */
  semNumero: number;
  /** Linhas com número reservado (VAGO). */
  vagos: number;
  /** false quando a origem não registrou as linhas sem número e VAGO (cobertura desconhecida). */
  ignoradasConhecidas?: boolean;
}

export interface RegraEquivalencia {
  id: string;
  campo: CampoComparavel;
  /** Os dois valores considerados equivalentes (em qualquer ordem). */
  valores: [string, string];
  aprovadaPor?: string;
  aprovadaEm?: string;
}

export interface ConjuntoEquivalencias {
  versao: string;
  regras: RegraEquivalencia[];
}

export interface OpcoesConciliacao {
  campos: readonly CampoComparavel[];
  equivalencias?: ConjuntoEquivalencias;
  amostraPorEstrato?: number;
  semente?: string;
}

export type ClasseCelula =
  | "igual_exato"
  | "igual_normalizado"
  | "equivalente"
  | "sugestao"
  | "diverge"
  | "falta_a"
  | "falta_b"
  | "vazio";

export const CLASSES: readonly ClasseCelula[] = [
  "igual_exato",
  "igual_normalizado",
  "equivalente",
  "sugestao",
  "diverge",
  "falta_a",
  "falta_b",
  "vazio",
];

export type StatusConciliacao =
  | "divergente"
  | "sugestao"
  | "ambiguo"
  | "incompleto"
  | "equivalente"
  | "igual"
  | "so_a"
  | "so_b";

/** Ordem das linhas no resultado. */
export const STATUS: readonly StatusConciliacao[] = [
  "divergente",
  "sugestao",
  "ambiguo",
  "incompleto",
  "equivalente",
  "igual",
  "so_a",
  "so_b",
];

export type TipoRepeticao = "identica" | "conflitante";

export interface CelulaConciliacao {
  a: string;
  b: string;
  classe: ClasseCelula;
  /** Regra de equivalência aplicada (classe "equivalente"). */
  regra?: string;
  /** Motivo da sugestão (classe "sugestao"). */
  motivo?: string;
}

export interface Repeticao {
  lado: "a" | "b";
  busca: string;
  patrimonio: string;
  tipo: TipoRepeticao;
  ocorrencias: ItemConciliacao[];
}

export interface LinhaConciliacao {
  busca: string;
  patrimonio: string;
  status: StatusConciliacao;
  /** Número fora do padrão só com dígitos (possível código interno). */
  atipico: boolean;
  itemA: ItemConciliacao | null;
  itemB: ItemConciliacao | null;
  celulas: Partial<Record<CampoComparavel, CelulaConciliacao>>;
  repeticaoA: TipoRepeticao | null;
  repeticaoB: TipoRepeticao | null;
}

export type Estrato = "divergente" | "sugestao" | "incompleto" | "equivalente" | "igual" | "so_a" | "so_b";
export const ESTRATOS: readonly Estrato[] = [
  "divergente",
  "sugestao",
  "incompleto",
  "equivalente",
  "igual",
  "so_a",
  "so_b",
];

export interface ItemAmostra {
  estrato: Estrato;
  /** Tamanho do estrato (para ponderar estimativas). */
  populacao: number;
  linha: LinhaConciliacao;
}

export interface Metrica {
  id: string;
  nome: string;
  definicao: string;
  numerador: number | null;
  denominador: number;
}

export interface Verificacao {
  descricao: string;
  esperado: number;
  obtido: number;
  ok: boolean;
}

export interface ResultadoConciliacao {
  versaoRegras: string;
  versaoEquivalencias: string;
  regrasEquivalencia: number;
  semente: string;
  amostraPorEstrato: number;
  campos: CampoComparavel[];
  nomeA: string;
  nomeB: string;
  linhas: LinhaConciliacao[];
  contagem: Record<StatusConciliacao, number>;
  porCampo: Partial<Record<CampoComparavel, Record<ClasseCelula, number>>>;
  repeticoes: Repeticao[];
  amostra: ItemAmostra[];
  metricas: Metrica[];
  verificacoes: Verificacao[];
  /** Texto canônico do resultado; a impressão é o SHA-256 dele. */
  canonico: string;
  totais: {
    itensA: number;
    itensB: number;
    unicosA: number;
    unicosB: number;
    emAmbas: number;
  };
}

// --- Auxiliares ---------------------------------------------------------------------------

function chaveNumerica(s: string): number {
  if (s.length === 0 || s.length > 15) return -1;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 48 || c > 57) return -1;
  }
  return Number(s);
}

export function ehDigitos(s: string): boolean {
  return /^[0-9]+$/.test(s);
}

/** Ordem numérica para números só com dígitos, depois os demais em ordem de texto. */
/** Compara textos por ponto de código (como o Python), não por unidade UTF-16. */
function compararTexto(a: string, b: string): number {
  if (a === b) return 0;
  const x = Array.from(a);
  const y = Array.from(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

export function compararBusca(a: string, b: string): number {
  const na = chaveNumerica(a);
  const nb = chaveNumerica(b);
  if (na >= 0 && nb >= 0) return na - nb;
  const digA = ehDigitos(a);
  const digB = ehDigitos(b);
  if (digA && digB) {
    if (a.length !== b.length) return a.length - b.length;
    return compararTexto(a, b);
  }
  if (digA !== digB) return digA ? -1 : 1;
  return compararTexto(a, b);
}

/** FNV-1a de 32 bits sobre os bytes UTF-8: sorteio reprodutível e igual ao do Python. */
export function fnv1a(texto: string): number {
  const bytes = new TextEncoder().encode(texto);
  let h = 0x811c9dc5;
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

interface Grupo {
  primeiro: ItemConciliacao;
  ocorrencias: ItemConciliacao[];
}

function agrupar(itens: ItemConciliacao[]): Map<string, Grupo> {
  const mapa = new Map<string, Grupo>();
  for (const item of itens) {
    const grupo = mapa.get(item.busca);
    if (grupo) grupo.ocorrencias.push(item);
    else mapa.set(item.busca, { primeiro: item, ocorrencias: [item] });
  }
  return mapa;
}

function tipoRepeticao(grupo: Grupo, campos: readonly CampoComparavel[]): TipoRepeticao | null {
  if (grupo.ocorrencias.length < 2) return null;
  const assinatura = (item: ItemConciliacao) =>
    campos.map((c) => semAcento(item.campos[c] ?? "")).join("\u0000");
  const base = assinatura(grupo.primeiro);
  return grupo.ocorrencias.every((o) => assinatura(o) === base) ? "identica" : "conflitante";
}

function tokens(norm: string): Set<string> {
  return new Set(norm.split(" ").filter(Boolean));
}

function mesmoConjunto(x: Set<string>, y: Set<string>): boolean {
  if (x.size === 0 || x.size !== y.size) return false;
  for (const t of x) if (!y.has(t)) return false;
  return true;
}

const LIGACOES = new Set(["de", "da", "do", "das", "dos", "e"]);

/** "sg" é sigla de "secretaria geral": uma palavra só de letras igual às iniciais do outro. */
function ehSigla(sigla: string, extenso: string): boolean {
  // Ao menos 2 letras: uma letra isolada ("A") não é sigla de nada.
  if (!/^[a-z]{2,6}$/.test(sigla)) return false;
  const palavras = extenso.split(" ").filter((p) => p && !LIGACOES.has(p));
  return palavras.length === sigla.length && palavras.map((p) => p[0]).join("") === sigla;
}

function contido(menor: Set<string>, maior: Set<string>): boolean {
  if (menor.size === 0 || menor.size >= maior.size) return false;
  for (const t of menor) if (!maior.has(t)) return false;
  return true;
}

export function classificarCelula(
  campo: CampoComparavel,
  a: string,
  b: string,
  regras: ReadonlyMap<string, string>,
): CelulaConciliacao {
  const normA = semAcento(a);
  const normB = semAcento(b);
  if (!normA && !normB) return { a, b, classe: "vazio" };
  if (!normA) return { a, b, classe: "falta_a" };
  if (!normB) return { a, b, classe: "falta_b" };
  if (a === b) return { a, b, classe: "igual_exato" };
  if (normA === normB) return { a, b, classe: "igual_normalizado" };
  const regra = regras.get(chaveRegra(campo, normA, normB));
  if (regra !== undefined) return { a, b, classe: "equivalente", regra };
  if (normA.replace(/ /g, "") === normB.replace(/ /g, "")) {
    return { a, b, classe: "sugestao", motivo: "Difere só por espaços" };
  }
  const tA = tokens(normA);
  const tB = tokens(normB);
  if (mesmoConjunto(tA, tB)) return { a, b, classe: "sugestao", motivo: "Mesmas partes em outra ordem" };
  if (contido(tA, tB)) return { a, b, classe: "sugestao", motivo: "Valor de A contido no de B" };
  if (contido(tB, tA)) return { a, b, classe: "sugestao", motivo: "Valor de B contido no de A" };
  if (ehSigla(normA, normB) || ehSigla(normB, normA)) {
    return { a, b, classe: "sugestao", motivo: "Possível sigla" };
  }
  return { a, b, classe: "diverge" };
}

function chaveRegra(campo: string, x: string, y: string): string {
  return compararTexto(x, y) <= 0 ? `${campo}\u0000${x}\u0000${y}` : `${campo}\u0000${y}\u0000${x}`;
}

export function indexarRegras(conjunto: ConjuntoEquivalencias | undefined): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const regra of conjunto?.regras ?? []) {
    // Só vale regra com aprovação registrada (quem e quando).
    if (!regra.aprovadaPor?.trim() || !regra.aprovadaEm?.trim()) continue;
    const x = semAcento(regra.valores[0]);
    const y = semAcento(regra.valores[1]);
    if (x && y && x !== y) mapa.set(chaveRegra(regra.campo, x, y), regra.id);
  }
  return mapa;
}

function statusDoPar(celulas: CelulaConciliacao[]): StatusConciliacao {
  const tem = (c: ClasseCelula) => celulas.some((x) => x.classe === c);
  if (tem("diverge")) return "divergente";
  if (tem("sugestao")) return "sugestao";
  if (tem("falta_a") || tem("falta_b") || tem("vazio")) return "incompleto";
  if (tem("equivalente")) return "equivalente";
  return "igual";
}

function estratoDe(status: StatusConciliacao): Estrato | null {
  switch (status) {
    case "ambiguo":
      return null;
    default:
      return status;
  }
}

function contagemVazia(): Record<ClasseCelula, number> {
  return Object.fromEntries(CLASSES.map((c) => [c, 0])) as Record<ClasseCelula, number>;
}

// --- Conciliação --------------------------------------------------------------------------

export function conciliar(
  ladoA: LadoConciliacao,
  ladoB: LadoConciliacao,
  opcoes: OpcoesConciliacao,
): ResultadoConciliacao {
  const campos = [...opcoes.campos];
  const regras = indexarRegras(opcoes.equivalencias);
  const semente = opcoes.semente ?? SEMENTE_PADRAO;
  const porEstrato = opcoes.amostraPorEstrato ?? AMOSTRA_POR_ESTRATO_PADRAO;
  const gruposA = agrupar(ladoA.itens);
  const gruposB = agrupar(ladoB.itens);

  const repeticoes: Repeticao[] = [];
  const tiposA = new Map<string, TipoRepeticao>();
  const tiposB = new Map<string, TipoRepeticao>();
  for (const [lado, grupos, tipos] of [
    ["a", gruposA, tiposA],
    ["b", gruposB, tiposB],
  ] as const) {
    for (const [busca, grupo] of grupos) {
      const tipo = tipoRepeticao(grupo, campos);
      if (tipo === null) continue;
      tipos.set(busca, tipo);
      repeticoes.push({
        lado,
        busca,
        patrimonio: grupo.primeiro.patrimonio,
        tipo,
        ocorrencias: grupo.ocorrencias,
      });
    }
  }
  repeticoes.sort((x, y) => (x.lado === y.lado ? compararBusca(x.busca, y.busca) : x.lado < y.lado ? -1 : 1));

  const porCampo: Partial<Record<CampoComparavel, Record<ClasseCelula, number>>> = {};
  for (const c of campos) porCampo[c] = contagemVazia();

  const linhas: LinhaConciliacao[] = [];
  const chaves = new Set<string>([...gruposA.keys(), ...gruposB.keys()]);
  let emAmbas = 0;
  for (const busca of chaves) {
    const ga = gruposA.get(busca);
    const gb = gruposB.get(busca);
    const itemA = ga?.primeiro ?? null;
    const itemB = gb?.primeiro ?? null;
    const repeticaoA = tiposA.get(busca) ?? null;
    const repeticaoB = tiposB.get(busca) ?? null;
    const celulas: Partial<Record<CampoComparavel, CelulaConciliacao>> = {};
    let status: StatusConciliacao;
    if (itemA && itemB) {
      emAmbas++;
      if (repeticaoA === "conflitante" || repeticaoB === "conflitante") {
        // Número repetido com dados conflitantes: não conclusivo, não comparado.
        status = "ambiguo";
      } else {
        const lista: CelulaConciliacao[] = [];
        for (const c of campos) {
          const cel = classificarCelula(c, itemA.campos[c] ?? "", itemB.campos[c] ?? "", regras);
          celulas[c] = cel;
          porCampo[c]![cel.classe]++;
          lista.push(cel);
        }
        status = statusDoPar(lista);
      }
    } else {
      status = itemA ? "so_a" : "so_b";
    }
    const patrimonio = (itemA ?? itemB)!.patrimonio;
    linhas.push({
      busca,
      patrimonio,
      status,
      atipico: !ehDigitos(busca),
      itemA,
      itemB,
      celulas,
      repeticaoA,
      repeticaoB,
    });
  }
  const ordemStatus = new Map(STATUS.map((s, i) => [s, i]));
  linhas.sort(
    (x, y) => ordemStatus.get(x.status)! - ordemStatus.get(y.status)! || compararBusca(x.busca, y.busca),
  );

  const contagem = Object.fromEntries(STATUS.map((s) => [s, 0])) as Record<StatusConciliacao, number>;
  for (const l of linhas) contagem[l.status]++;

  // Amostra estratificada e reprodutível: menores hashes de "semente|busca" em cada estrato.
  const amostra: ItemAmostra[] = [];
  for (const estrato of ESTRATOS) {
    const doEstrato = linhas.filter((l) => estratoDe(l.status) === estrato);
    const sorteados = doEstrato
      .map((l) => ({ l, h: fnv1a(`${semente}|${l.busca}`) }))
      .sort((x, y) => x.h - y.h || compararBusca(x.l.busca, y.l.busca))
      .slice(0, porEstrato)
      .map((x) => x.l)
      .sort((x, y) => compararBusca(x.busca, y.busca));
    for (const l of sorteados) amostra.push({ estrato, populacao: doEstrato.length, linha: l });
  }

  const unicosA = gruposA.size;
  const unicosB = gruposB.size;
  const itensA = ladoA.itens.length;
  const itensB = ladoB.itens.length;
  const soma = (classes: ClasseCelula[]) =>
    campos.reduce((t, c) => t + classes.reduce((s, k) => s + porCampo[c]![k], 0), 0);
  const preenchidos = (grupos: Map<string, Grupo>) => {
    let n = 0;
    // Campo preenchido em alguma ocorrência: não depende da ordem das linhas repetidas.
    for (const g of grupos.values()) {
      for (const c of campos) if (g.ocorrencias.some((o) => semAcento(o.campos[c] ?? ""))) n++;
    }
    return n;
  };
  const comDiferenca = soma(["equivalente", "sugestao", "diverge"]);
  const rastreaveis = linhas.filter(
    (l) => (!l.itemA || l.itemA.linha > 0) && (!l.itemB || l.itemB.linha > 0),
  ).length;
  const nA = ladoA.nome;
  const nB = ladoB.nome;

  const metricas: Metrica[] = [
    {
      id: "cobertura_a",
      nome: `Cobertura (${nA})`,
      definicao: "Linhas com número de patrimônio utilizável sobre as linhas preenchidas lidas (sem número e VAGO ficam fora).",
      numerador: ladoA.ignoradasConhecidas === false ? null : itensA,
      denominador: itensA + ladoA.semNumero + ladoA.vagos,
    },
    {
      id: "cobertura_b",
      nome: `Cobertura (${nB})`,
      definicao: "Linhas com número de patrimônio utilizável sobre as linhas preenchidas lidas (sem número e VAGO ficam fora).",
      numerador: ladoB.ignoradasConhecidas === false ? null : itensB,
      denominador: itensB + ladoB.semNumero + ladoB.vagos,
    },
    {
      id: "unicidade_a",
      nome: `Unicidade (${nA})`,
      definicao: "Números distintos sobre as linhas com número.",
      numerador: unicosA,
      denominador: itensA,
    },
    {
      id: "unicidade_b",
      nome: `Unicidade (${nB})`,
      definicao: "Números distintos sobre as linhas com número.",
      numerador: unicosB,
      denominador: itensB,
    },
    {
      id: "completude_a",
      nome: `Completude (${nA})`,
      definicao: "Campos comparados preenchidos sobre bens distintos × campos comparados.",
      numerador: preenchidos(gruposA),
      denominador: unicosA * campos.length,
    },
    {
      id: "completude_b",
      nome: `Completude (${nB})`,
      definicao: "Campos comparados preenchidos sobre bens distintos × campos comparados.",
      numerador: preenchidos(gruposB),
      denominador: unicosB * campos.length,
    },
    {
      id: "correspondencia_a",
      nome: `Correspondência (${nA})`,
      definicao: `Bens distintos de ${nA} encontrados em ${nB}.`,
      numerador: emAmbas,
      denominador: unicosA,
    },
    {
      id: "ambiguidade",
      nome: "Ambiguidade",
      definicao: "Bens nas duas planilhas com número repetido e dados conflitantes (não conclusivos) sobre os bens nas duas.",
      numerador: contagem.ambiguo,
      denominador: emAmbas,
    },
    {
      id: "diferenca_forma",
      nome: "Diferença só de forma",
      definicao: "Campos iguais após ignorar acentos, maiúsculas e pontuação, sobre os campos preenchidos nos dois lados.",
      numerador: soma(["igual_normalizado"]),
      denominador: soma(["igual_exato", "igual_normalizado", "equivalente", "sugestao", "diverge"]),
    },
    {
      id: "equivalencia",
      nome: "Equivalência semântica",
      definicao: "Diferenças reconhecidas como equivalentes por regras aprovadas, sobre as diferenças que restam após a normalização.",
      numerador: soma(["equivalente"]),
      denominador: comDiferenca,
    },
    {
      id: "sugestoes",
      nome: "Sugestões heurísticas",
      definicao: "Diferenças com indício de equivalência (espaços, ordem, valor contido no outro ou sigla), ainda não validadas, sobre as diferenças que restam após a normalização.",
      numerador: soma(["sugestao"]),
      denominador: comDiferenca,
    },
    {
      id: "divergencia_confirmada",
      nome: "Divergência confirmada",
      definicao: "Bens divergentes com decisão registrada na aba Divergências, sobre os bens divergentes. Calculada no Excel a partir da coluna Decisão.",
      numerador: null,
      denominador: contagem.divergente,
    },
    {
      id: "rastreabilidade",
      nome: "Rastreabilidade",
      definicao: "Linhas do resultado com a linha de origem de cada lado presente.",
      numerador: rastreaveis,
      denominador: linhas.length,
    },
  ];

  const verificacoes: Verificacao[] = [
    v(`Linhas com número de ${nA} = distintos + repetições`, itensA, unicosA + extras(gruposA)),
    v(`Linhas com número de ${nB} = distintos + repetições`, itensB, unicosB + extras(gruposB)),
    v(`Distintos de ${nA} = nas duas + só em ${nA}`, unicosA, emAmbas + contagem.so_a),
    v(`Distintos de ${nB} = nas duas + só em ${nB}`, unicosB, emAmbas + contagem.so_b),
    v(
      "Nas duas = soma das situações",
      emAmbas,
      contagem.divergente + contagem.sugestao + contagem.ambiguo + contagem.incompleto + contagem.equivalente + contagem.igual,
    ),
    v("Linhas do resultado = nas duas + só A + só B", linhas.length, emAmbas + contagem.so_a + contagem.so_b),
    ...campos.map((c) =>
      v(
        `Classes do campo ${c} = nas duas − ambíguos`,
        emAmbas - contagem.ambiguo,
        CLASSES.reduce((s, k) => s + porCampo[c]![k], 0),
      ),
    ),
  ];

  const canonico = [
    `regras=${VERSAO_REGRAS};equivalencias=${opcoes.equivalencias?.versao ?? "-"};campos=${campos.join(",")}`,
    `totais=${itensA},${ladoA.semNumero},${ladoA.vagos},${itensB},${ladoB.semNumero},${ladoB.vagos}`,
    ...repeticoes.map((x) => `rep\t${x.lado}\t${x.busca}\t${x.tipo}\t${x.ocorrencias.map((o) => o.linha).join(",")}`),
    ...[...linhas]
      .sort((x, y) => compararBusca(x.busca, y.busca))
      .map((l) => `${l.busca}\t${l.status}\t${campos.map((c) => l.celulas[c]?.classe ?? "-").join(",")}`),
  ].join("\n");

  return {
    versaoRegras: VERSAO_REGRAS,
    versaoEquivalencias: opcoes.equivalencias?.versao ?? "-",
    regrasEquivalencia: regras.size,
    semente,
    amostraPorEstrato: porEstrato,
    campos,
    nomeA: nA,
    nomeB: nB,
    linhas,
    contagem,
    porCampo,
    repeticoes,
    amostra,
    metricas,
    verificacoes,
    canonico,
    totais: { itensA, itensB, unicosA, unicosB, emAmbas },
  };
}

function extras(grupos: Map<string, Grupo>): number {
  let n = 0;
  for (const g of grupos.values()) n += g.ocorrencias.length - 1;
  return n;
}

function v(descricao: string, esperado: number, obtido: number): Verificacao {
  return { descricao, esperado, obtido, ok: esperado === obtido };
}

/** SHA-256 (hex) do texto canônico: mesma entrada e mesmas regras ⇒ mesma impressão. */
export async function impressaoResultado(resultado: ResultadoConciliacao): Promise<string> {
  const dados = new TextEncoder().encode(resultado.canonico);
  const hash = await crypto.subtle.digest("SHA-256", dados);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
