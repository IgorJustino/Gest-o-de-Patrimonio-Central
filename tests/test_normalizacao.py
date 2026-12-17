import pytest

from central_planilhas.normalizacao import chave_busca, limpar, sem_acento


@pytest.mark.parametrize("numero", ["0012345", "12345", "12345.0"])
def test_chave_busca_unifica_representacoes_do_numero(numero):
    assert chave_busca(numero) == "12345"


def test_chave_busca_preserva_zero():
    assert chave_busca("0") == "0"


def test_chave_busca_normaliza_patrimonio_alfanumerico():
    assert chave_busca(" Ácervo-07 /  Straße  ") == "acervo-07 / strasse"
    assert chave_busca("A-1") != chave_busca("A/1")
    assert chave_busca("/") == "/"
    assert chave_busca("\u0301") == "\u0301"


def test_sem_acento_remove_acentos_pontuacao_e_maiusculas():
    assert sem_acento("  ÓRGÃO, Seção Nº 2!  ") == "orgao secao no 2"


def test_limpar_remove_caracteres_invisiveis():
    assert limpar(" \ufeffCa\u200bdei\u202era\u2060\t de  aço\u200f\n") == "Cadeira de aço"
