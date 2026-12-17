import type { Env } from "./env.js";
import { erroJson, json, lerJsonCorpo } from "./http.js";

const NOME_COOKIE = "sessao";
const DURACAO_SESSAO_SEG = 43200; // 12 horas
const JANELA_TENTATIVAS_SEG = 15 * 60;
const LIMITE_TENTATIVAS = 5;
const LIMITE_CORPO_LOGIN_BYTES = 1024;
const LIMITE_SENHA_CARACTERES = 256;
const encoder = new TextEncoder();

async function importarChaveHmac(segredo: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(segredo),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function hmacSha256(segredo: string, mensagem: string): Promise<Uint8Array> {
  const chave = await importarChaveHmac(segredo);
  const assinatura = await crypto.subtle.sign("HMAC", chave, encoder.encode(mensagem));
  return new Uint8Array(assinatura);
}

export function compararEmTempoConstante(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

function paraHex(bytes: Uint8Array): string {
  let saida = "";
  for (let i = 0; i < bytes.length; i++) {
    saida += bytes[i]!.toString(16).padStart(2, "0");
  }
  return saida;
}

function deHex(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function extrairCookie(request: Request, nome: string): string | null {
  const cabecalho = request.headers.get("Cookie");
  if (!cabecalho) {
    return null;
  }
  for (const parte of cabecalho.split(";")) {
    const idx = parte.indexOf("=");
    if (idx === -1) {
      continue;
    }
    const chave = parte.slice(0, idx).trim();
    if (chave === nome) {
      return parte.slice(idx + 1).trim();
    }
  }
  return null;
}

function montarCookie(valor: string, maxAge: number): string {
  return `${NOME_COOKIE}=${valor}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

export async function criarCookieSessao(segredo: string, agoraSeg = Math.floor(Date.now() / 1000)): Promise<string> {
  const expira = String(agoraSeg + DURACAO_SESSAO_SEG);
  const assinatura = await hmacSha256(segredo, expira);
  return montarCookie(`${expira}.${paraHex(assinatura)}`, DURACAO_SESSAO_SEG);
}

export function cookieLogout(): string {
  return montarCookie("", 0);
}

export async function verificarSessao(
  request: Request,
  segredo: string,
  agoraSeg = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!segredo) {
    return false;
  }
  const token = extrairCookie(request, NOME_COOKIE);
  if (!token) {
    return false;
  }
  const partes = token.split(".");
  if (partes.length !== 2) {
    return false;
  }
  const [expiraTexto, assinaturaHex] = partes;
  if (!expiraTexto || !assinaturaHex || !/^\d+$/.test(expiraTexto)) {
    return false;
  }
  const expira = Number(expiraTexto);
  if (!Number.isSafeInteger(expira) || expira <= agoraSeg) {
    return false;
  }
  const assinaturaRecebida = deHex(assinaturaHex);
  if (!assinaturaRecebida) {
    return false;
  }
  const assinaturaEsperada = await hmacSha256(segredo, expiraTexto);
  return compararEmTempoConstante(assinaturaRecebida, assinaturaEsperada);
}

function normalizarPrefixoIpv6(ipBruto: string): string | null {
  let ip = ipBruto.replace(/^\[|\]$/g, "");
  const idxZona = ip.indexOf("%");
  if (idxZona !== -1) {
    ip = ip.slice(0, idxZona);
  }
  if (!ip.includes(":")) {
    return null;
  }

  const partesDuplas = ip.split("::");
  if (partesDuplas.length > 2) {
    return null;
  }

  const expandirIpv4 = (grupos: string[]): string[] | null => {
    if (grupos.length === 0) {
      return [];
    }
    const ultimo = grupos[grupos.length - 1]!;
    if (!ultimo.includes(".")) {
      return grupos;
    }
    const octetos = ultimo.split(".");
    if (octetos.length !== 4) {
      return null;
    }
    const nums = octetos.map((o) => Number(o));
    if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((nums[0]! << 8) | nums[1]!).toString(16);
    const lo = ((nums[2]! << 8) | nums[3]!).toString(16);
    return [...grupos.slice(0, -1), hi, lo];
  };

  const esqBruto = partesDuplas[0] ? partesDuplas[0].split(":") : [];
  const dirBruto = partesDuplas.length === 2 && partesDuplas[1] ? partesDuplas[1].split(":") : [];
  const esq = expandirIpv4(esqBruto);
  const dir = expandirIpv4(dirBruto);
  if (!esq || !dir) {
    return null;
  }

  const faltantes = 8 - (esq.length + dir.length);
  if (partesDuplas.length === 1 ? faltantes !== 0 : faltantes < 1) {
    return null;
  }

  const todos = [...esq, ...Array<string>(faltantes).fill("0"), ...dir];
  if (todos.length !== 8 || todos.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) {
    return null;
  }

  const prefixo64 = todos.slice(0, 4).map((g) => g.toLowerCase().padStart(4, "0"));
  return `${prefixo64.join(":")}::/64`;
}

function obterIp(request: Request): string {
  const ip = request.headers.get("CF-Connecting-IP")?.trim() || "desconhecido";
  const prefixo64 = normalizarPrefixoIpv6(ip);
  if (prefixo64) {
    return prefixo64;
  }
  return ip.slice(0, 64);
}

async function lerJsonCorpoLogin(
  request: Request,
): Promise<{ ok: true; corpo: Record<string, unknown> } | { ok: false; status: number; erro: string }> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    const tamanho = Number(contentLength);
    if (Number.isFinite(tamanho) && tamanho > LIMITE_CORPO_LOGIN_BYTES) {
      return { ok: false, status: 413, erro: "Corpo da requisição excede o limite de 1 KB." };
    }
  }

  if (!request.body) {
    return { ok: false, status: 400, erro: "Informe a senha." };
  }

  const leitor = request.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await leitor.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > LIMITE_CORPO_LOGIN_BYTES) {
      await leitor.cancel();
      return { ok: false, status: 413, erro: "Corpo da requisição excede o limite de 1 KB." };
    }
    partes.push(value);
  }

  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const parte of partes) {
    bytes.set(parte, pos);
    pos += parte.byteLength;
  }

  try {
    const texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const dados: unknown = JSON.parse(texto);
    if (typeof dados !== "object" || dados === null || Array.isArray(dados)) {
      return { ok: false, status: 400, erro: "Informe a senha." };
    }
    return { ok: true, corpo: dados as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, erro: "Corpo JSON inválido." };
  }
}

export async function tratarLogin(request: Request, env: Env): Promise<Response> {
  if (!env.SENHA || !env.SEGREDO_SESSAO) {
    return erroJson("Configuração de autenticação ausente.", 500);
  }
  const leitura = await lerJsonCorpoLogin(request);
  if (!leitura.ok) {
    return erroJson(leitura.erro, leitura.status);
  }
  const { corpo } = leitura;
  if (typeof corpo.senha !== "string") {
    return erroJson("Informe a senha.", 400);
  }
  if (corpo.senha.length > LIMITE_SENHA_CARACTERES) {
    return erroJson(`A senha deve ter no máximo ${LIMITE_SENHA_CARACTERES} caracteres.`, 400);
  }

  const ip = obterIp(request);
  const agoraSeg = Math.floor(Date.now() / 1000);
  const inicioJanela = agoraSeg - JANELA_TENTATIVAS_SEG;

  await env.DB.prepare("DELETE FROM tentativa_login WHERE em < ?").bind(inicioJanela).run();
  const insercao = await env.DB.prepare(
    `INSERT INTO tentativa_login (ip, em)
     SELECT ?, ?
     WHERE (SELECT COUNT(*) FROM tentativa_login WHERE ip = ? AND em >= ?) < ?`,
  )
    .bind(ip, agoraSeg, ip, inicioJanela, LIMITE_TENTATIVAS)
    .run();

  if ((insercao.meta.changes ?? 0) === 0) {
    return erroJson("Muitas tentativas de login. Aguarde 15 minutos.", 429);
  }

  // Compara HMACs de tamanho fixo para evitar vazamento por tamanho ou tempo.
  const [hmacInformada, hmacEsperada] = await Promise.all([
    hmacSha256(env.SEGREDO_SESSAO, corpo.senha),
    hmacSha256(env.SEGREDO_SESSAO, env.SENHA),
  ]);

  if (!compararEmTempoConstante(hmacInformada, hmacEsperada)) {
    return erroJson("Senha incorreta.", 401);
  }

  await env.DB.prepare("DELETE FROM tentativa_login WHERE ip = ?").bind(ip).run();
  const cookie = await criarCookieSessao(env.SEGREDO_SESSAO, agoraSeg);
  return json({ ok: true }, 200, { "Set-Cookie": cookie });
}

export function tratarLogout(): Response {
  return json({ ok: true }, 200, { "Set-Cookie": cookieLogout() });
}
