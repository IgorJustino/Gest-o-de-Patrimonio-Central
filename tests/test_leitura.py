import codecs
from dataclasses import replace
from datetime import datetime

import pytest

from central_planilhas.config import Fonte
from central_planilhas.leitura import ErroLeitura, ler_planilha


@pytest.fixture
def fonte(tmp_path):
    return Fonte(
        id="inventario",
        nome="Inventário",
        caminho=tmp_path / "inventario.xlsx",
        colunas={"numero": "patrimonio", "DESCRICAO": "descricao"},
    )


@pytest.fixture
def xlsx(fonte, gravar_xlsx):
    return gravar_xlsx(
        fonte.caminho,
        {
            "Inventário": [
                ["Relatório de bens"],
                ["Atualizado em janeiro"],
                [],
                ["NÚMERO", "Descrição", "Aquisição"],
                ["0012345", "Armário", datetime(2026, 1, 5)],
                [],
                [20, "Mesa", datetime(2026, 1, 6)],
            ],
            "Controle": [["Número", "Descrição"], [40, "Estante"]],
        },
    )


def test_detecta_cabecalho_apos_linhas_de_titulo(fonte, xlsx):
    leitura = ler_planilha(xlsx, fonte)

    assert leitura.linha_cabecalho == 4
    assert leitura.colunas == ["NÚMERO", "Descrição", "Aquisição"]
    assert leitura.mapa == {"patrimonio": "NÚMERO", "descricao": "Descrição"}
    assert leitura.avisos == []
    assert leitura.dados.index.tolist() == [5, 7]
    assert leitura.dados.to_dict("records") == [
        {"NÚMERO": "0012345", "Descrição": "Armário", "Aquisição": "2026-01-05"},
        {"NÚMERO": "20", "Descrição": "Mesa", "Aquisição": "2026-01-06"},
    ]


def test_le_aba_nomeada(fonte, xlsx):
    leitura = ler_planilha(xlsx, replace(fonte, aba="Controle"))

    assert leitura.linha_cabecalho == 1
    assert leitura.dados.index.tolist() == [2]
    assert leitura.dados.to_dict("records") == [
        {"Número": "40", "Descrição": "Estante"},
    ]


def test_aba_inexistente_lista_abas_disponiveis(fonte, xlsx):
    with pytest.raises(ErroLeitura, match="Aba 'Inexistente'.*Abas existentes") as erro:
        ler_planilha(xlsx, replace(fonte, aba="Inexistente"))

    assert "Inventário" in str(erro.value)
    assert "Controle" in str(erro.value)


def test_le_csv_cp1252_com_ponto_e_virgula_e_linhas_irregulares(fonte, gravar_csv):
    caminho = gravar_csv(
        fonte.caminho.with_suffix(".csv"),
        [
            ["Inventário – março"],
            ["Número", "Descrição", "Local"],
            ["0007", "Armário; aço", "Anexo"],
            ["0008", "Óleo"],
        ],
        encoding="cp1252",
    )

    leitura = ler_planilha(caminho, replace(fonte, caminho=caminho))

    assert leitura.linha_cabecalho == 2
    assert leitura.dados.index.tolist() == [3, 4]
    assert leitura.dados.to_dict("records") == [
        {"Número": "0007", "Descrição": "Armário; aço", "Local": "Anexo"},
        {"Número": "0008", "Descrição": "Óleo", "Local": ""},
    ]


@pytest.mark.parametrize(
    ("linha_cabecalho", "mensagem"),
    [(None, "primeiras linhas"), (1, "na linha 1")],
    ids=["automatico", "explicito"],
)
def test_coluna_chave_ausente_gera_erro(fonte, gravar_xlsx, linha_cabecalho, mensagem):
    caminho = gravar_xlsx(fonte.caminho, {"Inventário": [["Descrição"], ["Armário"]]})
    fonte = replace(fonte, linha_cabecalho=linha_cabecalho)

    with pytest.raises(ErroLeitura, match=f"Coluna-chave 'numero' não encontrada.*{mensagem}"):
        ler_planilha(caminho, fonte)


def test_coluna_opcional_ausente_gera_aviso(fonte, gravar_xlsx):
    caminho = gravar_xlsx(fonte.caminho, {"Inventário": [["Número"], ["0012345"]]})

    leitura = ler_planilha(caminho, fonte)

    assert leitura.mapa == {"patrimonio": "Número"}
    assert leitura.dados["Número"].tolist() == ["0012345"]
    assert leitura.avisos == ["Coluna 'DESCRICAO' (descricao) não encontrada na planilha."]


def test_cabecalho_escolhe_maior_numero_de_colunas_e_primeira_em_empate(fonte, gravar_csv):
    fonte = replace(
        fonte, caminho=fonte.caminho.with_suffix(".csv"),
        colunas={"Patrimonio": "patrimonio", "Descricao": "descricao"},
    )
    caminho = gravar_csv(fonte.caminho, [
        ["Patrimonio"], ["Patrimonio", "Descricao"], ["Patrimonio", "Descricao"], ["12", "Mesa"],
    ])

    leitura = ler_planilha(caminho, fonte)

    assert leitura.linha_cabecalho == 2
    assert leitura.mapa == {"patrimonio": "Patrimonio", "descricao": "Descricao"}


def test_nomes_unicos_linha_interna_e_mapeamento_exato(fonte, gravar_xlsx):
    fonte = replace(
        fonte, colunas={"Núméro": "patrimonio", " Descrição ": "descricao", "X (2)": "unidade"}
    )
    caminho = gravar_xlsx(fonte.caminho, {"Inventário": [
        ["Numero", "Núméro", "Descricao", "Descrição", "X", "X", "X (2)", "__linha__"],
        ["incorreto", "0001", "incorreta", "Mesa", "x1", "x2", "x3", "valor original"],
    ]})

    leitura = ler_planilha(caminho, fonte)

    assert leitura.mapa == {"patrimonio": "Núméro", "descricao": "Descrição", "unidade": "X (2)"}
    assert len(set(leitura.colunas)) == len(leitura.colunas) == 8
    assert leitura.dados.iloc[0, 4:].tolist() == ["x1", "x2", "x3", "valor original"]
    assert leitura.dados.at[2, "X (2)"] == "x3"
    assert leitura.dados.at[2, "__linha__"] == "valor original"


@pytest.mark.parametrize(
    ("bom", "encoding"),
    [(codecs.BOM_UTF16_LE, "utf-16-le"), (codecs.BOM_UTF16_BE, "utf-16-be")],
)
def test_csv_utf16_com_bom(fonte, bom, encoding):
    caminho = fonte.caminho.with_suffix(".csv")
    caminho.write_bytes(bom + "Número;Descrição\n0003;Óleo\n".encode(encoding))
    assert ler_planilha(caminho, fonte).dados.at[2, "Descrição"] == "Óleo"


def test_csv_detecta_codificacao_depois_da_amostra(fonte):
    caminho = fonte.caminho.with_suffix(".csv")
    caminho.write_bytes(
        ("Numero;Descricao\n" + "0003;Inventario\n" * 20_000 + "0004;Óleo – quadro\n")
        .encode("cp1252")
    )
    assert ler_planilha(caminho, fonte).dados.iloc[-1]["Descricao"] == "Óleo – quadro"


@pytest.mark.parametrize("delimitador", [",", "\t", "|"])
def test_csv_fallback_detecta_delimitador_com_linhas_irregulares(fonte, delimitador):
    caminho = fonte.caminho.with_suffix(".csv")
    caminho.write_text(
        f"Inventário\n\nNúmero{delimitador}Descrição{delimitador}Local\n"
        f"0003{delimitador}Óleo\n",
        encoding="utf-8",
    )
    leitura = ler_planilha(caminho, fonte)
    assert leitura.linha_cabecalho == 3
    assert leitura.dados.at[4, "Descrição"] == "Óleo"
