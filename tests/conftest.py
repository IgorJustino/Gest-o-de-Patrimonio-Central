import csv
from contextlib import closing
from datetime import datetime

import pytest
from openpyxl import Workbook

from central_planilhas.banco import conectar, preparar
from central_planilhas.coleta import coletar_fonte
from central_planilhas.config import carregar_config


@pytest.fixture
def gravar_csv():
    def gravar(caminho, linhas, *, encoding="utf-8"):
        with caminho.open("w", encoding=encoding, newline="") as arquivo:
            csv.writer(arquivo, delimiter=";").writerows(linhas)
        return caminho

    return gravar


@pytest.fixture
def gravar_xlsx():
    def gravar(caminho, abas):
        livro = Workbook()
        livro.remove(livro.active)
        for nome, linhas in abas.items():
            aba = livro.create_sheet(nome)
            for linha in linhas:
                aba.append(linha)
        livro.save(caminho)
        return caminho

    return gravar


@pytest.fixture
def cfg(tmp_path):
    arquivo = tmp_path / "config.toml"
    arquivo.write_text(
        """
[geral]
pasta_dados = "dados"

[[fonte]]
id = "a"
nome = "Acervo A"
caminho = "acervo_a.csv"
[fonte.colunas]
"Número" = "patrimonio"
"Descrição" = "descricao"
"Local" = "localizacao"

[[fonte]]
id = "b"
nome = "Acervo B"
caminho = "acervo_b.csv"
[fonte.colunas]
"Número" = "patrimonio"
"Descrição" = "descricao"
"Local" = "localizacao"
""",
        encoding="utf-8",
    )
    return carregar_config(arquivo)


@pytest.fixture
def conn(cfg):
    preparar(cfg)
    with closing(conectar(cfg)) as conexao:
        yield conexao


@pytest.fixture
def cabecalho():
    return ["Número", "Descrição", "Local"]


@pytest.fixture
def base_coletada(cfg, conn, cabecalho, gravar_csv):
    fonte_a, fonte_b = cfg.fontes
    gravar_csv(
        fonte_a.caminho,
        [
            cabecalho,
            ["0012345", "Armário de aço", "Palácio - Sala 1"],
            ["20", "Cadeira de escritório", "Sala 301"],
            ["30", "Mesa de reunião", "Anexo Sul"],
            ["40", "Armário de madeira", "Sala de reuniões 301"],
            ["50", "Estante", "Sala 5"],
        ],
    )
    gravar_csv(
        fonte_b.caminho,
        [
            cabecalho,
            ["12345.0", "Armário de aço", "PALACIO SALA 1"],
            ["20", "Cadeira de escritório", "Sala 302"],
            ["30", "Mesa de reunião", ""],
            ["60", "Banco", "Pátio"],
        ],
    )
    for dia, fonte in enumerate(cfg.fontes, start=1):
        resultado = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, dia, 9))
        assert resultado.situacao == "ok", resultado.mensagem
    return cfg
