"""Testes de autenticação, segurança, SPA fallback e cabeçalhos (portados de autenticacao.test.ts)."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import time

from app.autenticacao import criar_cookie_sessao

SENHA_TESTE = "segredo-super-forte"
SEGREDO_TESTE = "chave-hmac-teste-1234567890"


def _headers(
    *,
    cookie: str | None = None,
    ip: str | None = None,
    x_requested_with: str | None = "central",
    content_type: str | None = None,
) -> dict[str, str]:
    h: dict[str, str] = {}
    if content_type:
        h["Content-Type"] = content_type
    if cookie:
        h["Cookie"] = cookie
    if ip:
        h["X-Forwarded-For"] = ip
    if x_requested_with is not None:
        h["X-Requested-With"] = x_requested_with
    return h


def test_exige_sessao_nas_rotas_protegidas(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    # Consulta aberta: ler não exige senha, e o estado informa que não há sessão.
    res = client.get("/api/estado")
    assert res.status_code == 200
    assert res.get_json()["autenticado"] is False

    # Alterar dados continua exigindo sessão.
    res = client.delete("/api/coletas/1", headers={"X-Requested-With": "central"})
    assert res.status_code == 401
    assert res.get_json() == {"erro": "Sessão inválida ou expirada."}


def test_saude_sem_autenticacao(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    res = client.get("/api/saude")
    assert res.status_code == 200
    assert res.get_json() == {"ok": True}


def test_exige_x_requested_with_em_metodos_mutaveis(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    res = client.post(
        "/api/login",
        data=json.dumps({"senha": SENHA_TESTE}),
        headers=_headers(x_requested_with=None, content_type="application/json"),
    )
    assert res.status_code == 403


def test_recusa_login_quando_senha_env_vazia(app_factory) -> None:
    app = app_factory(SENHA="", SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    res = client.post(
        "/api/login",
        data=json.dumps({"senha": ""}),
        headers=_headers(content_type="application/json"),
    )
    assert res.status_code == 500


def test_login_emite_cookie_seguro_e_permite_acesso(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    res_login = client.post(
        "/api/login",
        data=json.dumps({"senha": SENHA_TESTE}),
        headers=_headers(ip="203.0.113.10", content_type="application/json"),
    )
    assert res_login.status_code == 200
    set_cookie = res_login.headers.get("Set-Cookie", "")
    assert "sessao=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "Secure" in set_cookie
    assert "SameSite=Strict" in set_cookie
    assert "Max-Age=43200" in set_cookie

    cookie = set_cookie.split(";")[0]
    res_estado = client.get("/api/estado", headers={"Cookie": cookie})
    assert res_estado.status_code == 200
    assert res_estado.get_json() == {"fontes": [], "autenticado": True}


def test_bloqueia_apos_5_tentativas_do_mesmo_ip(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    for _ in range(5):
        res = client.post(
            "/api/login",
            data=json.dumps({"senha": "errada"}),
            headers=_headers(ip="198.51.100.7", content_type="application/json"),
        )
        assert res.status_code == 401

    bloqueada = client.post(
        "/api/login",
        data=json.dumps({"senha": SENHA_TESTE}),
        headers=_headers(ip="198.51.100.7", content_type="application/json"),
    )
    assert bloqueada.status_code == 429

    outro_ip = client.post(
        "/api/login",
        data=json.dumps({"senha": SENHA_TESTE}),
        headers=_headers(ip="198.51.100.8", content_type="application/json"),
    )
    assert outro_ip.status_code == 200


def test_rejeita_sessao_expirada_ou_adulterada(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()
    agora = int(time.time())

    cookie_expirado = criar_cookie_sessao(SEGREDO_TESTE, agora - 50000).split(";")[0]
    # Com sessão inválida a consulta continua aberta, mas sem permissão para alterar.
    res_expirado = client.get("/api/estado", headers={"Cookie": cookie_expirado})
    assert res_expirado.get_json()["autenticado"] is False
    res_expirado = client.delete(
        "/api/coletas/1", headers={"Cookie": cookie_expirado, "X-Requested-With": "central"}
    )
    assert res_expirado.status_code == 401

    cookie_valido = criar_cookie_sessao(SEGREDO_TESTE, agora).split(";")[0]
    expira, hmac_hex = cookie_valido.replace("sessao=", "", 1).split(".")
    hmac_adulterado = ("1" if hmac_hex.startswith("0") else "0") + hmac_hex[1:]
    res_adulterado = client.delete(
        "/api/coletas/1",
        headers={"Cookie": f"sessao={expira}.{hmac_adulterado}", "X-Requested-With": "central"},
    )
    assert res_adulterado.status_code == 401


def test_apaga_cookie_no_logout(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    res = client.post("/api/logout", headers=_headers())
    assert res.status_code == 200
    set_cookie = res.headers.get("Set-Cookie", "")
    assert "sessao=;" in set_cookie
    assert "Max-Age=0" in set_cookie


def test_404_json_api_e_spa_fallback_com_cabecalhos(app_factory, tmp_path) -> None:
    (tmp_path / "index.html").write_text("<html><body>SPA</body></html>", encoding="utf-8")
    (tmp_path / "estilo.css").write_text("body { color: #000; }", encoding="utf-8")

    app = app_factory(
        SENHA=SENHA_TESTE,
        SEGREDO_SESSAO=SEGREDO_TESTE,
        DIR_PUBLICO=str(tmp_path),
    )
    client = app.test_client(use_cookies=False)
    cookie = criar_cookie_sessao(SEGREDO_TESTE, int(time.time())).split(";")[0]

    res_404 = client.get("/api/nao-existe", headers={"Cookie": cookie})
    assert res_404.status_code == 404
    assert res_404.get_json() == {"erro": "Rota não encontrada."}
    assert "default-src 'self'" in res_404.headers.get("Content-Security-Policy", "")
    assert res_404.headers.get("X-Content-Type-Options") == "nosniff"
    assert res_404.headers.get("Referrer-Policy") == "no-referrer"
    assert "camera=()" in res_404.headers.get("Permissions-Policy", "")

    res_index = client.get("/")
    assert res_index.status_code == 200
    assert "SPA" in res_index.get_data(as_text=True)
    assert "default-src 'self'" in res_index.headers.get("Content-Security-Policy", "")

    res_spa = client.get("/rota/qualquer/no-front")
    assert res_spa.status_code == 200
    assert "SPA" in res_spa.get_data(as_text=True)

    res_css = client.get("/estilo.css")
    assert res_css.status_code == 200
    assert "body { color: #000; }" in res_css.get_data(as_text=True)

    res_js_inexistente = client.get("/x.js")
    assert res_js_inexistente.status_code == 404

    res_js_html = client.get("/x.js", headers={"Accept": "text/html"})
    assert res_js_html.status_code == 200
    assert "SPA" in res_js_html.get_data(as_text=True)

    res_nul = client.get("/%00")
    assert res_nul.status_code == 404


def test_login_com_surrogate_solto_nao_da_500(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    res = client.post(
        "/api/login",
        data='{"senha":"\\ud800"}',
        headers=_headers(ip="203.0.113.77", content_type="application/json"),
    )
    assert res.status_code == 401


def test_proxies_confiaveis_configuravel(app_factory) -> None:
    app = app_factory(
        SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE, PROXIES_CONFIAVEIS=2
    )
    client = app.test_client()

    for _ in range(5):
        res = client.post(
            "/api/login",
            data=json.dumps({"senha": "errada"}),
            headers=_headers(
                ip="198.51.100.1, 10.0.0.1, 10.0.0.2",
                content_type="application/json",
            ),
        )
        assert res.status_code == 401

    # Mesmo IP de borda final (10.0.0.2), mas penultimo salto diferente -> outro cliente
    outro_cliente = client.post(
        "/api/login",
        data=json.dumps({"senha": SENHA_TESTE}),
        headers=_headers(
            ip="198.51.100.2, 10.0.0.9, 10.0.0.2",
            content_type="application/json",
        ),
    )
    assert outro_cliente.status_code == 200

    # Mesmo penultimo salto (10.0.0.1) continua bloqueado mesmo mudando o 1o IP forjado
    bloqueado = client.post(
        "/api/login",
        data=json.dumps({"senha": SENHA_TESTE}),
        headers=_headers(
            ip="203.0.113.99, 10.0.0.1, 10.0.0.3",
            content_type="application/json",
        ),
    )
    assert bloqueado.status_code == 429


def test_limita_10_logins_simultaneos_a_no_maximo_5_401(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)

    def tentar(_i: int) -> int:
        client = app.test_client()
        res = client.post(
            "/api/login",
            data=json.dumps({"senha": "errada"}),
            headers=_headers(ip="198.51.100.99", content_type="application/json"),
        )
        return res.status_code

    with ThreadPoolExecutor(max_workers=10) as pool:
        status = list(pool.map(tentar, range(10)))

    total_401 = sum(1 for s in status if s == 401)
    total_429 = sum(1 for s in status if s == 429)
    assert total_401 <= 5
    assert total_401 + total_429 == 10
    assert total_429 >= 5


def test_agrupa_ipv6_por_64_e_limita_corpo_e_senha(app_factory) -> None:
    app = app_factory(SENHA=SENHA_TESTE, SEGREDO_SESSAO=SEGREDO_TESTE)
    client = app.test_client()

    for i in range(5):
        res = client.post(
            "/api/login",
            data=json.dumps({"senha": "errada"}),
            headers=_headers(
                ip=f"2001:db8:abcd:0001::{i + 1}",
                content_type="application/json",
            ),
        )
        assert res.status_code == 401

    bloqueada = client.post(
        "/api/login",
        data=json.dumps({"senha": SENHA_TESTE}),
        headers=_headers(
            ip="2001:db8:abcd:1:ffff:ffff:ffff:ffff",
            content_type="application/json",
        ),
    )
    assert bloqueada.status_code == 429

    corpo_grande = client.post(
        "/api/login",
        data=json.dumps({"senha": "a" * 1200}),
        headers=_headers(ip="203.0.113.55", content_type="application/json"),
    )
    assert corpo_grande.status_code == 413

    senha_longa = client.post(
        "/api/login",
        data=json.dumps({"senha": "a" * 257}),
        headers=_headers(ip="203.0.113.55", content_type="application/json"),
    )
    assert senha_longa.status_code == 400
