"""Utilitários HTTP e validação de identificadores."""

from __future__ import annotations

import json
import re
from typing import Any

from flask import Request, Response
from werkzeug.exceptions import RequestEntityTooLarge

ID_VALIDO = re.compile(r"^[a-z0-9_-]{1,40}\Z")
ID_RESERVADO = re.compile(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])\Z")
DIGITOS_ASCII = re.compile(r"^[0-9]+\Z")
MAX_SAFE_INTEGER = 9007199254740991
LIMITE_JSON_PADRAO_BYTES = 8 * 1024 * 1024


def json_resposta(
    dados: Any,
    status: int = 200,
    cabecalhos: dict[str, str] | None = None,
) -> Response:
    """Constrói uma resposta JSON com UTF-8 e cabeçalhos opcionais."""
    corpo = json.dumps(dados, ensure_ascii=False, separators=(",", ":"))
    resp = Response(corpo, status=status, mimetype="application/json")
    resp.headers["Content-Type"] = "application/json; charset=utf-8"
    if cabecalhos:
        for chave, valor in cabecalhos.items():
            resp.headers[chave] = valor
    return resp


def erro_json(mensagem: string_ou_str, status: int) -> Response:
    """Constrói uma resposta de erro JSON no formato padrão."""
    return json_resposta({"erro": mensagem}, status)


string_ou_str = str


def ler_json_corpo(
    req: Request, limite_bytes: int = LIMITE_JSON_PADRAO_BYTES
) -> dict[str, Any] | None:
    """Lê e valida o corpo da requisição como objeto JSON dentro do limite."""
    content_length = req.content_length
    if content_length is not None and content_length > limite_bytes:
        raise RequestEntityTooLarge()
    bruto = req.stream.read(limite_bytes + 1)
    if len(bruto) > limite_bytes:
        raise RequestEntityTooLarge()
    try:
        dados = json.loads(bruto.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return None
    if not isinstance(dados, dict):
        return None
    return dados


def tem_caractere_invalido(texto: str) -> bool:
    """Verifica se o texto contém NUL (\\x00) ou surrogates UTF-16 soltos."""
    if "\x00" in texto:
        return True
    try:
        texto.encode("utf-8")
    except UnicodeEncodeError:
        return True
    return False


def validar_id_fonte(identificador: str) -> str | None:
    """Valida o identificador de fonte, retornando mensagem de erro ou None."""
    if not ID_VALIDO.match(identificador):
        return "Identificador de fonte inválido."
    if ID_RESERVADO.match(identificador):
        return "Identificador de fonte é um nome reservado no Windows."
    return None


def validar_id_consulta(identificador: str) -> bool:
    """Verifica se o identificador de fonte é válido para consultas."""
    return bool(ID_VALIDO.match(identificador))


def validar_inteiro_positivo(texto: str) -> int | None:
    """Converte texto em inteiro positivo seguro, ou retorna None."""
    if not DIGITOS_ASCII.match(texto):
        return None
    n = int(texto)
    if n < 1 or n > MAX_SAFE_INTEGER:
        return None
    return n


def eh_inteiro_seguro(valor: Any) -> bool:
    """Verifica se o valor é int (não bool) dentro do intervalo seguro do JS."""
    return (
        isinstance(valor, int)
        and not isinstance(valor, bool)
        and -MAX_SAFE_INTEGER <= valor <= MAX_SAFE_INTEGER
    )
