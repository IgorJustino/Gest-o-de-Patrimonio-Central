import type { Env } from "./env.js";
import { erroJson, json, lerJsonCorpo } from "./http.js";

const NOME_COOKIE = "sessao";
const DURACAO_SESSAO_SEG = 43200; // 12 horas
const JANELA_TENTATIVAS_SEG = 15 * 60;
const LIMITE_TENTATIVAS = 5;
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

function obterIp(request: Request): string {
  const ip = request.headers.get("CF-Connecting-IP")?.trim() || "desconhecido";
  return ip.slice(0, 64);
}

export async function tratarLogin(request: Request, env: Env): Promise<Response> {
  if (!env.SENHA || !env.SEGREDO_SESSAO) {
    return erroJson("Configuração de autenticação ausente.", 500);
  }
  const corpo = await lerJsonCorpo(request);
  if (!corpo || typeof corpo.senha !== "string") {
    return erroJson("Informe a senha.", 400);
  }

  const ip = obterIp(request);
  const agoraSeg = Math.floor(Date.now() / 1000);
  const inicioJanela = agoraSeg - JANELA_TENTATIVAS_SEG;

  const contagem = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM tentativa_login WHERE ip = ? AND em >= ?",
  )
    .bind(ip, inicioJanela)
    .first<{ total: number }>();

  if ((contagem?.total ?? 0) >= LIMITE_TENTATIVAS) {
    return erroJson("Muitas tentativas de login. Aguarde 15 minutos.", 429);
  }

  // Compara HMACs de tamanho fixo para evitar vazamento por tamanho ou tempo.
  const [hmacInformada, hmacEsperada] = await Promise.all([
    hmacSha256(env.SEGREDO_SESSAO, corpo.senha),
    hmacSha256(env.SEGREDO_SESSAO, env.SENHA),
  ]);

  if (!compararEmTempoConstante(hmacInformada, hmacEsperada)) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM tentativa_login WHERE em < ?").bind(inicioJanela),
      env.DB.prepare("INSERT INTO tentativa_login (ip, em) VALUES (?, ?)").bind(ip, agoraSeg),
    ]);
    return erroJson("Senha incorreta.", 401);
  }

  await env.DB.prepare("DELETE FROM tentativa_login WHERE ip = ?").bind(ip).run();
  const cookie = await criarCookieSessao(env.SEGREDO_SESSAO, agoraSeg);
  return json({ ok: true }, 200, { "Set-Cookie": cookie });
}

export function tratarLogout(): Response {
  return json({ ok: true }, 200, { "Set-Cookie": cookieLogout() });
}
