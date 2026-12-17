import pytest

from central_planilhas.consulta import ausentes, buscar, divergencias

pytestmark = pytest.mark.usefixtures("base_coletada")


@pytest.mark.parametrize(
    ("texto", "esperados"),
    [
        ("armario", [("a", "40"), ("a", "0012345"), ("b", "12345.0")]),
        ("armario 301", [("a", "40")]),
        ('"sala 301"', [("a", "20")]),
        ("12345", [("a", "0012345"), ("b", "12345.0")]),
    ],
    ids=["sem-acento", "termos-em-conjuncao", "expressao-entre-aspas", "zeros-a-esquerda"],
)
def test_buscar(conn, texto, esperados):
    pagina = buscar(conn, texto)

    assert pagina.total == len(esperados)
    assert [(item["fonte"], item["patrimonio"]) for item in pagina.linhas] == esperados


def test_buscar_filtra_por_fonte(conn):
    pagina = buscar(conn, "armario", fonte="b")

    assert pagina.total == 1
    assert [(item["fonte"], item["patrimonio"]) for item in pagina.linhas] == [("b", "12345.0")]


def test_ausentes_considera_a_direcao_da_comparacao(conn):
    assert [item["patrimonio"] for item in ausentes(conn, "a", "b")] == ["40", "50"]
    assert [item["patrimonio"] for item in ausentes(conn, "b", "a")] == ["60"]


@pytest.mark.parametrize(
    ("ignorar_vazios", "esperados"),
    [
        (True, [("20", "Sala 301", "Sala 302")]),
        (False, [("20", "Sala 301", "Sala 302"), ("30", "Anexo Sul", "")]),
    ],
    ids=["ignora-vazios", "inclui-vazios"],
)
def test_divergencias_respeita_ignorar_vazios(conn, ignorar_vazios, esperados):
    linhas = divergencias(conn, "a", "b", "localizacao", ignorar_vazios=ignorar_vazios)

    pares = [(item["patrimonio_a"], item["valor_a"], item["valor_b"]) for item in linhas]
    assert pares == esperados


def test_divergencias_rejeita_campo_invalido(conn):
    with pytest.raises(ValueError, match="Campo inválido: cor"):
        divergencias(conn, "a", "b", "cor")
