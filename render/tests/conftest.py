"""Fixtures compartilhadas para os testes contra PostgreSQL real."""

from __future__ import annotations

import os
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import psycopg
import pytest

RAIZ_RENDER = Path(__file__).resolve().parent.parent
if str(RAIZ_RENDER) not in sys.path:
    sys.path.insert(0, str(RAIZ_RENDER))

from app import create_app
from app.migrar import aplicar_migracoes


@pytest.fixture(scope="session")
def test_db_url() -> str:
    url = os.environ.get("TEST_DATABASE_URL", "")
    if not url:
        pytest.fail("Defina TEST_DATABASE_URL para executar os testes contra Postgres.")
    return url


@pytest.fixture(autouse=True)
def limpar_banco(test_db_url: str) -> None:
    with psycopg.connect(test_db_url, autocommit=True) as conn:
        conn.execute(
            """
            DROP TABLE IF EXISTS
              evento_bem, ocorrencia, carga_item, bem, numero, carga,
              retrato, alteracao, coleta, fonte, tentativa_login, schema_migracoes
            CASCADE
            """
        )
    aplicar_migracoes(test_db_url)


@pytest.fixture()
def app_factory(test_db_url: str) -> Callable[..., Any]:
    def _criar(**overrides: Any):
        cfg = {
            "TESTING": True,
            "DATABASE_URL": test_db_url,
            "SENHA": "senha",
            "SEGREDO_SESSAO": "segredo-sessao-testes",
        }
        cfg.update(overrides)
        return create_app(cfg)

    return _criar
