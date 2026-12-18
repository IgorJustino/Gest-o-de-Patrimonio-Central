"""Aplicação Flask (API e página) da Central de Planilhas, hospedada no Render com Neon."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from flask import Flask, Response, request, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix

from .autenticacao import tratar_login, tratar_logout, verificar_sessao
from .banco import fechar_db
from .cadastro import registrar_rotas_cadastro
from .coletas import (
    tratar_apagar_coleta,
    tratar_concluir_coleta,
    tratar_criar_coleta,
    tratar_descartar_coleta,
    tratar_enviar_alteracoes,
    tratar_enviar_retrato,
    tratar_exportar_alteracoes,
    tratar_listar_alteracoes,
    tratar_listar_coletas,
    tratar_obter_retrato,
)
from .fontes import tratar_estado, tratar_excluir_fonte, tratar_salvar_fonte
from .http_util import erro_json, json_resposta, validar_inteiro_positivo

METODOS_MUTAVEIS = {"POST", "PUT", "DELETE"}
LIMITE_MAX_CORPO_BYTES = 52 * 1024 * 1024

CABECALHOS_SEGURANCA: dict[str, str] = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; worker-src 'self'; "
        "style-src 'self'; font-src 'self'; img-src 'self' data:; "
        "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; "
        "form-action 'self'"
    ),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": (
        "accelerometer=(), camera=(), geolocation=(), gyroscope=(), "
        "magnetometer=(), microphone=(), payment=(), usb=()"
    ),
}


def _resolver_dir_publico(valor: str | Path | None) -> Path:
    raiz_render = Path(__file__).resolve().parent.parent
    if not valor:
        return (raiz_render.parent / "cloudflare" / "public").resolve()
    caminho = Path(valor)
    if not caminho.is_absolute():
        caminho = raiz_render / caminho
    return caminho.resolve()


def _obter_int_config(
    config: dict[str, Any] | None, chave: str, padrao: int, minimo: int = 0
) -> int:
    bruto = (
        config[chave]
        if config and chave in config
        else os.environ.get(chave, str(padrao))
    )
    try:
        valor = int(bruto)
    except (TypeError, ValueError):
        return padrao
    return max(minimo, valor)


def create_app(config: dict[str, Any] | None = None) -> Flask:
    """Fábrica da aplicação Flask."""
    app = Flask(__name__, static_folder=None)
    proxies_confiaveis = _obter_int_config(config, "PROXIES_CONFIAVEIS", 1, 0)
    if proxies_confiaveis > 0:
        app.wsgi_app = ProxyFix(  # type: ignore[method-assign]
            app.wsgi_app,
            x_for=proxies_confiaveis,
            x_proto=proxies_confiaveis,
        )

    app.config["MAX_CONTENT_LENGTH"] = LIMITE_MAX_CORPO_BYTES
    app.config["PROXIES_CONFIAVEIS"] = proxies_confiaveis
    app.config["RETRATOS_MANTIDOS"] = _obter_int_config(
        config, "RETRATOS_MANTIDOS", 3, 0
    )
    app.config["DATABASE_URL"] = os.environ.get("DATABASE_URL", "")
    app.config["SENHA"] = os.environ.get("SENHA", "")
    app.config["SEGREDO_SESSAO"] = os.environ.get("SEGREDO_SESSAO", "")
    app.config["DIR_PUBLICO"] = _resolver_dir_publico(os.environ.get("DIR_PUBLICO"))

    if config:
        if "DIR_PUBLICO" in config:
            config = {
                **config,
                "DIR_PUBLICO": _resolver_dir_publico(config["DIR_PUBLICO"]),
            }
        app.config.update(config)

    app.teardown_appcontext(fechar_db)

    @app.after_request
    def _aplicar_cabecalhos_seguranca(resp: Response) -> Response:
        for chave, valor in CABECALHOS_SEGURANCA.items():
            resp.headers[chave] = valor
        return resp

    @app.errorhandler(405)
    def _erro_405(_exc: Exception) -> Response:
        if request.path.startswith("/api/"):
            erro = _exigir_csrf_e_sessao()
            if erro is not None:
                return erro
            return erro_json("Rota não encontrada.", 404)
        return Response("Method Not Allowed", status=405)

    @app.errorhandler(413)
    def _erro_413(_exc: Exception) -> Response:
        return erro_json("Corpo da requisição excede o limite permitido.", 413)

    @app.errorhandler(500)
    def _erro_500(exc: Exception) -> Response:
        if request.path.startswith("/api/"):
            app.logger.error("Erro interno na API %s: %s", request.path, exc)
            return erro_json("Erro interno do servidor.", 500)
        return Response("Erro interno do servidor.", status=500)

    def _exigir_csrf_e_sessao() -> Response | None:
        if (
            request.method in METODOS_MUTAVEIS
            and request.headers.get("X-Requested-With") != "central"
        ):
            return erro_json("Cabeçalho X-Requested-With inválido ou ausente.", 403)
        # Consulta aberta: leituras não exigem senha; só alterar dados exige sessão.
        if request.method not in METODOS_MUTAVEIS:
            return None
        if not verificar_sessao(request, str(app.config.get("SEGREDO_SESSAO", ""))):
            return erro_json("Sessão inválida ou expirada.", 401)
        return None

    @app.get("/api/saude")
    def rota_saude() -> Response:
        return json_resposta({"ok": True})

    @app.route("/api/login", methods=["POST"])
    def rota_login() -> Response:
        if request.headers.get("X-Requested-With") != "central":
            return erro_json("Cabeçalho X-Requested-With inválido ou ausente.", 403)
        return tratar_login(
            request,
            str(app.config.get("SENHA", "")),
            str(app.config.get("SEGREDO_SESSAO", "")),
        )

    @app.route("/api/logout", methods=["POST"])
    def rota_logout() -> Response:
        if request.headers.get("X-Requested-With") != "central":
            return erro_json("Cabeçalho X-Requested-With inválido ou ausente.", 403)
        return tratar_logout()

    @app.route("/api/estado", methods=["GET"])
    def rota_estado() -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        return tratar_estado(
            autenticado=verificar_sessao(request, str(app.config.get("SEGREDO_SESSAO", "")))
        )

    @app.route("/api/fontes/<identificador>", methods=["PUT", "DELETE"])
    def rota_fonte(identificador: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        if request.method == "PUT":
            return tratar_salvar_fonte(request, identificador)
        return tratar_excluir_fonte(identificador)

    @app.route("/api/retratos/<fonte>/<coleta_raw>", methods=["GET"])
    def rota_retrato_get(fonte: str, coleta_raw: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        coleta_id = validar_inteiro_positivo(coleta_raw)
        if coleta_id is None:
            return erro_json("Identificador de coleta inválido.", 400)
        return tratar_obter_retrato(fonte, coleta_id)

    @app.route("/api/coletas", methods=["GET", "POST"])
    def rota_coletas() -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        if request.method == "POST":
            return tratar_criar_coleta(request)
        return tratar_listar_coletas(request)

    @app.route("/api/coletas/<coleta_raw>", methods=["DELETE"])
    def rota_coleta_apagar(coleta_raw: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        coleta_id = validar_inteiro_positivo(coleta_raw)
        if coleta_id is None:
            return erro_json("Identificador de coleta inválido.", 400)
        return tratar_apagar_coleta(coleta_id)

    @app.route("/api/coletas/<coleta_raw>/retrato", methods=["PUT"])
    def rota_coleta_retrato(coleta_raw: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        coleta_id = validar_inteiro_positivo(coleta_raw)
        if coleta_id is None:
            return erro_json("Identificador de coleta inválido.", 400)
        return tratar_enviar_retrato(request, coleta_id)

    @app.route("/api/coletas/<coleta_raw>/alteracoes", methods=["POST"])
    def rota_coleta_alteracoes(coleta_raw: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        coleta_id = validar_inteiro_positivo(coleta_raw)
        if coleta_id is None:
            return erro_json("Identificador de coleta inválido.", 400)
        return tratar_enviar_alteracoes(request, coleta_id)

    @app.route("/api/coletas/<coleta_raw>/concluir", methods=["POST"])
    def rota_coleta_concluir(coleta_raw: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        coleta_id = validar_inteiro_positivo(coleta_raw)
        if coleta_id is None:
            return erro_json("Identificador de coleta inválido.", 400)
        return tratar_concluir_coleta(coleta_id)

    @app.route("/api/coletas/<coleta_raw>/descartar", methods=["POST"])
    def rota_coleta_descartar(coleta_raw: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        coleta_id = validar_inteiro_positivo(coleta_raw)
        if coleta_id is None:
            return erro_json("Identificador de coleta inválido.", 400)
        return tratar_descartar_coleta(coleta_id)

    @app.route("/api/alteracoes", methods=["GET"])
    def rota_alteracoes() -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        return tratar_listar_alteracoes(request)

    @app.route("/api/alteracoes/exportar", methods=["GET"])
    def rota_alteracoes_exportar() -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        return tratar_exportar_alteracoes(request)

    registrar_rotas_cadastro(app, _exigir_csrf_e_sessao)

    @app.route("/api/", defaults={"_sub": ""}, methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
    @app.route("/api/<path:_sub>", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
    def rota_api_desconhecida(_sub: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        return erro_json("Rota não encontrada.", 404)

    @app.route("/", defaults={"caminho": ""})
    @app.route("/<path:caminho>")
    def rota_estatico_ou_spa(caminho: str) -> Response:
        dir_pub: Path = app.config["DIR_PUBLICO"]
        if caminho and caminho != "_headers":
            try:
                alvo = (dir_pub / caminho).resolve()
            except (ValueError, OSError):
                return Response("Não encontrado.", status=404)
            if alvo.is_relative_to(dir_pub) and alvo.is_file():
                return send_from_directory(dir_pub, caminho)

        eh_arquivo = bool(caminho) and "." in caminho.rsplit("/", 1)[-1]
        aceita_html = "text/html" in request.headers.get("Accept", "").lower()
        if not eh_arquivo or aceita_html:
            index = dir_pub / "index.html"
            if index.is_file():
                return send_from_directory(dir_pub, "index.html")
        return Response("Não encontrado.", status=404)

    return app
