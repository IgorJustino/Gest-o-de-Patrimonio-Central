"""Conexão por requisição com PostgreSQL via psycopg 3."""

from __future__ import annotations

import os
from typing import Any

import psycopg
from flask import current_app, g
from psycopg.rows import dict_row


def obter_database_url() -> str:
    """Retorna a URL do banco configurada na app ou no ambiente."""
    url = current_app.config.get("DATABASE_URL") or os.environ.get("DATABASE_URL", "")
    if not url:
        raise RuntimeError("Variável DATABASE_URL não configurada.")
    return str(url)


def conectar(database_url: str | None = None) -> psycopg.Connection[dict[str, Any]]:
    """Abre uma conexão psycopg com autocommit desligado e row_factory dict_row."""
    url = database_url or obter_database_url()
    return psycopg.connect(
        url, autocommit=False, row_factory=dict_row, prepare_threshold=None
    )


def obter_db() -> psycopg.Connection[dict[str, Any]]:
    """Obtém (ou abre) a conexão associada à requisição atual."""
    conn = g.get("_banco_conn")
    if conn is None:
        conn = conectar()
        g._banco_conn = conn
    return conn


def fechar_db(_exc: BaseException | None = None) -> None:
    """Fecha a conexão da requisição atual, se aberta."""
    conn: psycopg.Connection[dict[str, Any]] | None = g.pop("_banco_conn", None)
    if conn is not None and not conn.closed:
        conn.close()
