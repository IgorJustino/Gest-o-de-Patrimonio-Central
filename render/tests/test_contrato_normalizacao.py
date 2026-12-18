"""Contrato de normalização compartilhado com o núcleo TypeScript."""

import json
from pathlib import Path

import pytest
from app.cadastro import _chave_busca, _limpar, _sem_acento

CONTRATO = Path(__file__).resolve().parents[2] / "contrato" / "normalizacao.json"
CASOS = json.loads(CONTRATO.read_text(encoding="utf-8"))


@pytest.mark.parametrize("caso", CASOS, ids=[repr(caso["entrada"]) for caso in CASOS])
def test_contrato_normalizacao(caso):
    entrada = caso["entrada"]
    assert _limpar(entrada) == caso["limpar"]
    assert _sem_acento(entrada) == caso["sem_acento"]
    assert _chave_busca(entrada) == caso["chave_busca"]
