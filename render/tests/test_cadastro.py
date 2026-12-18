"""Testes da API do cadastro contra PostgreSQL real."""

from __future__ import annotations

from urllib.parse import quote

import psycopg
from app import cadastro

from .test_api import _SessaoHelper


def _publicar_coleta(s, fonte="cpat", base=None):
    if base is None:
        s.criar_fonte_padrao(fonte)
    resposta = s.req_json(
        "/api/coletas",
        "POST",
        {
            "fonte": fonte, "base": base, "arquivoNome": f"{fonte}.xlsx",
            "impressao": f"{fonte}-{base}", "linhas": 1,
            "incluidos": 1, "removidos": 0, "alterados": 0,
        },
    )
    assert resposta.status_code == 201
    coleta = resposta.get_json()["id"]
    assert s.req_bytes(f"/api/coletas/{coleta}/retrato", "PUT", b"retrato").status_code == 200
    assert s.req_json(f"/api/coletas/{coleta}/concluir", "POST").status_code == 200
    return coleta


def _bem(numero, **dados):
    return {
        "numero": numero, "patrimonio": numero, "campos": {"descricao": "Quadro"},
        "conta": None, "acervo": False, "dados": {"Descrição": "Quadro"},
        "complementos": {}, "textoBusca": f"{numero} quadro", "linha": 2,
        **dados,
    }


def _vago(numero):
    return {"numero": numero, "patrimonio": numero, "linha": 3}


def _ocorrencia(numero=None, **dados):
    return {
        "numero": numero, "patrimonio": numero or "", "tipo": "repetido" if numero else "sem_numero",
        "fonte": "cpat", "linha": 9, "descricao": "Linha rejeitada.",
        "dados": {"Descrição": "Quadro"},
        **dados,
    }


def _corpo_carga(coleta, *, bens=0, vagos=0, ocorrencias=0, complementar=None):
    return {
        "fontePrincipal": "cpat", "coletaPrincipal": coleta,
        "complementares": [{"fonte": "ahar", "coleta": complementar}] if complementar else [],
        "bens": bens, "vagos": vagos, "ocorrencias": ocorrencias,
    }


def _criar_carga(s, coleta, **opcoes):
    resposta = s.req_json("/api/cargas", "POST", _corpo_carga(coleta, **opcoes))
    assert resposta.status_code == 201
    return resposta.get_json()["id"]


def _enviar_itens(s, carga, *, bens=(), vagos=()):
    resposta = s.req_json(f"/api/cargas/{carga}/itens", "POST", {"bens": bens, "vagos": vagos})
    assert resposta.status_code == 200
    assert resposta.get_json() == {"inseridos": len(bens) + len(vagos)}


def _enviar_ocorrencias(s, carga, *ocorrencias):
    resposta = s.req_json(f"/api/cargas/{carga}/ocorrencias", "POST", {"ocorrencias": ocorrencias})
    assert resposta.status_code == 200
    assert resposta.get_json() == {"inseridas": len(ocorrencias)}


def _concluir(s, carga):
    resposta = s.req_json(f"/api/cargas/{carga}/concluir", "POST")
    assert resposta.status_code == 200
    return resposta.get_json()


def _consultar(s, caminho):
    resposta = s.req_json(caminho, "GET")
    assert resposta.status_code == 200
    return resposta.get_json()


def test_fluxo_em_lotes_e_resumo(app_factory, test_db_url) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    complementar = _publicar_coleta(s, "ahar")
    carga = _criar_carga(s, coleta, bens=2, vagos=1, ocorrencias=2, complementar=complementar)
    _enviar_itens(s, carga, bens=[_bem("2")])
    _enviar_itens(s, carga, bens=[_bem("10", acervo=True)], vagos=[_vago("3")])
    sem_numero = _ocorrencia()
    rejeitada = _ocorrencia("58", fonte="ahar", tipo="ausente_principal")
    _enviar_ocorrencias(s, carga, sem_numero)
    _enviar_ocorrencias(s, carga, rejeitada)
    assert _consultar(s, f"/api/ocorrencias?carga={carga}")["ocorrencias"] == []
    assert _consultar(s, "/api/cadastro/resumo") == {
        "bens": 0, "acervo": 0, "presentes": 0, "ausentes": 0, "vagos": 0,
        "ocorrencias": 0, "ultimaCarga": None,
    }
    concluida = _concluir(s, carga)
    assert concluida == {
        "id": carga, "criadaEm": concluida["criadaEm"], "concluidaEm": concluida["concluidaEm"],
        "situacao": "ok", "fontePrincipal": "cpat", "coletaPrincipal": coleta,
        "complementares": [{"fonte": "ahar", "coleta": complementar}],
        "bens": 2, "vagos": 1, "ocorrencias": 2,
        "incluidos": 2, "alterados": 0, "ausentes": 0, "reaparecidos": 0,
    }
    assert concluida["criadaEm"].endswith("Z") and concluida["concluidaEm"].endswith("Z")
    assert _consultar(s, "/api/cargas") == {"cargas": [concluida]}
    assert _consultar(s, "/api/cadastro/resumo") == {
        "bens": 2, "acervo": 1, "presentes": 2, "ausentes": 0, "vagos": 1,
        "ocorrencias": 2, "ultimaCarga": concluida,
    }
    ficha = _consultar(s, "/api/bens/0002.00")
    assert ficha["bem"]["numero"] == "2"
    assert ficha["bem"]["campos"] == {"descricao": "Quadro"}
    evento = ficha["eventos"][0]
    assert evento == {
        "id": evento["id"], "carga": carga, "tipo": "incluido", "campo": None,
        "antes": None, "depois": None, "momento": evento["momento"],
    }
    assert ficha["ocorrencias"] == []
    assert _consultar(s, "/api/bens/3") == {
        "bem": None, "vago": True, "eventos": [], "ocorrencias": [],
    }
    ficha_rejeitada = _consultar(s, "/api/bens/58")
    assert ficha_rejeitada["bem"] is None and ficha_rejeitada["vago"] is False
    assert ficha_rejeitada["ocorrencias"] == [
        {**rejeitada, "id": ficha_rejeitada["ocorrencias"][0]["id"], "carga": carga},
    ]
    assert s.req_json("/api/bens/404", "GET").status_code == 404
    with psycopg.connect(test_db_url) as conn:
        assert conn.execute("SELECT count(*) FROM carga_item").fetchone() == (0,)


def test_alteracoes_ausencia_reaparecimento_e_historico_completo(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    complementar = _publicar_coleta(s, "ahar")
    colunas = {f"Coluna {i}": "Valor anterior" for i in range(23)}
    inicial = _bem(
        "1", campos={"descricao": "Quadro", "unidade": "CGPH"}, conta="123", acervo=True,
        dados={**colunas, "Removida": "Valor"},
        complementos={"ahar": {"Alterada": "Antes", "Removida": "Valor"}, "outra-fonte": {"Cor": "Azul"}},
    )
    primeira = _criar_carga(s, coleta, bens=3, vagos=1, complementar=complementar)
    _enviar_itens(s, primeira, bens=[inicial, _bem("2"), _bem("3")], vagos=[_vago("4")])
    _concluir(s, primeira)
    cadastro_inicial = _consultar(s, "/api/bens/1")["bem"]

    coleta_atual = _publicar_coleta(s, base=coleta)
    segunda = _criar_carga(s, coleta_atual, bens=2, vagos=1, complementar=complementar)
    atual = _bem(
        "1", campos={"descricao": "Pintura", "situacao": "Ativo"},
        dados={**dict.fromkeys(colunas, "Valor novo"), "Nova": "Valor"},
        complementos={"ahar": {"Alterada": "Depois", "Nova": "Valor"}, "nova-fonte": {"Cor": "Verde"}},
    )
    _enviar_itens(s, segunda, bens=[atual, _bem("4")], vagos=[_vago("3")])
    resultado = _concluir(s, segunda)
    assert [resultado[c] for c in ("incluidos", "alterados", "ausentes", "reaparecidos")] == [1, 1, 2, 0]

    ficha = _consultar(s, "/api/bens/1")
    historico = ficha["eventos"]
    assert len(historico) == 36
    assert [e["id"] for e in historico] == sorted((e["id"] for e in historico), reverse=True)
    assert historico[-1]["tipo"] == "incluido" and historico[-1]["carga"] == primeira
    assert all(e["tipo"] == "alterado" and e["carga"] == segunda for e in historico[:-1])
    assert {e["campo"]: (e["antes"], e["depois"]) for e in historico[:-1]} == {
        **{f"dados:{chave}": ("Valor anterior", "Valor novo") for chave in colunas},
        "descricao": ("Quadro", "Pintura"),
        "unidade": ("CGPH", None),
        "situacao": (None, "Ativo"),
        "conta": ("123", None),
        "acervo": ("true", "false"),
        "dados:Removida": ("Valor", None),
        "dados:Nova": (None, "Valor"),
        "ahar:Alterada": ("Antes", "Depois"),
        "ahar:Removida": ("Valor", None),
        "ahar:Nova": (None, "Valor"),
        "outra-fonte:Cor": ("Azul", None),
        "nova-fonte:Cor": (None, "Verde"),
    }
    assert ficha["bem"]["criadoEm"] == cadastro_inicial["criadoEm"]
    assert ficha["bem"]["atualizadoEm"] == resultado["concluidaEm"]
    assert ficha["bem"]["campos"] == {"descricao": "Pintura", "situacao": "Ativo"}
    assert ficha["bem"]["complementos"] == atual["complementos"]
    assert not _consultar(s, "/api/bens/2")["bem"]["presente"]
    ficha_vaga = _consultar(s, "/api/bens/3")
    # RN80: o bem que virou VAGO continua visível, como ausente.
    assert ficha_vaga["vago"] and not ficha_vaga["bem"]["presente"]
    assert [e["tipo"] for e in ficha_vaga["eventos"]] == ["ausente", "incluido"]
    assert not _consultar(s, "/api/bens/4")["vago"]

    terceira = _criar_carga(s, coleta_atual, bens=4, complementar=complementar)
    _enviar_itens(s, terceira, bens=[atual, _bem("2"), _bem("3"), _bem("4")])
    resultado = _concluir(s, terceira)
    assert [resultado[c] for c in ("incluidos", "alterados", "ausentes", "reaparecidos")] == [0, 0, 0, 2]
    assert _consultar(s, "/api/bens/1") == ficha
    for numero in ("2", "3"):
        ficha = _consultar(s, f"/api/bens/{numero}")
        assert ficha["bem"]["presente"] and not ficha["vago"]
        assert [e["tipo"] for e in ficha["eventos"]] == ["reaparecido", "ausente", "incluido"]


def test_conflito_quando_coleta_de_qualquer_fonte_deixa_de_ser_atual(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    complementar = _publicar_coleta(s, "ahar")
    carga = _criar_carga(s, coleta, complementar=complementar)
    atual = _publicar_coleta(s, "ahar", base=complementar)

    assert s.req_json("/api/cargas", "POST", _corpo_carga(coleta, complementar=complementar)).status_code == 409
    assert s.req_json(f"/api/cargas/{carga}/concluir", "POST").status_code == 409
    outra = _criar_carga(s, coleta, complementar=atual)
    _publicar_coleta(s, base=coleta)
    assert s.req_json(f"/api/cargas/{outra}/concluir", "POST").status_code == 409
    assert s.req_json("/api/cargas", "POST", _corpo_carga(coleta, complementar=atual)).status_code == 409
    assert [c["situacao"] for c in _consultar(s, "/api/cargas")["cargas"]] == ["pendente", "pendente"]


def test_contagens_divergentes_e_descarte_manual_e_por_prazo(app_factory, test_db_url) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    carga = _criar_carga(s, coleta, bens=1, vagos=1, ocorrencias=1)
    acao = f"/api/cargas/{carga}"
    assert s.req_json(f"{acao}/concluir", "POST").status_code == 400
    _enviar_itens(s, carga, bens=[_bem("1")])
    assert s.req_json(f"{acao}/concluir", "POST").status_code == 400
    _enviar_itens(s, carga, vagos=[_vago("2")])
    assert s.req_json(f"{acao}/concluir", "POST").status_code == 400
    _enviar_ocorrencias(s, carga, _ocorrencia())
    assert _concluir(s, carga)["incluidos"] == 1
    assert s.req_json(f"{acao}/descartar", "POST").status_code == 409

    manual = _criar_carga(s, coleta, bens=1, ocorrencias=1)
    vencida = _criar_carga(s, coleta, bens=1, ocorrencias=1)
    for carga_id in (manual, vencida):
        _enviar_itens(s, carga_id, bens=[_bem("3")])
        _enviar_ocorrencias(s, carga_id, _ocorrencia("9"))
    assert s.req_json(f"/api/cargas/{manual}/descartar", "POST").get_json() == {"ok": True}
    assert s.req_json(f"/api/cargas/{manual}/concluir", "POST").status_code == 409
    assert s.req_json(
        f"/api/cargas/{manual}/itens", "POST", {"bens": [], "vagos": []},
    ).status_code == 409
    assert s.req_json(
        f"/api/cargas/{manual}/ocorrencias", "POST", {"ocorrencias": []},
    ).status_code == 409

    with psycopg.connect(test_db_url) as conn:
        conn.execute("UPDATE carga SET criada_em = now() - interval '25 hours' WHERE id = %s", (vencida,))
    nova = _criar_carga(s, coleta)
    with psycopg.connect(test_db_url) as conn:
        assert conn.execute("SELECT count(*) FROM carga_item").fetchone() == (0,)
        assert conn.execute("SELECT DISTINCT carga FROM ocorrencia").fetchall() == [(carga,)]
    historico = _consultar(s, "/api/cargas")["cargas"]
    assert [(c["id"], c["situacao"]) for c in historico] == [
        (nova, "pendente"), (vencida, "descartada"), (manual, "descartada"), (carga, "ok"),
    ]
    assert s.req_json("/api/bens/9", "GET").status_code == 404


def test_cadastro_filtros_busca_ordenacao_e_paginacao(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    bens = [
        _bem("2", acervo=True, textoBusca="pintura oleo sobre tela"),
        _bem("10", acervo=True, textoBusca="pintura escultura madeira",
             complementos={"ahar": {"Conservação": "Boa"}}),
        _bem("12", textoBusca="relatorio antigo"),
        _bem("cgph-a/9", patrimonio="CGPH-Á/9", textoBusca="gravura"),
        *[_bem(str(i)) for i in range(100, 150)],
    ]
    inicial = _criar_carga(s, coleta, bens=len(bens) + 1, vagos=2)
    _enviar_itens(s, inicial, bens=[*bens, _bem("99")], vagos=[_vago("92"), _vago("9")])
    _concluir(s, inicial)
    atual = _criar_carga(s, coleta, bens=len(bens))
    _enviar_itens(s, atual, bens=bens)
    _concluir(s, atual)

    primeira = _consultar(s, "/api/cadastro")
    assert {k: v for k, v in primeira.items() if k != "bens"} == {
        "total": 55, "pagina": 1, "totalPaginas": 2,
    }
    assert len(primeira["bens"]) == 50
    assert [b["numero"] for b in primeira["bens"][:4]] == ["2", "10", "12", "99"]
    ultima = _consultar(s, "/api/cadastro?pagina=100")
    assert len(ultima["bens"]) == 5 and ultima["pagina"] == 2

    def numeros(parametros):
        return [b["numero"] for b in _consultar(s, f"/api/cadastro?{parametros}")["bens"]]

    assert numeros("filtro=acervo") == ["2", "10"]
    assert numeros("filtro=acervo_sem_complemento") == ["2"]
    assert numeros("filtro=ausentes") == ["99"]
    assert numeros("filtro=vagos") == ["9", "92"]
    assert numeros("filtro=vagos&q=0009.0") == ["9"]
    assert numeros("filtro=acervo&q=" + quote("TÉLA  Óleo!")) == ["2"]
    assert numeros("q=pintura+madeira") == ["10"]
    assert numeros("q=pintura+relatorio") == []
    assert numeros("q=00012.00") == ["12"]
    assert numeros("q=" + quote(" CGPH-Á/9 ")) == ["cgph-a/9"]
    assert numeros("q=" + quote("%_")) == []
    assert _consultar(s, "/api/bens/" + quote("CGPH-Á/9", safe=""))["bem"]["numero"] == "cgph-a/9"


def test_busca_bens_trata_simbolos_como_separadores(app_factory) -> None:
    assert cadastro._escapar_like(r"100%_a\b") == r"100\%\_a\\b"
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    descricoes = ["Carga 1000", "Mesa sala 1", "Armario"]
    bens = [
        _bem(
            str(numero), campos={"descricao": descricao}, dados={"Descrição": descricao},
            textoBusca=cadastro._sem_acento(descricao),
        )
        for numero, descricao in enumerate(descricoes, start=1)
    ]
    carga = _criar_carga(s, coleta, bens=len(bens))
    _enviar_itens(s, carga, bens=bens)
    _concluir(s, carga)

    # Como na busca do navegador, "%" e "_" viram espaço na normalização e nunca chegam como curinga.
    for busca, esperado in [("100%", ["1"]), ("sala_1", ["2"]), ("%", []), ("_", [])]:
        resposta = _consultar(s, "/api/cadastro?q=" + quote(busca))
        assert [bem["numero"] for bem in resposta["bens"]] == esperado, busca


def test_ocorrencias_filtros_paginacao_e_exportacao(app_factory, monkeypatch) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    complementar = _publicar_coleta(s, "ahar")
    anterior = _criar_carga(s, coleta, ocorrencias=1)
    _enviar_ocorrencias(s, anterior, _ocorrencia("9"))
    _concluir(s, anterior)

    carga = _criar_carga(s, coleta, ocorrencias=54, complementar=complementar)
    coincidencias = [
        _ocorrencia(str(i), tipo="ausente_principal", fonte="ahar", linha=i)
        for i in range(1, 52)
    ]
    _enviar_ocorrencias(s, carga, *coincidencias[:50])
    _enviar_ocorrencias(
        s, carga, coincidencias[50], _ocorrencia("55", fonte="ahar"), _ocorrencia("56"), _ocorrencia(),
    )
    _concluir(s, carga)
    posterior = _criar_carga(s, coleta, ocorrencias=1)
    _enviar_ocorrencias(s, posterior, _ocorrencia("60"))
    assert _consultar(s, "/api/cadastro/resumo")["ocorrencias"] == 54
    assert _consultar(s, "/api/ocorrencias")["total"] == 54
    assert _consultar(s, "/api/ocorrencias?tipo=repetido")["total"] == 2
    assert _consultar(s, "/api/ocorrencias?fonte=ahar")["total"] == 52
    assert _consultar(s, f"/api/ocorrencias?carga={anterior}")["total"] == 1
    assert _consultar(s, f"/api/ocorrencias?carga={posterior}")["total"] == 0

    filtros = f"carga={carga}&tipo=ausente_principal&fonte=ahar"
    pagina1 = _consultar(s, f"/api/ocorrencias?{filtros}")
    assert {k: v for k, v in pagina1.items() if k != "ocorrencias"} == {
        "total": 51, "pagina": 1, "totalPaginas": 2,
    }
    assert len(pagina1["ocorrencias"]) == 50
    pagina2 = _consultar(s, f"/api/ocorrencias?{filtros}&pagina=2")
    assert len(pagina2["ocorrencias"]) == 1 and pagina2["pagina"] == 2
    caminho = f"/api/ocorrencias/exportar?{filtros}"
    resposta = s.req_json(caminho, "GET")
    assert resposta.status_code == 200
    assert "X-Truncado" not in resposta.headers
    assert resposta.get_json()["truncado"] is False
    exportadas = resposta.get_json()["ocorrencias"]
    assert exportadas == pagina1["ocorrencias"] + pagina2["ocorrencias"]
    assert exportadas == [
        {**esperada, "id": obtida["id"], "carga": carga}
        for esperada, obtida in zip(coincidencias, exportadas, strict=True)
    ]

    monkeypatch.setattr(cadastro, "LIMITE_EXPORTACAO_OCORRENCIAS", 1)
    resposta = s.req_json(caminho, "GET")
    assert resposta.status_code == 200
    assert resposta.headers["X-Truncado"] == "1"
    assert resposta.get_json() == {"ocorrencias": exportadas[:1], "truncado": True}


def test_protecoes_ids_lotes_e_repetidos(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    for caminho in (
        "/api/cargas", "/api/cadastro", "/api/cadastro/resumo", "/api/bens/1",
        "/api/ocorrencias", "/api/ocorrencias/exportar",
    ):
        assert s.client.get(caminho).status_code != 401  # consulta aberta
    for caminho in (
        "/api/cargas", "/api/cargas/1/itens", "/api/cargas/1/ocorrencias",
        "/api/cargas/1/concluir", "/api/cargas/1/descartar",
    ):
        assert s.client.post(caminho, headers={"Cookie": s.cookie}).status_code == 403
        assert s.client.post(caminho, headers={"X-Requested-With": "central"}).status_code == 401

    assert s.req_json("/api/cargas/0/concluir", "POST").status_code == 400
    assert s.req_json("/api/cargas/42/concluir", "POST").status_code == 404
    assert s.req_json("/api/cadastro?filtro=xyz", "GET").status_code == 400
    assert s.req_json("/api/cadastro?q=%00", "GET").status_code == 400
    for parametro in ("carga=-1", "fonte=CPAT", "tipo=alterado"):
        assert s.req_json(f"/api/ocorrencias?{parametro}", "GET").status_code == 400

    coleta = _publicar_coleta(s)
    assert s.req_json("/api/cargas", "POST", _corpo_carga(coleta, bens=True)).status_code == 400
    carga = _criar_carga(s, coleta, bens=1)
    itens = f"/api/cargas/{carga}/itens"
    ocorrencias = f"/api/cargas/{carga}/ocorrencias"
    assert s.req_json(itens, "POST", {"bens": [_bem("1")] * 1000, "vagos": [_vago("2")]}).status_code == 400
    assert s.req_json(ocorrencias, "POST", {"ocorrencias": [_ocorrencia()] * 1001}).status_code == 400
    assert s.req_json(itens, "POST", {"bens": [_bem("1", dados={"A": "\x00"})], "vagos": []}).status_code == 400
    assert s.req_json(itens, "POST", {"bens": [_bem("1")], "vagos": [_vago("1")]}).status_code == 400
    _enviar_itens(s, carga, bens=[_bem("/a/2")])
    assert _concluir(s, carga)["incluidos"] == 1
    assert _consultar(s, "/api/bens/%2Fa%2F2")["bem"]["numero"] == "/a/2"


def test_mudanca_so_de_linha_nao_conta_como_atualizacao(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    primeira = _criar_carga(s, coleta, bens=1)
    _enviar_itens(s, primeira, bens=[_bem("1", linha=2)])
    _concluir(s, primeira)
    antes = _consultar(s, "/api/bens/1")["bem"]["atualizadoEm"]

    coleta_atual = _publicar_coleta(s, base=coleta)
    segunda = _criar_carga(s, coleta_atual, bens=1)
    _enviar_itens(s, segunda, bens=[_bem("1", linha=50)])
    resultado = _concluir(s, segunda)

    assert resultado["alterados"] == 0
    ficha = _consultar(s, "/api/bens/1")
    assert ficha["bem"]["atualizadoEm"] == antes
    assert [e["tipo"] for e in ficha["eventos"]] == ["incluido"]


def test_bem_que_vira_vago_fica_ausente_com_ocorrencia(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    primeira = _criar_carga(s, coleta, bens=2)
    _enviar_itens(s, primeira, bens=[_bem("1"), _bem("2")])
    _concluir(s, primeira)

    coleta_atual = _publicar_coleta(s, base=coleta)
    segunda = _criar_carga(s, coleta_atual, bens=1, vagos=1)
    _enviar_itens(s, segunda, bens=[_bem("1")], vagos=[_vago("2")])
    resultado = _concluir(s, segunda)

    assert resultado["ausentes"] == 1
    assert resultado["ocorrencias"] == 1
    ficha = _consultar(s, "/api/bens/2")
    assert ficha["vago"] is True
    assert ficha["bem"] is not None and ficha["bem"]["presente"] is False
    assert [o["tipo"] for o in ficha["ocorrencias"]] == ["vago_cadastrado"]
    assert [e["tipo"] for e in ficha["eventos"]] == ["ausente", "incluido"]


def test_bem_com_numero_repetido_continua_presente(app_factory) -> None:
    s = _SessaoHelper(app_factory())
    coleta = _publicar_coleta(s)
    primeira = _criar_carga(s, coleta, bens=2)
    _enviar_itens(s, primeira, bens=[_bem("1"), _bem("2")])
    _concluir(s, primeira)

    coleta_atual = _publicar_coleta(s, base=coleta)
    segunda = _criar_carga(s, coleta_atual, bens=1, ocorrencias=2)
    _enviar_itens(s, segunda, bens=[_bem("1")])
    _enviar_ocorrencias(s, segunda, _ocorrencia("2", linha=3), _ocorrencia("2", linha=4))
    resultado = _concluir(s, segunda)

    assert resultado["ausentes"] == 0
    assert resultado["ocorrencias"] == 3
    ficha = _consultar(s, "/api/bens/2")
    assert ficha["bem"]["presente"] is True
    assert ficha["bem"]["campos"]["descricao"] == "Quadro"
    assert sorted(o["tipo"] for o in ficha["ocorrencias"]) == ["repetido", "repetido", "repetido_cadastrado"]
    filtradas = _consultar(s, "/api/ocorrencias?tipo=repetido_cadastrado")["ocorrencias"]
    assert [(o["numero"], o["linha"]) for o in filtradas] == [("2", 3)]
