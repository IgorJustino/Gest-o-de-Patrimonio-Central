"""Interface web local para consulta da base central."""

from __future__ import annotations

import io
import json
import logging
import os
import threading
import time
from collections.abc import Iterable
from contextlib import ExitStack
from urllib.parse import urlencode

from flask import Flask, Response, flash, g, redirect, render_template, request, url_for
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE

from central_planilhas import consulta
from central_planilhas.banco import conectar, preparar
from central_planilhas.coleta import (
    ColetaOcupada,
    coletar_fontes_com_trava,
    trava_ativa,
    trava_coleta,
)
from central_planilhas.config import CAMPOS, Config
from central_planilhas.normalizacao import chave_busca

LOGGER = logging.getLogger(__name__)


class Coletor:
    """Executa coletas sem sobreposição: agendadas ou pedidas pela interface."""

    def __init__(self, cfg: Config) -> None:
        self.cfg = cfg

    @property
    def em_andamento(self) -> bool:
        return trava_ativa(self.cfg)

    def executar(self) -> bool:
        try:
            with trava_coleta(self.cfg):
                coletar_fontes_com_trava(self.cfg)
        except ColetaOcupada:
            return False
        return True

    def executar_em_segundo_plano(self) -> bool:
        trava = ExitStack()
        try:
            trava.enter_context(trava_coleta(self.cfg))
        except ColetaOcupada:
            return False

        def trabalho() -> None:
            with trava:
                try:
                    coletar_fontes_com_trava(self.cfg)
                except Exception:
                    LOGGER.exception("Falha na coleta manual")

        try:
            threading.Thread(target=trabalho, daemon=True).start()
        except Exception:
            trava.close()
            raise
        return True

    def iniciar_agendador(self) -> None:
        def ciclo() -> None:
            while True:
                try:
                    self.executar()
                except Exception:
                    LOGGER.exception("Falha na coleta agendada")
                time.sleep(self.cfg.intervalo_minutos * 60)

        threading.Thread(target=ciclo, daemon=True, name="agendador").start()


def _xlsx(nome: str, cabecalho: list[str], linhas: Iterable[Iterable[object]]) -> Response:
    livro = Workbook(write_only=True)
    aba = livro.create_sheet()

    def celula_texto(valor: object):
        # O formato XLSX não aceita caracteres de controle nem células com mais de 32767 caracteres.
        texto = ILLEGAL_CHARACTERS_RE.sub("", "" if valor is None else str(valor))[:32767]
        celula = WriteOnlyCell(aba, value=texto)
        celula.data_type = "s"
        celula.number_format = "@"
        return celula

    aba.append([celula_texto(valor) for valor in cabecalho])
    for linha in linhas:
        aba.append([celula_texto(valor) for valor in linha])
    saida = io.BytesIO()
    livro.save(saida)
    return Response(
        saida.getvalue(),
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{nome}.xlsx"'},
    )


def _inteiro(valor: str | None, padrao: int = 1) -> int:
    try:
        return max(1, int(valor or padrao))
    except ValueError:
        return padrao


def criar_app(cfg: Config, agendador: bool = True) -> Flask:
    app = Flask(__name__)
    app.secret_key = os.urandom(24)
    coletor = Coletor(cfg)
    nomes = {f.id: f.nome for f in cfg.fontes}
    preparar(cfg)
    if agendador:
        coletor.iniciar_agendador()

    def db():
        if "db" not in g:
            g.db = conectar(cfg, somente_leitura=True)
        return g.db

    @app.teardown_appcontext
    def fechar(_erro: object) -> None:
        conexao = g.pop("db", None)
        if conexao is not None:
            conexao.close()

    @app.context_processor
    def contexto() -> dict:
        return {
            "fontes": cfg.fontes,
            "nomes": nomes,
            "campos": CAMPOS,
            "coletando": coletor.em_andamento,
            "intervalo": cfg.intervalo_minutos,
        }

    def _query(**alteracoes: object) -> dict:
        valores = request.args.to_dict()
        valores.update({k: v for k, v in alteracoes.items()})
        return valores

    app.jinja_env.globals["query"] = _query

    @app.template_global()
    def link_patrimonio(numero: str) -> str:
        if not numero or numero.startswith("/") or {".", ".."}.intersection(numero.split("/")):
            return url_for("patrimonio_consulta", numero=numero)
        return url_for("patrimonio", numero=numero)

    @app.before_request
    def formato_legado():
        if (
            request.endpoint in {"inicio", "comparar", "alteracoes"}
            and request.args.get("formato") == "csv"
        ):
            parametros = request.args.to_dict(flat=False)
            parametros["formato"] = ["xlsx"]
            return redirect(f"{request.path}?{urlencode(parametros, doseq=True)}")
        return None

    @app.get("/")
    def inicio():
        texto = request.args.get("q", "").strip()
        fonte = request.args.get("fonte") or None
        if request.args.get("formato") == "xlsx":
            resultado = consulta.buscar(db(), texto, fonte, por_pagina=None)
            return _xlsx(
                "busca",
                ["Fonte", "Patrimônio", "Descrição", "Localização", "Unidade", "Situação",
                 "Linha na planilha"],
                ([nomes.get(r["fonte"], r["fonte"]), r["patrimonio"], r["descricao"],
                  r["localizacao"], r["unidade"], r["situacao"], r["linha_origem"]]
                 for r in resultado.linhas),
            )
        resultado = None
        if texto or fonte:
            resultado = consulta.buscar(db(), texto, fonte, _inteiro(request.args.get("pagina")))
        return render_template(
            "busca.html", texto=texto, fonte=fonte, resultado=resultado,
            situacao=consulta.situacao_fontes(db(), cfg),
        )

    @app.get("/patrimonio", endpoint="patrimonio_consulta")
    @app.get("/patrimonio/<path:numero>")
    def patrimonio(numero: str | None = None):
        numero = numero if numero is not None else request.args.get("numero", "")
        busca = chave_busca(numero)
        itens = consulta.por_patrimonio(db(), busca)
        return render_template(
            "patrimonio.html",
            numero=numero,
            itens=itens,
            historico=consulta.historico(db(), busca),
            ausente_em=[f for f in cfg.fontes if f.id not in {i["fonte"] for i in itens}],
        )

    @app.get("/comparar")
    def comparar():
        a = request.args.get("a", cfg.fontes[0].id if cfg.fontes else "")
        b = request.args.get("b", cfg.fontes[1].id if len(cfg.fontes) > 1 else a)
        modo = request.args.get("modo", "ausentes")
        campo = request.args.get("campo", "localizacao")
        if campo not in consulta.CAMPOS_COMPARAVEIS:
            campo = "localizacao"
        ignorar_vazios = request.args.get("vazios") != "1"
        linhas: list = []
        solicitada = "a" in request.args or "b" in request.args
        aviso = ""
        if solicitada:
            if a not in nomes or b not in nomes:
                aviso = "Escolha duas planilhas configuradas."
            elif a == b:
                aviso = "Escolha duas planilhas diferentes."
            elif not db().execute("SELECT 1 FROM item WHERE fonte = ? LIMIT 1", (b,)).fetchone():
                aviso = f"A planilha B ({nomes[b]}) está sem itens coletados."
        executado = solicitada and not aviso
        if executado:
            linhas = (
                consulta.divergencias(db(), a, b, campo, ignorar_vazios)
                if modo == "divergentes" else consulta.ausentes(db(), a, b)
            )
        if executado and request.args.get("formato") == "xlsx":
            if modo == "divergentes":
                return _xlsx(
                    f"divergencias_{campo}_{a}_{b}",
                    ["Patrimônio", "Descrição", f"{CAMPOS[campo]} em {nomes[a]}",
                     f"{CAMPOS[campo]} em {nomes[b]}"],
                    ([r["patrimonio_a"], r["descricao_a"], r["valor_a"], r["valor_b"]]
                     for r in linhas),
                )
            return _xlsx(
                f"ausentes_{a}_em_{b}",
                ["Patrimônio", "Descrição", "Localização", "Unidade", "Situação",
                 "Linha na planilha"],
                ([r["patrimonio"], r["descricao"], r["localizacao"], r["unidade"],
                  r["situacao"], r["linha_origem"]] for r in linhas),
            )
        por_pagina = consulta.POR_PAGINA
        paginas = consulta.total_paginas(len(linhas), por_pagina)
        pagina = min(_inteiro(request.args.get("pagina")), paginas)
        return render_template(
            "comparar.html",
            a=a, b=b, modo=modo, campo=campo, ignorar_vazios=ignorar_vazios,
            executado=executado, aviso=aviso,
            total=len(linhas),
            linhas=linhas[(pagina - 1) * por_pagina : pagina * por_pagina],
            pagina=pagina,
            paginas=paginas,
            campos_comparaveis=consulta.CAMPOS_COMPARAVEIS,
        )

    @app.get("/alteracoes")
    def alteracoes():
        fonte = request.args.get("fonte") or None
        tipo = request.args.get("tipo") or None
        coleta_id = request.args.get("coleta", type=int)
        if request.args.get("formato") == "xlsx":
            resultado = consulta.alteracoes(db(), fonte, tipo, coleta_id, por_pagina=None)
            return _xlsx(
                "alteracoes",
                ["Data da coleta", "Fonte", "Patrimônio", "Tipo", "Coluna", "Antes", "Depois"],
                ([r["inicio"], nomes.get(r["fonte"], r["fonte"]), r["chave"], r["tipo"],
                  r["campo"] or "", r["antes"] or "", r["depois"] or ""]
                 for r in resultado.linhas),
            )
        resultado = consulta.alteracoes(
            db(), fonte, tipo, coleta_id, _inteiro(request.args.get("pagina"))
        )
        return render_template(
            "alteracoes.html", resultado=resultado, fonte=fonte, tipo=tipo, coleta_id=coleta_id
        )

    @app.get("/coletas")
    def coletas():
        return render_template("coletas.html", coletas=consulta.coletas(db()),
                               situacao=consulta.situacao_fontes(db(), cfg))

    @app.post("/coletar")
    def coletar():
        try:
            iniciou = coletor.executar_em_segundo_plano()
        except Exception:
            LOGGER.exception("Falha ao iniciar a coleta manual")
            flash("Falha ao iniciar a coleta.")
        else:
            if iniciou:
                flash("Coleta iniciada. Atualize a página em alguns instantes.")
            else:
                flash("Outra coleta em andamento")
        return redirect(url_for("coletas"))

    @app.template_filter("json_lista")
    def json_lista(valor: str | None) -> list:
        return json.loads(valor) if valor else []

    return app
