"""Rotas e validações de fontes de planilhas."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from typing import Any

from flask import Request, Response

from .banco import obter_db
from .http_util import (
    eh_inteiro_seguro,
    erro_json,
    json_resposta,
    ler_json_corpo,
    tem_caractere_invalido,
    validar_id_consulta,
    validar_id_fonte,
)

CAMPOS_VALIDOS = {"patrimonio", "descricao", "localizacao", "unidade", "situacao"}
MAX_NOME = 120
MAX_ABAS = 50
MAX_SINONIMOS = 50
MAX_LINHA_CABECALHO = 10000


def agora_iso_utc() -> str:
    """Retorna timestamp ISO 8601 UTC com milissegundos e sufixo Z."""
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def mapear_coleta(linha: dict[str, Any]) -> dict[str, Any]:
    """Converte uma linha da tabela coleta para o contrato JSON."""
    return {
        "id": linha["id"],
        "fonte": linha["fonte"],
        "criadaEm": linha["criada_em"],
        "concluidaEm": linha["concluida_em"],
        "situacao": linha["situacao"],
        "base": linha["base"],
        "arquivoNome": linha["arquivo_nome"],
        "impressao": linha["impressao"],
        "linhas": linha["linhas"],
        "incluidos": linha["incluidos"],
        "removidos": linha["removidos"],
        "alterados": linha["alterados"],
        "avisos": linha["avisos"],
    }


def _validar_lista_textos(
    valor: Any,
    campo: str,
    max_itens: int,
) -> tuple[bool, list[str] | str]:
    if not isinstance(valor, list) or len(valor) > max_itens:
        return False, f"Campo '{campo}' deve ser uma lista com até {max_itens} itens."
    lista: list[str] = []
    for item in valor:
        if not isinstance(item, str):
            return False, f"Campo '{campo}' deve conter apenas textos."
        limpo = item.strip()
        if len(limpo) == 0 or len(limpo) > MAX_NOME:
            return (
                False,
                f"Itens de '{campo}' devem ter entre 1 e {MAX_NOME} caracteres.",
            )
        if tem_caractere_invalido(limpo):
            return (
                False,
                f"Itens de '{campo}' contêm caractere inválido (NUL ou surrogate).",
            )
        lista.append(limpo)
    return True, lista


def _validar_fonte(
    identificador: str,
    corpo: dict[str, Any],
) -> tuple[bool, dict[str, Any] | str]:
    if "id" in corpo and corpo["id"] is not None and corpo["id"] != identificador:
        return False, "O identificador no corpo diverge da URL."

    nome_raw = corpo.get("nome")
    if not isinstance(nome_raw, str):
        return False, "Informe o nome da fonte."
    nome = nome_raw.strip()
    if len(nome) == 0 or len(nome) > MAX_NOME:
        return False, f"O nome deve ter entre 1 e {MAX_NOME} caracteres."
    if tem_caractere_invalido(nome):
        return False, "O nome contém caractere inválido (NUL ou surrogate)."

    abas_raw = corpo.get("abas")
    if abas_raw is None:
        abas_raw = []
    ok_abas, res_abas = _validar_lista_textos(abas_raw, "abas", MAX_ABAS)
    if not ok_abas or not isinstance(res_abas, list):
        return False, str(res_abas)

    linha_cabecalho: int | None = None
    lc_raw = corpo.get("linhaCabecalho")
    if lc_raw is not None:
        if (
            not eh_inteiro_seguro(lc_raw)
            or lc_raw < 1
            or lc_raw > MAX_LINHA_CABECALHO
        ):
            return False, "O campo 'linhaCabecalho' deve ser um inteiro >= 1 ou null."
        linha_cabecalho = lc_raw

    colunas_entrada = corpo.get("colunas")
    if not isinstance(colunas_entrada, dict):
        return False, "Informe o mapeamento de colunas."

    colunas: dict[str, list[str]] = {}
    for chave, valor in colunas_entrada.items():
        if chave not in CAMPOS_VALIDOS:
            return False, f"Campo de coluna desconhecido: '{chave}'."
        ok_col, res_col = _validar_lista_textos(
            valor, f"colunas.{chave}", MAX_SINONIMOS
        )
        if not ok_col or not isinstance(res_col, list):
            return False, str(res_col)
        if len(res_col) > 0:
            colunas[chave] = res_col

    if not colunas.get("patrimonio"):
        return False, "Associe ao menos uma coluna ao campo 'patrimonio'."

    return True, {
        "id": identificador,
        "nome": nome,
        "abas": res_abas,
        "linhaCabecalho": linha_cabecalho,
        "colunas": colunas,
    }


def tratar_estado(*, autenticado: bool = False) -> Response:
    """Processa GET /api/estado."""
    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute(
            "SELECT id, nome, abas, linha_cabecalho, colunas FROM fonte ORDER BY nome, id"
        )
        fontes_linhas = cur.fetchall()
        cur.execute(
            """
            SELECT c.id, c.fonte, c.criada_em, c.concluida_em, c.situacao, c.base,
                   c.arquivo_nome, c.impressao, c.linhas, c.incluidos, c.removidos, c.alterados, c.avisos
            FROM coleta c
            WHERE c.situacao = 'ok'
              AND c.id = (
                SELECT MAX(c2.id) FROM coleta c2 WHERE c2.fonte = c.fonte AND c2.situacao = 'ok'
              )
            """
        )
        coletas_linhas = cur.fetchall()

    atuais: dict[str, dict[str, Any]] = {
        linha["fonte"]: mapear_coleta(linha) for linha in coletas_linhas
    }

    estado = {
        "fontes": [
            {
                "id": f["id"],
                "nome": f["nome"],
                "abas": json.loads(f["abas"]),
                "linhaCabecalho": f["linha_cabecalho"],
                "colunas": json.loads(f["colunas"]),
                "atual": atuais.get(f["id"]),
            }
            for f in fontes_linhas
        ],
        "autenticado": autenticado,
    }
    return json_resposta(estado)


def tratar_salvar_fonte(req: Request, identificador: str) -> Response:
    """Processa PUT /api/fontes/<id>."""
    erro_id = validar_id_fonte(identificador)
    if erro_id:
        return erro_json(erro_id, 400)

    corpo = ler_json_corpo(req)
    if corpo is None:
        return erro_json("Corpo JSON inválido.", 400)

    ok, res = _validar_fonte(identificador, corpo)
    if not ok or not isinstance(res, dict):
        return erro_json(str(res), 400)

    agora = agora_iso_utc()
    abas_json = json.dumps(res["abas"], ensure_ascii=False)
    colunas_json = json.dumps(res["colunas"], ensure_ascii=False)

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO fonte (id, nome, abas, linha_cabecalho, colunas, criada_em, atualizada_em)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT(id) DO UPDATE SET
              nome = excluded.nome,
              abas = excluded.abas,
              linha_cabecalho = excluded.linha_cabecalho,
              colunas = excluded.colunas,
              atualizada_em = excluded.atualizada_em
            """,
            (
                identificador,
                res["nome"],
                abas_json,
                res["linhaCabecalho"],
                colunas_json,
                agora,
                agora,
            ),
        )
    conn.commit()
    return json_resposta(res)


def tratar_excluir_fonte(identificador: str) -> Response:
    """Processa DELETE /api/fontes/<id>."""
    if not validar_id_consulta(identificador):
        return erro_json("Identificador de fonte inválido.", 400)

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM fonte WHERE id = %s", (identificador,))
        if cur.fetchone() is None:
            return erro_json("Fonte não encontrada.", 404)

        cur.execute(
            "SELECT 1 AS existe FROM coleta WHERE fonte = %s LIMIT 1",
            (identificador,),
        )
        if cur.fetchone() is not None:
            return erro_json(
                "Fonte possui coletas registradas e não pode ser removida.", 409
            )

        cur.execute("DELETE FROM fonte WHERE id = %s", (identificador,))
    conn.commit()
    return json_resposta({"ok": True})
