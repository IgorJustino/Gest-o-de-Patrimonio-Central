import type {
  Alteracao, BemCadastro, BemCarga, Carga, Coleta, Estado, EventoBem, Fonte,
  NumeroVago, Ocorrencia, OcorrenciaCarga, TipoAlteracao,
} from "../tipos.js";

export type FetchFn = typeof fetch;

export class ErroApi extends Error {
  readonly status: number;

  constructor(mensagem: string, status: number) {
    super(mensagem);
    this.name = "ErroApi";
    this.status = status;
  }
}

export interface DadosCriarColeta {
  fonte: string;
  base: number | null;
  /** Coleta mais recente que esta nova versão substitui (apagada ao concluir). */
  substitui?: number | null;
  arquivoNome: string;
  impressao: string;
  linhas: number;
  incluidos: number;
  removidos: number;
  alterados: number;
  avisos: string;
}

export interface AlteracaoConsulta extends Alteracao {
  id: number;
  coleta: number;
  fonte: string;
  concluidaEm: string | null;
  criadaEm: string;
}

export interface RespostaAlteracoes {
  alteracoes: AlteracaoConsulta[];
  total: number;
  pagina: number;
  porPagina: number;
  totalPaginas: number;
}

export interface RespostaExportacaoAlteracoes {
  alteracoes: AlteracaoConsulta[];
  truncado: boolean;
}

export interface FiltroAlteracoes {
  fonte?: string;
  tipo?: TipoAlteracao | "";
  coleta?: number | null;
  busca?: string;
  pagina?: number;
}

export type DadosCriarCarga = Pick<
  Carga, "fontePrincipal" | "coletaPrincipal" | "complementares" | "bens" | "vagos" | "ocorrencias"
>;

export interface FiltroCadastro {
  q?: string;
  filtro?: string;
  pagina?: number;
}

export interface FiltroOcorrencias {
  carga?: number;
  tipo?: string;
  fonte?: string;
  pagina?: number;
}

interface PaginacaoCadastro {
  total: number;
  pagina: number;
  totalPaginas: number;
}

export interface RespostaCadastro extends PaginacaoCadastro {
  bens: BemCadastro[];
}

export interface ResumoCadastro {
  bens: number;
  acervo: number;
  presentes: number;
  ausentes: number;
  vagos: number;
  ocorrencias: number;
  ultimaCarga: Carga | null;
}

export interface RespostaBem {
  bem: BemCadastro | null;
  vago: boolean;
  eventos: EventoBem[];
  ocorrencias: Ocorrencia[];
}

export interface RespostaOcorrencias extends PaginacaoCadastro {
  ocorrencias: Ocorrencia[];
}

const METODOS_MUTAVEIS = new Set(["POST", "PUT", "DELETE"]);

async function lerErroResposta(resposta: Response): Promise<string> {
  try {
    const dados = (await resposta.json()) as { erro?: unknown };
    if (typeof dados?.erro === "string" && dados.erro.trim()) {
      return dados.erro;
    }
  } catch {
    // Resposta não é JSON válido; usa fallback pelo status HTTP.
  }
  return `Erro HTTP ${resposta.status}`;
}

export async function requisicao(
  caminho: string,
  opcoes: RequestInit = {},
  fetchFn: FetchFn = globalThis.fetch,
): Promise<Response> {
  const metodo = (opcoes.method ?? "GET").toUpperCase();
  const headers = new Headers(opcoes.headers);
  if (METODOS_MUTAVEIS.has(metodo)) {
    headers.set("X-Requested-With", "central");
  }

  const resposta = await fetchFn(caminho, {
    ...opcoes,
    method: metodo,
    credentials: "same-origin",
    headers,
  });

  if (!resposta.ok) {
    throw new ErroApi(await lerErroResposta(resposta), resposta.status);
  }
  return resposta;
}

export async function requisicaoJson<T>(
  caminho: string,
  opcoes: { method?: string; body?: unknown } = {},
  fetchFn: FetchFn = globalThis.fetch,
): Promise<T> {
  const headers = new Headers();
  let body: BodyInit | undefined;
  if (opcoes.body !== undefined) {
    headers.set("Content-Type", "application/json; charset=utf-8");
    body = JSON.stringify(opcoes.body);
  }
  const resposta = await requisicao(
    caminho,
    { method: opcoes.method ?? "GET", headers, body },
    fetchFn,
  );
  return (await resposta.json()) as T;
}

export function obterEstado(fetchFn: FetchFn = globalThis.fetch): Promise<Estado> {
  return requisicaoJson<Estado>("/api/estado", {}, fetchFn);
}

export function entrar(senha: string, fetchFn: FetchFn = globalThis.fetch): Promise<{ ok: boolean }> {
  return requisicaoJson<{ ok: boolean }>(
    "/api/login",
    { method: "POST", body: { senha } },
    fetchFn,
  );
}

export function sair(fetchFn: FetchFn = globalThis.fetch): Promise<{ ok: boolean }> {
  return requisicaoJson<{ ok: boolean }>("/api/logout", { method: "POST" }, fetchFn);
}

export function salvarFonte(fonte: Fonte, fetchFn: FetchFn = globalThis.fetch): Promise<Fonte> {
  return requisicaoJson<Fonte>(
    `/api/fontes/${encodeURIComponent(fonte.id)}`,
    { method: "PUT", body: fonte },
    fetchFn,
  );
}

export function excluirFonte(id: string, fetchFn: FetchFn = globalThis.fetch): Promise<{ ok: boolean }> {
  return requisicaoJson<{ ok: boolean }>(
    `/api/fontes/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    fetchFn,
  );
}

export async function baixarRetratoBytes(
  fonte: string,
  coletaId: number,
  versao: string,
  fetchFn: FetchFn = globalThis.fetch,
): Promise<Uint8Array> {
  // O servidor marca o retrato como imutável; a impressão do conteúdo no endereço garante que
  // um id de coleta reaproveitado (ex.: planilha excluída e recriada) não sirva cópia antiga.
  const resposta = await requisicao(
    `/api/retratos/${encodeURIComponent(fonte)}/${encodeURIComponent(String(coletaId))}?v=${encodeURIComponent(versao)}`,
    {},
    fetchFn,
  );
  const buffer = await resposta.arrayBuffer();
  return new Uint8Array(buffer);
}

export function criarColeta(
  dados: DadosCriarColeta,
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ id: number }> {
  return requisicaoJson<{ id: number }>(
    "/api/coletas",
    { method: "POST", body: dados },
    fetchFn,
  );
}

export async function enviarRetratoBytes(
  coletaId: number,
  bytesGzip: Uint8Array,
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ ok: boolean }> {
  const copia = new Uint8Array(bytesGzip);
  const resposta = await requisicao(
    `/api/coletas/${encodeURIComponent(String(coletaId))}/retrato`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/gzip" },
      body: copia,
    },
    fetchFn,
  );
  return (await resposta.json()) as { ok: boolean };
}

export function enviarAlteracoesLote(
  coletaId: number,
  alteracoes: Alteracao[],
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ inseridas: number }> {
  return requisicaoJson<{ inseridas: number }>(
    `/api/coletas/${encodeURIComponent(String(coletaId))}/alteracoes`,
    { method: "POST", body: { alteracoes } },
    fetchFn,
  );
}

export function concluirColeta(
  coletaId: number,
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ ok: boolean; concluidaEm: string }> {
  return requisicaoJson<{ ok: boolean; concluidaEm: string }>(
    `/api/coletas/${encodeURIComponent(String(coletaId))}/concluir`,
    { method: "POST" },
    fetchFn,
  );
}

export function descartarColeta(
  coletaId: number,
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ ok: boolean }> {
  return requisicaoJson<{ ok: boolean }>(
    `/api/coletas/${encodeURIComponent(String(coletaId))}/descartar`,
    { method: "POST" },
    fetchFn,
  );
}

export function apagarColeta(
  coletaId: number,
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ ok: boolean }> {
  return requisicaoJson<{ ok: boolean }>(
    `/api/coletas/${encodeURIComponent(String(coletaId))}`,
    { method: "DELETE" },
    fetchFn,
  );
}

export function listarColetas(
  fonte = "",
  limite = 200,
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ coletas: Coleta[] }> {
  const params = new URLSearchParams();
  if (fonte) params.set("fonte", fonte);
  if (limite > 0) params.set("limite", String(limite));
  const qs = params.toString();
  return requisicaoJson<{ coletas: Coleta[] }>(
    `/api/coletas${qs ? `?${qs}` : ""}`,
    {},
    fetchFn,
  );
}

function montarQueryAlteracoes(filtro: FiltroAlteracoes, incluirPagina: boolean): string {
  const params = new URLSearchParams();
  if (filtro.fonte) params.set("fonte", filtro.fonte);
  if (filtro.tipo) params.set("tipo", filtro.tipo);
  if (filtro.coleta) params.set("coleta", String(filtro.coleta));
  if (filtro.busca) params.set("busca", filtro.busca);
  if (incluirPagina && filtro.pagina && filtro.pagina > 1) {
    params.set("pagina", String(filtro.pagina));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function listarAlteracoes(
  filtro: FiltroAlteracoes = {},
  fetchFn: FetchFn = globalThis.fetch,
): Promise<RespostaAlteracoes> {
  return requisicaoJson<RespostaAlteracoes>(
    `/api/alteracoes${montarQueryAlteracoes(filtro, true)}`,
    {},
    fetchFn,
  );
}

export async function exportarAlteracoes(
  filtro: FiltroAlteracoes = {},
  fetchFn: FetchFn = globalThis.fetch,
): Promise<RespostaExportacaoAlteracoes> {
  const resposta = await requisicao(
    `/api/alteracoes/exportar${montarQueryAlteracoes(filtro, false)}`,
    {},
    fetchFn,
  );
  const dados = (await resposta.json()) as { alteracoes: AlteracaoConsulta[]; truncado?: boolean };
  const truncado = resposta.headers.get("X-Truncado") === "1" || Boolean(dados.truncado);
  return { alteracoes: dados.alteracoes, truncado };
}

export function listarCargas(fetchFn: FetchFn = globalThis.fetch): Promise<{ cargas: Carga[] }> {
  return requisicaoJson("/api/cargas", {}, fetchFn);
}

export function criarCarga(dados: DadosCriarCarga, fetchFn: FetchFn = globalThis.fetch): Promise<{ id: number }> {
  return requisicaoJson("/api/cargas", { method: "POST", body: dados }, fetchFn);
}

export function enviarItensCarga(
  id: number,
  lote: { bens: BemCarga[]; vagos: NumeroVago[] },
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ inseridos: number }> {
  return requisicaoJson(`/api/cargas/${id}/itens`, { method: "POST", body: lote }, fetchFn);
}

export function enviarOcorrenciasCarga(
  id: number,
  ocorrencias: OcorrenciaCarga[],
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ inseridas: number }> {
  return requisicaoJson(`/api/cargas/${id}/ocorrencias`, { method: "POST", body: { ocorrencias } }, fetchFn);
}

export function concluirCarga(id: number, fetchFn: FetchFn = globalThis.fetch): Promise<Carga> {
  return requisicaoJson(`/api/cargas/${id}/concluir`, { method: "POST" }, fetchFn);
}

export function descartarCarga(id: number, fetchFn: FetchFn = globalThis.fetch): Promise<{ ok: boolean }> {
  return requisicaoJson(`/api/cargas/${id}/descartar`, { method: "POST" }, fetchFn);
}

export function listarCadastro(
  filtro: FiltroCadastro = {},
  fetchFn: FetchFn = globalThis.fetch,
): Promise<RespostaCadastro> {
  const params = new URLSearchParams();
  if (filtro.q) params.set("q", filtro.q);
  if (filtro.filtro) params.set("filtro", filtro.filtro);
  if (filtro.pagina && filtro.pagina > 1) params.set("pagina", String(filtro.pagina));
  return requisicaoJson(`/api/cadastro${params.size ? `?${params}` : ""}`, {}, fetchFn);
}

export function obterResumoCadastro(fetchFn: FetchFn = globalThis.fetch): Promise<ResumoCadastro> {
  return requisicaoJson("/api/cadastro/resumo", {}, fetchFn);
}

export function obterBem(numero: string, fetchFn: FetchFn = globalThis.fetch): Promise<RespostaBem> {
  // Um espaço evita a normalização de segmentos "." e ".." pelo navegador. A busca o remove.
  const consulta = numero === "." || numero === ".." ? `${numero} ` : numero;
  return requisicaoJson(`/api/bens/${encodeURIComponent(consulta)}`, {}, fetchFn);
}

function montarQueryOcorrencias(filtro: FiltroOcorrencias, incluirPagina: boolean): string {
  const params = new URLSearchParams();
  if (filtro.carga) params.set("carga", String(filtro.carga));
  if (filtro.tipo) params.set("tipo", filtro.tipo);
  if (filtro.fonte) params.set("fonte", filtro.fonte);
  if (incluirPagina && filtro.pagina && filtro.pagina > 1) params.set("pagina", String(filtro.pagina));
  return params.size ? `?${params}` : "";
}

export function listarOcorrencias(
  filtro: FiltroOcorrencias = {},
  fetchFn: FetchFn = globalThis.fetch,
): Promise<RespostaOcorrencias> {
  return requisicaoJson(`/api/ocorrencias${montarQueryOcorrencias(filtro, true)}`, {}, fetchFn);
}

export async function exportarOcorrencias(
  filtro: FiltroOcorrencias = {},
  fetchFn: FetchFn = globalThis.fetch,
): Promise<{ ocorrencias: Ocorrencia[]; truncado: boolean }> {
  const resposta = await requisicao(
    `/api/ocorrencias/exportar${montarQueryOcorrencias(filtro, false)}`,
    {},
    fetchFn,
  );
  const dados = (await resposta.json()) as { ocorrencias: Ocorrencia[]; truncado?: boolean };
  const truncado = resposta.headers.get("X-Truncado") === "1" || Boolean(dados.truncado);
  return { ocorrencias: dados.ocorrencias, truncado };
}
