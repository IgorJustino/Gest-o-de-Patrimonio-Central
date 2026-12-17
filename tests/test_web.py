import logging
import sqlite3
from contextlib import closing
from dataclasses import replace
from io import BytesIO
from unittest.mock import Mock

import pytest
from openpyxl import load_workbook

from central_planilhas import web
from central_planilhas.banco import conectar, preparar
from central_planilhas.coleta import coletar_fonte, trava_coleta
from central_planilhas.web import Coletor, criar_app


@pytest.fixture
def cliente(base_coletada):
    app = criar_app(base_coletada, agendador=False)
    app.config["TESTING"] = True
    return app.test_client()


@pytest.mark.parametrize(
    ("url", "trechos"),
    [
        ("/", ["Acervo A", "Acervo B"]),
        ("/?q=armario", ["Armário de aço", "Armário de madeira"]),
        ("/patrimonio/12345", ["Patrimônio 12345", "0012345", "12345.0"]),
        ("/comparar?a=a&b=b&modo=ausentes", ["Armário de madeira", "Estante"]),
        (
            "/comparar?a=a&b=b&modo=divergentes&campo=localizacao",
            ["Cadeira de escritório", "Sala 301", "Sala 302"],
        ),
        ("/alteracoes", ["Alterações entre coletas"]),
        ("/coletas", ["2026-01-01 09:00:00", "2026-01-02 09:00:00"]),
    ],
    ids=["inicio", "busca", "patrimonio", "ausentes", "divergentes", "alteracoes", "coletas"],
)
def test_paginas_retornam_200_e_exibem_os_dados(cliente, url, trechos):
    resposta = cliente.get(url)

    assert resposta.status_code == 200
    for trecho in trechos:
        assert trecho in resposta.get_data(as_text=True)


def _linhas_xlsx(resposta, nome):
    assert resposta.status_code == 200
    assert resposta.mimetype == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert resposta.headers["Content-Disposition"] == f'attachment; filename="{nome}.xlsx"'
    livro = load_workbook(BytesIO(resposta.data))
    linhas = []
    for linha in livro.active.iter_rows():
        for celula in linha:
            assert celula.number_format == "@"
            assert celula.data_type == ("s" if celula.value is not None else "inlineStr")
        linhas.append([celula.value for celula in linha])
    return linhas


@pytest.mark.parametrize(
    ("rota", "nome", "linha"),
    [
        ("/?fonte=a", "busca", ["Acervo A", "0001", "=1+1", "+2", "-3", "@4", "2"]),
        (
            "/comparar?a=a&b=b", "ausentes_a_em_b",
            ["0001", "=1+1", "+2", "-3", "@4", "2"],
        ),
        (
            "/comparar?a=a&b=b&modo=divergentes&campo=localizacao",
            "divergencias_localizacao_a_b", ["0002", "Banco", "+5", "-6"],
        ),
        (
            "/alteracoes?fonte=a&tipo=alterado", "alteracoes",
            [None, "Acervo A", "0001", "alterado", "Descrição", "Mesa", "=1+1"],
        ),
    ],
)
def test_exporta_excel_preservando_texto(cfg, conn, cabecalho, gravar_csv, rota, nome, linha):
    a, b = cfg.fontes
    gravar_csv(a.caminho, [[*cabecalho, "UORG", "Estado"], ["0001", "Mesa", "+2", "-3", "@4"],
                           ["0002", "Banco", "+5"]])
    gravar_csv(b.caminho, [cabecalho, ["2", "Banco", "-6"]])
    a = replace(a, colunas={**a.colunas, "UORG": "unidade", "Estado": "situacao"})
    assert coletar_fonte(conn, cfg, a).situacao == "ok"
    assert coletar_fonte(conn, cfg, b).situacao == "ok"
    gravar_csv(a.caminho, [[*cabecalho, "UORG", "Estado"], ["0001", "=1+1", "+2", "-3", "@4"],
                           ["0002", "Banco", "+5"]])
    assert coletar_fonte(conn, cfg, a).situacao == "ok"
    cliente = criar_app(cfg, agendador=False).test_client()

    resposta = cliente.get(rota + "&formato=xlsx")
    linhas = _linhas_xlsx(resposta, nome)
    assert len(linhas) == (3 if nome == "busca" else 2)
    if nome == "alteracoes":
        linha[0] = conn.execute("SELECT inicio FROM coleta ORDER BY id DESC LIMIT 1").fetchone()[0]
    assert linha in linhas[1:]
    assert "Exportar Excel" in cliente.get(rota).get_data(as_text=True)


@pytest.mark.parametrize("rota", ["/", "/comparar", "/alteracoes"])
def test_formato_csv_redireciona_para_xlsx_preservando_filtros(cliente, rota):
    resposta = cliente.get(f"{rota}?formato=csv&a=a&b=b")

    assert resposta.status_code == 302
    assert resposta.headers["Location"] == f"{rota}?formato=xlsx&a=a&b=b"
    assert cliente.get(resposta.headers["Location"]).mimetype.endswith("spreadsheetml.sheet")


def test_post_coletar_solicita_coleta_e_redireciona(cliente, monkeypatch):
    executar = Mock(return_value=True)
    monkeypatch.setattr(Coletor, "executar_em_segundo_plano", executar)

    resposta = cliente.post("/coletar")

    assert resposta.status_code == 302
    assert resposta.headers["Location"] == "/coletas"
    executar.assert_called_once_with()


def test_agendador_registra_excecao_e_executa_proximo_ciclo(cfg, monkeypatch, caplog):
    class EncerrarCiclo(Exception):
        pass

    executar = Mock(side_effect=[RuntimeError("primeiro ciclo falhou"), True])
    espera = Mock(side_effect=[None, EncerrarCiclo()])
    monkeypatch.setattr(Coletor, "executar", executar)
    monkeypatch.setattr(web.time, "sleep", espera)
    thread = Mock()
    monkeypatch.setattr(web.threading, "Thread", thread)
    Coletor(cfg).iniciar_agendador()

    with pytest.raises(EncerrarCiclo):
        thread.call_args.kwargs["target"]()

    assert executar.call_count == 2
    assert espera.call_count == 2
    assert "Falha na coleta agendada" in caplog.text
    assert any(r.levelno == logging.ERROR and r.exc_info for r in caplog.records)


def test_conectar_so_abre_e_web_nao_atualiza_coletas(cfg, conn, cliente):
    conn.execute(
        "INSERT INTO coleta (fonte, inicio, situacao) VALUES ('a','2000-01-01','em_andamento')"
    )
    conn.commit()
    assert cliente.get("/coletas").status_code == 200
    assert conn.execute(
        "SELECT situacao FROM coleta WHERE inicio='2000-01-01'"
    ).fetchone()[0] == "em_andamento"
    with closing(conectar(cfg, somente_leitura=True)) as leitura:
        with pytest.raises(sqlite3.OperationalError, match="readonly"):
            leitura.execute("DELETE FROM coleta")
    preparar(cfg)
    assert conn.execute(
        "SELECT situacao FROM coleta WHERE inicio='2000-01-01'"
    ).fetchone()[0] == "erro"


def test_conectar_base_inexistente_nao_cria_arquivo(cfg):
    with pytest.raises(sqlite3.OperationalError):
        conectar(cfg)
    assert not cfg.pasta_dados.exists()


def test_preparar_migra_chaves_alfanumericas_de_base_anterior(cfg, conn):
    with conn:
        conn.execute("PRAGMA user_version=0")
        conn.execute("INSERT INTO coleta (id, fonte, inicio, situacao) VALUES (1, 'a', 'x', 'ok')")
        conn.executemany(
            "INSERT INTO item (fonte, chave, patrimonio, patrimonio_busca, dados, texto_busca) "
            "VALUES ('a', ?, ?, 'a 1', '{}', 'a 1')",
            [("A-1", "A-1"), ("A/1", "A/1"), ("A/1#2", "A/1")],
        )
        conn.execute(
            "INSERT INTO alteracao (coleta_id, fonte, chave, patrimonio_busca, tipo) "
            "VALUES (1, 'a', 'A/1', 'a 1', 'incluido')"
        )

    preparar(cfg)

    assert [tuple(r) for r in conn.execute(
        "SELECT chave, patrimonio_busca FROM item ORDER BY chave"
    )] == [("A-1", "a-1"), ("A/1", "a/1"), ("A/1#2", "a/1")]
    assert conn.execute("SELECT patrimonio_busca FROM alteracao").fetchone()[0] == "a/1"


@pytest.mark.parametrize("parametros", ["a=invalida&b=b", "a=a&b=invalida", "a=a&b="])
def test_comparar_recusa_id_nao_configurado(cliente, parametros):
    resposta = cliente.get(f"/comparar?{parametros}&modo=divergentes&formato=xlsx")

    assert resposta.status_code == 200
    assert "Escolha duas planilhas configuradas." in resposta.get_data(as_text=True)
    assert "resultado(s)" not in resposta.get_data(as_text=True)


def test_comparar_sem_itens_em_b_nao_lista_ausentes(cfg, conn, cabecalho, gravar_csv):
    fonte = cfg.fontes[0]
    gravar_csv(fonte.caminho, [cabecalho, ["101", "Descrição exclusiva de A"]])
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    cliente = criar_app(cfg, agendador=False).test_client()

    texto = cliente.get("/comparar?a=a&b=b&modo=ausentes").get_data(as_text=True)

    assert "A planilha B (Acervo B) está sem itens coletados." in texto
    assert "Descrição exclusiva de A" not in texto


def test_link_e_historico_para_patrimonio_com_barra(cfg, conn, cabecalho, gravar_csv):
    a, b = cfg.fontes
    gravar_csv(
        a.caminho, [cabecalho, ["A/1", "Mesa"], ["/", "Etiqueta com barra"], ["", "Ignorar"]],
    )
    gravar_csv(b.caminho, [cabecalho, ["A-1", "Banco"]])
    assert coletar_fonte(conn, cfg, a).situacao == "ok"
    assert coletar_fonte(conn, cfg, b).situacao == "ok"
    gravar_csv(a.caminho, [cabecalho, ["A/1", "Estante"], ["/", "Etiqueta com barra"]])
    assert coletar_fonte(conn, cfg, a).situacao == "ok"
    cliente = criar_app(cfg, agendador=False).test_client()

    assert 'href="/patrimonio/a/1"' in cliente.get("/?fonte=a").get_data(as_text=True)
    texto = cliente.get("/patrimonio/A/1").get_data(as_text=True)
    assert "Estante" in texto and "Mesa" in texto
    assert "Banco" not in texto
    assert "Etiqueta com barra" in cliente.get("/patrimonio?numero=/").get_data(as_text=True)
    assert conn.execute("SELECT count(*) FROM item WHERE patrimonio_busca = ''").fetchone()[0] == 0


def test_post_reserva_trava_antes_da_thread(cliente, base_coletada, monkeypatch):
    thread = Mock()
    monkeypatch.setattr(web.threading, "Thread", thread)

    with trava_coleta(base_coletada):
        bloqueado = cliente.post("/coletar", follow_redirects=True)
        assert "Outra coleta em andamento" in bloqueado.get_data(as_text=True)
        thread.assert_not_called()

    primeira = cliente.post("/coletar", follow_redirects=True)
    segunda = cliente.post("/coletar", follow_redirects=True)
    assert "Coleta iniciada" in primeira.get_data(as_text=True)
    assert "Outra coleta em andamento" in segunda.get_data(as_text=True)
    thread.assert_called_once()
    thread.call_args.kwargs["target"]()
    assert not (base_coletada.pasta_dados / ".coleta.lock").exists()


@pytest.mark.parametrize(
    ("rota", "conteudo"),
    [("/?fonte=a", "0001"), ("/alteracoes?fonte=a", "Mesa alterada"),
     ("/comparar?a=a&b=b", "Cadeira")],
)
@pytest.mark.parametrize("pagina", ["-3", "99999999999999999999"])
def test_pagina_e_limitada_antes_do_offset(
    cfg, conn, cabecalho, gravar_csv, rota, conteudo, pagina
):
    a, b = cfg.fontes
    gravar_csv(a.caminho, [cabecalho, ["0001", "Mesa"], ["0002", "Cadeira"]])
    gravar_csv(b.caminho, [cabecalho, ["1", "Mesa"]])
    assert coletar_fonte(conn, cfg, a).situacao == "ok"
    assert coletar_fonte(conn, cfg, b).situacao == "ok"
    gravar_csv(a.caminho, [cabecalho, ["0001", "Mesa alterada"], ["0002", "Cadeira"]])
    assert coletar_fonte(conn, cfg, a).situacao == "ok"

    resposta = criar_app(cfg, agendador=False).test_client().get(f"{rota}&pagina={pagina}")

    assert resposta.status_code == 200
    assert "página 1 de 1" in resposta.get_data(as_text=True)
    assert conteudo in resposta.get_data(as_text=True)


def test_preparar_migra_historico_de_repeticao_alfanumerica(cfg, conn):
    with conn:
        conn.execute("PRAGMA user_version=0")
        conn.execute("INSERT INTO coleta (id, fonte, inicio, situacao) VALUES (1, 'a', 'x', 'ok')")
        conn.executemany(
            "INSERT INTO item (fonte, chave, patrimonio, patrimonio_busca, dados, texto_busca) "
            "VALUES ('a', ?, 'A-1', 'a 1', '{}', 'a 1')",
            [("A-1",), ("A-1#2",)],
        )
        conn.executemany(
            "INSERT INTO alteracao (coleta_id, fonte, chave, patrimonio_busca, tipo) "
            "VALUES (1, 'a', ?, 'a 1', 'removido')",
            [("A-1#2",), ("B-2#3",)],  # o segundo não existe mais como item
        )

    preparar(cfg)

    assert [tuple(r) for r in conn.execute(
        "SELECT chave, patrimonio_busca FROM alteracao ORDER BY chave"
    )] == [("A-1#2", "a-1"), ("B-2#3", "b-2")]


def test_exportacao_remove_caracteres_de_controle(cfg, conn, cabecalho, gravar_csv):
    fonte = cfg.fonte("a")
    gravar_csv(fonte.caminho, [cabecalho, ["1", "Mesa\x07azul", "Sala\x00 1"]])
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    app = criar_app(cfg, agendador=False)
    resposta = app.test_client().get("/?q=mesa&formato=xlsx")
    assert resposta.status_code == 200
    aba = load_workbook(BytesIO(resposta.data)).active
    valores = [c.value for c in aba[2]]
    assert "Mesaazul" in valores
    assert "Sala 1" in valores
