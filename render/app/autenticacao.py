"""Autenticação por senha, cookie HMAC-SHA256 e limite de tentativas."""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import re
import time
from typing import Any

from flask import Request, Response

from .banco import obter_db
from .http_util import erro_json, json_resposta

NOME_COOKIE = "sessao"
DURACAO_SESSAO_SEG = 43200  # 12 horas
JANELA_TENTATIVAS_SEG = 15 * 60
LIMITE_TENTATIVAS = 5
LIMITE_CORPO_LOGIN_BYTES = 1024
LIMITE_SENHA_CARACTERES = 256
DIGITOS_ASCII = re.compile(r"^[0-9]+\Z")
HEX_ASCII = re.compile(r"^[0-9a-fA-F]+\Z")
MAX_SAFE_INTEGER = 9007199254740991


def _hmac_sha256(segredo: str, mensagem: str) -> bytes:
    return hmac.new(
        segredo.encode("utf-8", "surrogatepass"),
        mensagem.encode("utf-8", "surrogatepass"),
        hashlib.sha256,
    ).digest()


def comparar_em_tempo_constante(a: bytes, b: bytes) -> bool:
    """Compara dois buffers em tempo constante."""
    return hmac.compare_digest(a, b)


def _montar_cookie(valor: str, max_age: int) -> str:
    return (
        f"{NOME_COOKIE}={valor}; HttpOnly; Secure; SameSite=Strict; "
        f"Path=/; Max-Age={max_age}"
    )


def criar_cookie_sessao(segredo: str, agora_seg: int | None = None) -> str:
    """Gera o valor completo do cabeçalho Set-Cookie para sessão autenticada."""
    agora = int(time.time()) if agora_seg is None else agora_seg
    expira = str(agora + DURACAO_SESSAO_SEG)
    assinatura = _hmac_sha256(segredo, expira).hex()
    return _montar_cookie(f"{expira}.{assinatura}", DURACAO_SESSAO_SEG)


def cookie_logout() -> str:
    """Gera o cabeçalho Set-Cookie para encerrar a sessão."""
    return _montar_cookie("", 0)


def _extrair_cookie(req: Request, nome: str) -> str | None:
    cabecalho = req.headers.get("Cookie")
    if not cabecalho:
        return None
    for parte in cabecalho.split(";"):
        if "=" not in parte:
            continue
        chave, valor = parte.split("=", 1)
        if chave.strip() == nome:
            return valor.strip()
    return None


def verificar_sessao(
    req: Request,
    segredo: str,
    agora_seg: int | None = None,
) -> bool:
    """Valida o cookie de sessão HMAC-SHA256 e sua expiração."""
    if not segredo:
        return False
    token = _extrair_cookie(req, NOME_COOKIE)
    if not token:
        return False
    partes = token.split(".")
    if len(partes) != 2:
        return False
    expira_texto, assinatura_hex = partes
    if not expira_texto or not assinatura_hex or not DIGITOS_ASCII.match(expira_texto):
        return False
    expira = int(expira_texto)
    agora = int(time.time()) if agora_seg is None else agora_seg
    if expira > MAX_SAFE_INTEGER or expira <= agora:
        return False
    if len(assinatura_hex) % 2 != 0 or not HEX_ASCII.match(assinatura_hex):
        return False
    try:
        assinatura_recebida = bytes.fromhex(assinatura_hex)
    except ValueError:
        return False
    assinatura_esperada = _hmac_sha256(segredo, expira_texto)
    return comparar_em_tempo_constante(assinatura_recebida, assinatura_esperada)


def normalizar_prefixo_ipv6(ip_bruto: str) -> str | None:
    """Normaliza um endereço IPv6 para o seu prefixo /64."""
    ip = ip_bruto.strip()
    if ip.startswith("[") and ip.endswith("]"):
        ip = ip[1:-1]
    if "%" in ip:
        ip = ip.split("%", 1)[0]
    if ":" not in ip:
        return None
    try:
        addr = ipaddress.IPv6Address(ip)
    except ValueError:
        return None
    prefixo = addr.exploded[:19]
    return f"{prefixo}::/64"


def obter_ip(req: Request) -> str:
    """Obtém o identificador de IP do cliente (agrupando IPv6 por /64)."""
    ip = (req.remote_addr or "").strip() or "desconhecido"
    prefixo64 = normalizar_prefixo_ipv6(ip)
    if prefixo64:
        return prefixo64
    return ip[:64]


def _ler_json_corpo_login(
    req: Request,
) -> tuple[bool, int, dict[str, Any] | str]:
    content_length = req.content_length
    if content_length is not None and content_length > LIMITE_CORPO_LOGIN_BYTES:
        return False, 413, "Corpo da requisição excede o limite de 1 KB."

    bruto = req.stream.read(LIMITE_CORPO_LOGIN_BYTES + 1)
    if len(bruto) > LIMITE_CORPO_LOGIN_BYTES:
        return False, 413, "Corpo da requisição excede o limite de 1 KB."
    if not bruto:
        return False, 400, "Informe a senha."

    try:
        texto = bruto.decode("utf-8")
        dados = json.loads(texto)
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return False, 400, "Corpo JSON inválido."

    if not isinstance(dados, dict):
        return False, 400, "Informe a senha."

    return True, 200, dados


def tratar_login(req: Request, senha_config: str, segredo_sessao: str) -> Response:
    """Processa POST /api/login com rate-limit atômico e comparação em tempo constante."""
    if not senha_config or not segredo_sessao:
        return erro_json("Configuração de autenticação ausente.", 500)

    ok, status, resultado = _ler_json_corpo_login(req)
    if not ok or not isinstance(resultado, dict):
        return erro_json(str(resultado), status)

    senha = resultado.get("senha")
    if not isinstance(senha, str):
        return erro_json("Informe a senha.", 400)
    if len(senha) > LIMITE_SENHA_CARACTERES:
        return erro_json(
            f"A senha deve ter no máximo {LIMITE_SENHA_CARACTERES} caracteres.",
            400,
        )

    ip = obter_ip(req)
    agora_seg = int(time.time())
    inicio_janela = agora_seg - JANELA_TENTATIVAS_SEG

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (ip,))
        cur.execute("DELETE FROM tentativa_login WHERE em < %s", (inicio_janela,))
        cur.execute(
            """
            INSERT INTO tentativa_login (ip, em)
            SELECT %s, %s
            WHERE (SELECT COUNT(*) FROM tentativa_login WHERE ip = %s AND em >= %s) < %s
            """,
            (ip, agora_seg, ip, inicio_janela, LIMITE_TENTATIVAS),
        )
        inserido = cur.rowcount
    conn.commit()

    if inserido == 0:
        return erro_json("Muitas tentativas de login. Aguarde 15 minutos.", 429)

    hmac_informada = _hmac_sha256(segredo_sessao, senha)
    hmac_esperada = _hmac_sha256(segredo_sessao, senha_config)
    if not comparar_em_tempo_constante(hmac_informada, hmac_esperada):
        return erro_json("Senha incorreta.", 401)

    with conn.cursor() as cur:
        cur.execute("DELETE FROM tentativa_login WHERE ip = %s", (ip,))
    conn.commit()

    cookie = criar_cookie_sessao(segredo_sessao, agora_seg)
    return json_resposta({"ok": True}, 200, {"Set-Cookie": cookie})


def tratar_logout() -> Response:
    """Processa POST /api/logout removendo o cookie de sessão."""
    return json_resposta({"ok": True}, 200, {"Set-Cookie": cookie_logout()})
