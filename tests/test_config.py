import json

import pytest

from central_planilhas.config import ErroConfig, carregar_config

FONTE = """\
[[fonte]]
id = {id}
caminho = "planilhas/acervo.xlsx"
{opcoes}
[fonte.colunas]
{colunas}
"""


@pytest.fixture
def arquivo_config(tmp_path):
    return tmp_path / "config.toml"


@pytest.mark.parametrize(
    "id_fonte",
    [
        "Acervo",
        "acervo local",
        pytest.param("acervo\n", id="quebra-de-linha-final"),
    ],
)
def test_rejeita_id_invalido(arquivo_config, id_fonte):
    arquivo_config.write_text(
        FONTE.format(id=json.dumps(id_fonte), opcoes="", colunas='Tombo = "patrimonio"'),
        encoding="utf-8",
    )
    with pytest.raises(ErroConfig, match="'id' deve conter"):
        carregar_config(arquivo_config)


def test_rejeita_ids_repetidos(arquivo_config):
    fonte = FONTE.format(id='"acervo"', opcoes="", colunas='Tombo = "patrimonio"')
    arquivo_config.write_text(fonte * 2, encoding="utf-8")

    with pytest.raises(ErroConfig, match="Identificadores de fonte repetidos: .*acervo"):
        carregar_config(arquivo_config)


@pytest.mark.parametrize(
    "id_fonte",
    ["con", "prn", "aux", "nul",
     *(f"{prefixo}{n}" for prefixo in ("com", "lpt") for n in range(1, 10))],
)
def test_rejeita_ids_reservados_no_windows(arquivo_config, id_fonte):
    arquivo_config.write_text(
        FONTE.format(id=json.dumps(id_fonte), opcoes="", colunas='Tombo = "patrimonio"'),
        encoding="utf-8",
    )
    with pytest.raises(ErroConfig, match="nome reservado no Windows"):
        carregar_config(arquivo_config)


@pytest.mark.parametrize(
    ("colunas", "mensagem"),
    [
        ('Item = "descricao"', "associe uma coluna ao campo 'patrimonio'"),
        ('Tombo = "patrimonio"\nItem = "cor"', "campos desconhecidos .*cor"),
        (
            'Tombo = "patrimonio"\nItem = "descricao"\nNome = "descricao"',
            "cada campo pode ser associado a uma só coluna: .*descricao",
        ),
    ],
    ids=["sem-patrimonio", "campo-desconhecido", "campo-repetido"],
)
def test_rejeita_mapeamento_invalido(arquivo_config, colunas, mensagem):
    arquivo_config.write_text(
        FONTE.format(id='"acervo"', opcoes="", colunas=colunas), encoding="utf-8"
    )

    with pytest.raises(ErroConfig, match=mensagem):
        carregar_config(arquivo_config)


@pytest.mark.parametrize(
    "valor_toml",
    [
        "0",
        "-2",
        "1.5",
        '"2"',
        "true",
    ],
)
def test_rejeita_linha_cabecalho_invalida(arquivo_config, valor_toml):
    arquivo_config.write_text(
        FONTE.format(
            id='"acervo"',
            opcoes=f"linha_cabecalho = {valor_toml}",
            colunas='Tombo = "patrimonio"',
        ),
        encoding="utf-8",
    )

    with pytest.raises(ErroConfig, match="'linha_cabecalho' deve ser um inteiro a partir de 1"):
        carregar_config(arquivo_config)


def test_resolve_caminhos_relativos_ao_arquivo(arquivo_config, monkeypatch):
    outra_pasta = arquivo_config.parent / "outra_pasta"
    outra_pasta.mkdir()
    monkeypatch.chdir(outra_pasta)
    arquivo_config.write_text(
        '[geral]\npasta_dados = "dados/teste"\n'
        + FONTE.format(id='"acervo"', opcoes="", colunas='Tombo = "patrimonio"'),
        encoding="utf-8",
    )

    cfg = carregar_config(arquivo_config)

    assert cfg.arquivo == arquivo_config
    assert cfg.pasta_dados == arquivo_config.parent / "dados" / "teste"
    assert cfg.banco == cfg.pasta_dados / "central.sqlite3"
    assert cfg.fontes[0].caminho == arquivo_config.parent / "planilhas" / "acervo.xlsx"
