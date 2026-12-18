"""Contrato de normalização compartilhado com o núcleo TypeScript."""

import json
from pathlib import Path

import pytest

from central_planilhas.normalizacao import chave_busca, limpar, sem_acento

CONTRATO = Path(__file__).resolve().parents[1] / "contrato" / "normalizacao.json"
CASOS = json.loads(CONTRATO.read_text(encoding="utf-8"))


@pytest.mark.parametrize("caso", CASOS, ids=[repr(caso["entrada"]) for caso in CASOS])
def test_contrato_normalizacao(caso):
    entrada = caso["entrada"]
    assert limpar(entrada) == caso["limpar"]
    assert sem_acento(entrada) == caso["sem_acento"]
    assert chave_busca(entrada) == caso["chave_busca"]
