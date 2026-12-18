"""Testes da API de fontes, coletas, retratos e alterações (portados de api.test.ts)."""

from __future__ import annotations

import gzip
import io
import json
import time

import app.coletas as coletas_mod
import psycopg
from app.autenticacao import criar_cookie_sessao

SEGREDO_TESTE = "segredo-sessao-testes"


class _SessaoHelper:
    def __init__(self, app):
        self.client = app.test_client(use_cookies=False)
        self.cookie = criar_cookie_sessao(SEGREDO_TESTE, int(time.time())).split(";")[0]

    def req_json(self, caminho: str, metodo: str, corpo=None):
        headers = {"Cookie": self.cookie}
        if metodo != "GET":
            headers["X-Requested-With"] = "central"
        if corpo is not None:
            headers["Content-Type"] = "application/json"
        data = json.dumps(corpo) if corpo is not None else None
        return self.client.open(caminho, method=metodo, headers=headers, data=data)

    def req_bytes(self, caminho: str, metodo: str, dados: bytes, content_type: str | None = None):
        headers = {"Cookie": self.cookie, "X-Requested-With": "central"}
        if content_type:
            headers["Content-Type"] = content_type
        return self.client.open(caminho, method=metodo, headers=headers, data=dados)

    def criar_fonte_padrao(self, identificador: str = "cpat") -> None:
        res = self.req_json(
            f"/api/fontes/{identificador}",
            "PUT",
            {
                "nome": "CPAT - SERE",
                "abas": ["Inventário ATIVO", "Inventário"],
                "linhaCabecalho": None,
                "colunas": {
                    "patrimonio": ["Número"],
                    "descricao": ["Descrição"],
                    "localizacao": ["Localização"],
                },
            },
        )
        assert res.status_code == 200


def test_valida_criacao_atualizacao_e_exclusao_de_fontes(app_factory) -> None:
    s = _SessaoHelper(app_factory())

    res_reservado = s.req_json(
        "/api/fontes/con",
        "PUT",
        {
            "nome": "Reservada",
            "abas": [],
            "linhaCabecalho": None,
            "colunas": {"patrimonio": ["Número"]},
        },
    )
    assert res_reservado.status_code == 400

    res_id_invalido = s.req_json(
        "/api/fontes/Fonte%20Invalida",
        "PUT",
        {
            "nome": "Inválida",
            "abas": [],
            "linhaCabecalho": None,
            "colunas": {"patrimonio": ["Número"]},
        },
    )
    assert res_id_invalido.status_code == 400

    res_sem_patrimonio = s.req_json(
        "/api/fontes/cpat",
        "PUT",
        {
            "nome": "Sem patrimônio",
            "abas": [],
            "linhaCabecalho": None,
            "colunas": {"descricao": ["Descrição"]},
        },
    )
    assert res_sem_patrimonio.status_code == 400

    res_campo_desconhecido = s.req_json(
        "/api/fontes/cpat",
        "PUT",
        {
            "nome": "Campo inválido",
            "abas": [],
            "linhaCabecalho": None,
            "colunas": {"patrimonio": ["Número"], "desconhecido": ["X"]},
        },
    )
    assert res_campo_desconhecido.status_code == 400

    res_linha_invalida = s.req_json(
        "/api/fontes/cpat",
        "PUT",
        {
            "nome": "Linha inválida",
            "abas": [],
            "linhaCabecalho": 0,
            "colunas": {"patrimonio": ["Número"]},
        },
    )
    assert res_linha_invalida.status_code == 400

    s.criar_fonte_padrao("cpat")
    res_del = s.req_json("/api/fontes/cpat", "DELETE")
    assert res_del.status_code == 200


def test_fluxo_completo_publicacao_e_get_retrato(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    res_coleta = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "inventario.xlsx",
            "impressao": "abc123:def456",
            "linhas": 150,
            "incluidos": 150,
            "removidos": 0,
            "alterados": 0,
            "avisos": "Carga inicial",
        },
    )
    assert res_coleta.status_code == 201
    coleta_id = res_coleta.get_json()["id"]

    bytes_retrato = bytes([0x1F, 0x8B, 0x08, 0x00, 0x01, 0x02, 0x03])
    res_put = s.req_bytes(
        f"/api/coletas/{coleta_id}/retrato",
        "PUT",
        bytes_retrato,
        content_type="application/gzip",
    )
    assert res_put.status_code == 200

    def gerar_lote(inicio: int, quantidade: int):
        return [
            {
                "chave": f"PAT-{inicio + i}",
                "busca": str(inicio + i),
                "tipo": "incluido",
                "campo": None,
                "antes": None,
                "depois": None,
            }
            for i in range(quantidade)
        ]

    res_lote1 = s.req_json(
        f"/api/coletas/{coleta_id}/alteracoes",
        "POST",
        {"alteracoes": gerar_lote(1, 150)},
    )
    assert res_lote1.status_code == 200
    assert res_lote1.get_json() == {"inseridas": 150}

    res_lote2 = s.req_json(
        f"/api/coletas/{coleta_id}/alteracoes",
        "POST",
        {"alteracoes": gerar_lote(151, 20)},
    )
    assert res_lote2.status_code == 200

    res_alt_pendente = s.req_json("/api/alteracoes", "GET")
    assert res_alt_pendente.status_code == 200
    dados_pend = res_alt_pendente.get_json()
    assert dados_pend["total"] == 0
    assert dados_pend["alteracoes"] == []

    res_concluir = s.req_json(f"/api/coletas/{coleta_id}/concluir", "POST")
    assert res_concluir.status_code == 200

    res_estado = s.req_json("/api/estado", "GET")
    assert res_estado.status_code == 200
    estado = res_estado.get_json()
    assert len(estado["fontes"]) == 1
    assert estado["fontes"][0]["atual"]["id"] == coleta_id
    assert estado["fontes"][0]["atual"]["situacao"] == "ok"

    res_del_fonte = s.req_json("/api/fontes/cpat", "DELETE")
    assert res_del_fonte.status_code == 409

    res_get_retrato = s.req_json(f"/api/retratos/cpat/{coleta_id}", "GET")
    assert res_get_retrato.status_code == 200
    assert res_get_retrato.headers.get("Content-Type") == "application/gzip"
    assert (
        res_get_retrato.headers.get("Cache-Control")
        == "private, max-age=31536000, immutable"
    )
    assert res_get_retrato.data == bytes_retrato


def test_retorna_409_quando_base_muda(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    c1 = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "a.xlsx",
            "impressao": "h1",
            "linhas": 1,
            "incluidos": 1,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    c2 = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "b.xlsx",
            "impressao": "h2",
            "linhas": 1,
            "incluidos": 1,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    for cid in (c1, c2):
        s.req_bytes(f"/api/coletas/{cid}/retrato", "PUT", bytes([1, 2, 3]))

    assert s.req_json(f"/api/coletas/{c1}/concluir", "POST").status_code == 200
    assert s.req_json(f"/api/coletas/{c2}/concluir", "POST").status_code == 409

    res_base_antiga = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "c.xlsx",
            "impressao": "h3",
            "linhas": 1,
            "incluidos": 0,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    )
    assert res_base_antiga.status_code == 409


def test_descarta_coleta_pendente_remove_retrato_e_alteracoes(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "desc.xlsx",
            "impressao": "h1",
            "linhas": 1,
            "incluidos": 1,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    s.req_bytes(f"/api/coletas/{cid}/retrato", "PUT", bytes([1, 2, 3]))
    s.req_json(
        f"/api/coletas/{cid}/alteracoes",
        "POST",
        {
            "alteracoes": [
                {
                    "chave": "100",
                    "busca": "100",
                    "tipo": "incluido",
                    "campo": None,
                    "antes": None,
                    "depois": None,
                }
            ]
        },
    )

    res_desc = s.req_json(f"/api/coletas/{cid}/descartar", "POST")
    assert res_desc.status_code == 200

    assert s.req_json(f"/api/retratos/cpat/{cid}", "GET").status_code == 404
    dados_alt = s.req_json("/api/alteracoes", "GET").get_json()
    assert dados_alt["total"] == 0
    assert dados_alt["alteracoes"] == []


def test_limita_paginacao_alteracoes(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "pag.xlsx",
            "impressao": "hp",
            "linhas": 65,
            "incluidos": 65,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    s.req_bytes(f"/api/coletas/{cid}/retrato", "PUT", bytes([9, 8, 7]))
    lista = [
        {
            "chave": f"P-{i + 1}",
            "busca": str(i + 1),
            "tipo": "incluido",
            "campo": None,
            "antes": None,
            "depois": None,
        }
        for i in range(65)
    ]
    s.req_json(f"/api/coletas/{cid}/alteracoes", "POST", {"alteracoes": lista})
    s.req_json(f"/api/coletas/{cid}/concluir", "POST")

    dados_99 = s.req_json("/api/alteracoes?pagina=99", "GET").get_json()
    assert dados_99["total"] == 65
    assert dados_99["totalPaginas"] == 2
    assert dados_99["pagina"] == 2
    assert dados_99["porPagina"] == 50
    assert len(dados_99["alteracoes"]) == 15

    dados_0 = s.req_json("/api/alteracoes?pagina=0", "GET").get_json()
    assert dados_0["pagina"] == 1
    assert len(dados_0["alteracoes"]) == 50


def test_rejeita_retrato_acima_de_50_mb(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "grande.xlsx",
            "impressao": "hg",
            "linhas": 1,
            "incluidos": 0,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    acima = 50 * 1024 * 1024 + 1
    res_header = s.client.open(
        f"/api/coletas/{cid}/retrato",
        method="PUT",
        headers={
            "Cookie": s.cookie,
            "X-Requested-With": "central",
        },
        environ_base={
            "CONTENT_LENGTH": str(acima),
            "wsgi.input": io.BytesIO(b"\x01"),
        },
    )
    assert res_header.status_code == 413

    # Stream sem Content-Length excedendo 50 MB
    res_stream = s.client.open(
        f"/api/coletas/{cid}/retrato",
        method="PUT",
        headers={"Cookie": s.cookie, "X-Requested-With": "central"},
        input_stream=io.BytesIO(b"\x00" * (51 * 1024 * 1024)),
        environ_base={"wsgi.input_terminated": True},
    )
    assert res_stream.status_code == 413


def test_nao_apaga_retrato_se_concluir_executar_antes_do_descartar(
    app_factory, monkeypatch
) -> None:
    app = app_factory()
    s = _SessaoHelper(app)
    s.criar_fonte_padrao("cpat")

    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "corrida.xlsx",
            "impressao": "h1",
            "linhas": 1,
            "incluidos": 1,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    s.req_bytes(f"/api/coletas/{cid}/retrato", "PUT", bytes([10, 20, 30]))
    s.req_json(
        f"/api/coletas/{cid}/alteracoes",
        "POST",
        {
            "alteracoes": [
                {
                    "chave": "PAT-1",
                    "busca": "1",
                    "tipo": "incluido",
                    "campo": None,
                    "antes": None,
                    "depois": None,
                }
            ]
        },
    )

    buscar_original = coletas_mod._buscar_coleta
    interceptou = False

    def buscar_com_corrida(cur, coleta_id):
        nonlocal interceptou
        res = buscar_original(cur, coleta_id)
        if not interceptou:
            interceptou = True
            res_concluir = s.req_json(f"/api/coletas/{cid}/concluir", "POST")
            assert res_concluir.status_code == 200
        return res

    monkeypatch.setattr(coletas_mod, "_buscar_coleta", buscar_com_corrida)
    res_descartar = s.req_json(f"/api/coletas/{cid}/descartar", "POST")
    assert res_descartar.status_code == 409

    monkeypatch.undo()
    assert s.req_json(f"/api/retratos/cpat/{cid}", "GET").status_code == 200
    dados_alts = s.req_json(f"/api/alteracoes?coleta={cid}", "GET").get_json()
    assert dados_alts["total"] == 1


def test_informa_campo_e_indice_ao_rejeitar_alteracao_invalida(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "inv.xlsx",
            "impressao": "h1",
            "linhas": 1,
            "incluidos": 0,
            "removidos": 0,
            "alterados": 1,
            "avisos": "",
        },
    ).get_json()["id"]

    res = s.req_json(
        f"/api/coletas/{cid}/alteracoes",
        "POST",
        {
            "alteracoes": [
                {
                    "chave": "PAT-1",
                    "busca": "1",
                    "tipo": "incluido",
                    "campo": None,
                    "antes": None,
                    "depois": None,
                },
                {
                    "chave": "PAT-2",
                    "busca": "2",
                    "tipo": "alterado",
                    "campo": "Descrição",
                    "antes": "x" * 4001,
                    "depois": "y",
                },
            ]
        },
    )
    assert res.status_code == 400
    erro = res.get_json()["erro"]
    assert "1" in erro
    assert "antes" in erro


def test_exporta_alteracoes_e_sinaliza_x_truncado(app_factory, test_db_url) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "exp.xlsx",
            "impressao": "h1",
            "linhas": 1,
            "incluidos": 20001,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    s.req_bytes(f"/api/coletas/{cid}/retrato", "PUT", bytes([1, 2]))

    with psycopg.connect(test_db_url, autocommit=False) as conn:
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO alteracao (coleta, fonte, chave, busca, tipo, campo, antes, depois) "
                "VALUES (%s, 'cpat', %s, %s, 'incluido', NULL, NULL, NULL)",
                [(cid, f"PAT-{i}", str(i)) for i in range(20001)],
            )
        conn.commit()

    assert s.req_json(f"/api/coletas/{cid}/concluir", "POST").status_code == 200

    res_exp = s.req_json(f"/api/alteracoes/exportar?coleta={cid}", "GET")
    assert res_exp.status_code == 200
    assert res_exp.headers.get("X-Truncado") == "1"
    dados = res_exp.get_json()
    assert len(dados["alteracoes"]) == 20000
    assert dados["truncado"] is True

    # Exatamente no limite não há corte nem aviso.
    from app import coletas
    limite = coletas.LIMITE_EXPORTACAO_ALTERACOES
    try:
        coletas.LIMITE_EXPORTACAO_ALTERACOES = 20001
        res = s.req_json(f"/api/alteracoes/exportar?coleta={cid}", "GET")
        assert "X-Truncado" not in res.headers and res.get_json()["truncado"] is False
    finally:
        coletas.LIMITE_EXPORTACAO_ALTERACOES = limite


def test_url_malformada_e_atualizacao_fonte_on_conflict(app_factory) -> None:
    s = _SessaoHelper(app_factory())

    res_malformada = s.req_json("/api/fontes/%E0%A4%A", "DELETE")
    assert res_malformada.status_code == 400

    s.criar_fonte_padrao("cpat")
    res_atualizar = s.req_json(
        "/api/fontes/cpat",
        "PUT",
        {
            "id": "cpat",
            "nome": "CPAT Atualizada",
            "abas": ["NovaAba"],
            "linhaCabecalho": 2,
            "colunas": {"patrimonio": ["Número"]},
        },
    )
    assert res_atualizar.status_code == 200

    estado = s.req_json("/api/estado", "GET").get_json()
    assert estado["fontes"][0]["nome"] == "CPAT Atualizada"
    assert estado["fontes"][0]["abas"] == ["NovaAba"]
    assert estado["fontes"][0]["linhaCabecalho"] == 2


def test_upload_grande_57_mil_itens(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    total_itens = 57000
    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "grande_57k.xlsx",
            "impressao": "hash57k",
            "linhas": total_itens,
            "incluidos": total_itens,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    retrato_gz = gzip.compress(
        json.dumps({"versao": 1, "itens": total_itens}).encode("utf-8")
    )
    assert (
        s.req_bytes(
            f"/api/coletas/{cid}/retrato",
            "PUT",
            retrato_gz,
            content_type="application/gzip",
        ).status_code
        == 200
    )

    for inicio in range(0, total_itens, 500):
        lote = [
            {
                "chave": f"PAT-{i}",
                "busca": str(i),
                "tipo": "incluido",
                "campo": None,
                "antes": None,
                "depois": None,
            }
            for i in range(inicio, min(inicio + 500, total_itens))
        ]
        res_lote = s.req_json(
            f"/api/coletas/{cid}/alteracoes", "POST", {"alteracoes": lote}
        )
        assert res_lote.status_code == 200
        assert res_lote.get_json() == {"inseridas": len(lote)}

    assert s.req_json(f"/api/coletas/{cid}/concluir", "POST").status_code == 200

    res_alt = s.req_json(f"/api/alteracoes?coleta={cid}", "GET")
    assert res_alt.status_code == 200
    assert res_alt.get_json()["total"] == total_itens


def test_concorrencia_concluir_duas_coletas_mesma_base(app_factory, test_db_url) -> None:
    import threading
    from concurrent.futures import ThreadPoolExecutor

    app = app_factory()
    s = _SessaoHelper(app)
    s.criar_fonte_padrao("cpat")

    ids: list[int] = []
    for idx in range(2):
        cid = s.req_json(
            "/api/coletas",
            "POST",
            {
                "fonte": "cpat",
                "base": None,
                "arquivoNome": f"inv_{idx}.xlsx",
                "impressao": f"hash_{idx}",
                "linhas": 10,
                "incluidos": 10,
                "removidos": 0,
                "alterados": 0,
                "avisos": "",
            },
        ).get_json()["id"]
        assert (
            s.req_bytes(
                f"/api/coletas/{cid}/retrato",
                "PUT",
                b"\x1f\x8b\x08\x00" + bytes([idx]),
                content_type="application/gzip",
            ).status_code
            == 200
        )
        ids.append(cid)

    barreira = threading.Barrier(2)

    def concluir(cid: int) -> int:
        helper = _SessaoHelper(app)
        barreira.wait(timeout=5)
        return helper.req_json(f"/api/coletas/{cid}/concluir", "POST").status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(concluir, ids))

    assert sorted(statuses) == [200, 409]

    with psycopg.connect(test_db_url) as conn:
        rows = conn.execute(
            "SELECT id, situacao FROM coleta WHERE fonte = 'cpat' ORDER BY id"
        ).fetchall()
    ok_rows = [r for r in rows if r[1] == "ok"]
    assert len(ok_rows) == 1


def test_poda_retratos_antigos_mantem_n_e_base(app_factory, test_db_url) -> None:
    app = app_factory(RETRATOS_MANTIDOS=2)
    s = _SessaoHelper(app)
    s.criar_fonte_padrao("cpat")

    base_id: int | None = None
    ids_ok: list[int] = []
    for i in range(4):
        cid = s.req_json(
            "/api/coletas",
            "POST",
            {
                "fonte": "cpat",
                "base": base_id,
                "arquivoNome": f"inv_{i}.xlsx",
                "impressao": f"hash_{i}",
                "linhas": 1,
                "incluidos": 1,
                "removidos": 0,
                "alterados": 0,
                "avisos": "",
            },
        ).get_json()["id"]
        assert (
            s.req_bytes(
                f"/api/coletas/{cid}/retrato",
                "PUT",
                b"\x1f\x8b\x08\x00" + bytes([i]),
                content_type="application/gzip",
            ).status_code
            == 200
        )
        assert s.req_json(f"/api/coletas/{cid}/concluir", "POST").status_code == 200
        ids_ok.append(cid)
        base_id = cid

    with psycopg.connect(test_db_url) as conn:
        restantes = [
            r[0]
            for r in conn.execute(
                "SELECT coleta FROM retrato WHERE fonte = 'cpat' ORDER BY coleta"
            ).fetchall()
        ]
    assert restantes == ids_ok[-2:]

    res_podado = s.req_json(f"/api/retratos/cpat/{ids_ok[0]}", "GET")
    assert res_podado.status_code == 404
    assert res_podado.get_json() == {"erro": "Retrato não encontrado."}

    res_atual = s.req_json(f"/api/retratos/cpat/{ids_ok[-1]}", "GET")
    assert res_atual.status_code == 200


def test_rejeita_nul_e_surrogates_em_fontes_coletas_e_alteracoes(app_factory) -> None:
    s = _SessaoHelper(app_factory())

    for payload_str in [
        '{"nome":"Fonte\\u0000X","abas":[],"linhaCabecalho":null,"colunas":{"patrimonio":["Num"]}}',
        '{"nome":"Fonte\\ud800X","abas":[],"linhaCabecalho":null,"colunas":{"patrimonio":["Num"]}}',
        '{"nome":"Fonte","abas":["Aba\\u0000"],"linhaCabecalho":null,"colunas":{"patrimonio":["Num"]}}',
        '{"nome":"Fonte","abas":[],"linhaCabecalho":null,"colunas":{"patrimonio":["Num\\ud800"]}}',
    ]:
        res = s.client.open(
            "/api/fontes/cpat",
            method="PUT",
            headers={
                "Cookie": s.cookie,
                "X-Requested-With": "central",
                "Content-Type": "application/json",
            },
            data=payload_str,
        )
        assert res.status_code == 400

    s.criar_fonte_padrao("cpat")

    for payload_coleta in [
        '{"fonte":"cpat","base":null,"arquivoNome":"a\\u0000.xlsx","impressao":"h","linhas":0,"incluidos":0,"removidos":0,"alterados":0,"avisos":""}',
        '{"fonte":"cpat","base":null,"arquivoNome":"a.xlsx","impressao":"h\\ud800","linhas":0,"incluidos":0,"removidos":0,"alterados":0,"avisos":""}',
        '{"fonte":"cpat","base":null,"arquivoNome":"a.xlsx","impressao":"h","linhas":0,"incluidos":0,"removidos":0,"alterados":0,"avisos":"av\\u0000"}',
    ]:
        res = s.client.open(
            "/api/coletas",
            method="POST",
            headers={
                "Cookie": s.cookie,
                "X-Requested-With": "central",
                "Content-Type": "application/json",
            },
            data=payload_coleta,
        )
        assert res.status_code == 400

    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "a.xlsx",
            "impressao": "h",
            "linhas": 1,
            "incluidos": 1,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    for payload_alt in [
        '{"alteracoes":[{"chave":"k\\u0000","busca":"b","tipo":"incluido","campo":null,"antes":null,"depois":null}]}',
        '{"alteracoes":[{"chave":"k","busca":"b","tipo":"alterado","campo":"c","antes":"\\ud800","depois":"d"}]}',
    ]:
        res = s.client.open(
            f"/api/coletas/{cid}/alteracoes",
            method="POST",
            headers={
                "Cookie": s.cookie,
                "X-Requested-With": "central",
                "Content-Type": "application/json",
            },
            data=payload_alt,
        )
        assert res.status_code == 400


def test_limite_8mb_em_fontes_e_alteracoes(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")

    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": "cpat",
            "base": None,
            "arquivoNome": "a.xlsx",
            "impressao": "h",
            "linhas": 1,
            "incluidos": 1,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]

    corpo_grande = b'{"x":"' + (b"a" * (8 * 1024 * 1024 + 10)) + b'"}'
    res_fonte = s.req_bytes(
        "/api/fontes/cpat", "PUT", corpo_grande, content_type="application/json"
    )
    assert res_fonte.status_code == 413

    res_alt = s.req_bytes(
        f"/api/coletas/{cid}/alteracoes",
        "POST",
        corpo_grande,
        content_type="application/json",
    )
    assert res_alt.status_code == 413


def _publicar(
    s: _SessaoHelper, fonte: str, base: int | None, arquivo: str, substitui: int | None = None
) -> int:
    cid = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": fonte,
            "base": base,
            "substitui": substitui,
            "arquivoNome": arquivo,
            "impressao": f"h-{arquivo}",
            "linhas": 1,
            "incluidos": 1,
            "removidos": 0,
            "alterados": 0,
            "avisos": "",
        },
    ).get_json()["id"]
    s.req_bytes(f"/api/coletas/{cid}/retrato", "PUT", bytes([1, 2, 3]))
    s.req_json(
        f"/api/coletas/{cid}/alteracoes",
        "POST",
        {
            "alteracoes": [
                {"chave": "100", "busca": "100", "tipo": "incluido",
                 "campo": None, "antes": None, "depois": None}
            ]
        },
    )
    assert s.req_json(f"/api/coletas/{cid}/concluir", "POST").status_code == 200
    return cid


def test_apaga_coleta_mais_recente_e_devolve_anterior_como_atual(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")
    primeira = _publicar(s, "cpat", None, "a.xlsx")
    segunda = _publicar(s, "cpat", primeira, "b.xlsx")

    assert s.req_json(f"/api/coletas/{primeira}", "DELETE").status_code == 409

    assert s.req_json(f"/api/coletas/{segunda}", "DELETE").status_code == 200
    assert s.req_json(f"/api/retratos/cpat/{segunda}", "GET").status_code == 404
    assert s.req_json(f"/api/retratos/cpat/{primeira}", "GET").status_code == 200

    estado = s.req_json("/api/estado", "GET").get_json()
    atual = next(f for f in estado["fontes"] if f["id"] == "cpat")["atual"]
    assert atual["id"] == primeira

    coletas = s.req_json("/api/coletas", "GET").get_json()["coletas"]
    assert [c["id"] for c in coletas] == [primeira]
    alt = s.req_json(f"/api/alteracoes?coleta={segunda}", "GET").get_json()
    assert alt["total"] == 0

    assert s.req_json(f"/api/coletas/{segunda}", "DELETE").status_code == 404
    _publicar(s, "cpat", primeira, "c.xlsx")


def test_apagar_unica_coleta_deixa_fonte_sem_dados(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")
    unica = _publicar(s, "cpat", None, "errada.csv")

    pendente = s.req_json(
        "/api/coletas",
        "POST",
        {"fonte": "cpat", "base": unica, "arquivoNome": "p.xlsx", "impressao": "hp",
         "linhas": 1, "incluidos": 0, "removidos": 0, "alterados": 0, "avisos": ""},
    ).get_json()["id"]

    assert s.req_json(f"/api/coletas/{unica}", "DELETE").status_code == 200
    estado = s.req_json("/api/estado", "GET").get_json()
    assert next(f for f in estado["fontes"] if f["id"] == "cpat")["atual"] is None

    coletas = s.req_json("/api/coletas", "GET").get_json()["coletas"]
    assert [(c["id"], c["situacao"]) for c in coletas] == [(pendente, "descartada")]
    assert s.req_json("/api/coletas/abc", "DELETE").status_code == 400


def test_substitui_coleta_mais_recente_e_apaga_a_antiga(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")
    primeira = _publicar(s, "cpat", None, "a.xlsx")
    segunda = _publicar(s, "cpat", primeira, "b.xlsx")

    corpo = {"fonte": "cpat", "arquivoNome": "x.xlsx", "impressao": "hx", "linhas": 1,
             "incluidos": 0, "removidos": 0, "alterados": 0, "avisos": ""}
    # Só a mais recente pode ser substituída, e a base tem de ser a anterior a ela.
    assert s.req_json("/api/coletas", "POST", {**corpo, "base": None, "substitui": primeira}).status_code == 409
    assert s.req_json("/api/coletas", "POST", {**corpo, "base": segunda, "substitui": segunda}).status_code == 409

    nova = _publicar(s, "cpat", primeira, "b-corrigida.xlsx", substitui=segunda)

    estado = s.req_json("/api/estado", "GET").get_json()
    atual = next(f for f in estado["fontes"] if f["id"] == "cpat")["atual"]
    assert atual["id"] == nova and atual["base"] == primeira
    coletas = s.req_json("/api/coletas", "GET").get_json()["coletas"]
    assert [c["id"] for c in coletas] == [nova, primeira]
    assert s.req_json(f"/api/retratos/cpat/{segunda}", "GET").status_code == 404
    assert s.req_json(f"/api/alteracoes?coleta={segunda}", "GET").get_json()["total"] == 0
    assert s.req_json(f"/api/alteracoes?coleta={nova}", "GET").get_json()["total"] == 1


def test_substitui_unica_coleta_e_conflito_com_outra_publicacao(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    s.criar_fonte_padrao("cpat")
    unica = _publicar(s, "cpat", None, "a.xlsx")
    nova = _publicar(s, "cpat", None, "a2.xlsx", substitui=unica)
    coletas = s.req_json("/api/coletas", "GET").get_json()["coletas"]
    assert [c["id"] for c in coletas] == [nova]

    pendente = s.req_json("/api/coletas", "POST", {
        "fonte": "cpat", "base": None, "substitui": nova, "arquivoNome": "z.xlsx",
        "impressao": "hz", "linhas": 1, "incluidos": 0, "removidos": 0, "alterados": 0,
        "avisos": "",
    }).get_json()["id"]
    s.req_bytes(f"/api/coletas/{pendente}/retrato", "PUT", bytes([1]))
    _publicar(s, "cpat", nova, "outra.xlsx")
    assert s.req_json(f"/api/coletas/{pendente}/concluir", "POST").status_code == 409
