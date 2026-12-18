"""Rotas de coletas, retratos (em Postgres BYTEA) e alterações."""

from __future__ import annotations

import math
import os
import time
from datetime import UTC, datetime
from typing import Any

import psycopg
from flask import Request, Response, current_app

from .banco import obter_db
from .fontes import agora_iso_utc, mapear_coleta
from .http_util import (
    eh_inteiro_seguro,
    erro_json,
    json_resposta,
    ler_json_corpo,
    tem_caractere_invalido,
    validar_id_consulta,
    validar_inteiro_positivo,
)

LIMITE_RETRATO_BYTES = 50 * 1024 * 1024
MAX_ALTERACOES_CHAMADA = 500
POR_PAGINA = 50
LIMITE_EXPORTACAO_ALTERACOES = 20000
LIMITE_COLETAS_MAX = 200
EXPIRACAO_PENDENTE_SEG = 24 * 60 * 60
TIPOS_VALIDOS = {"incluido", "removido", "alterado"}


def _buscar_coleta(
    cur: psycopg.Cursor[dict[str, Any]], coleta_id: int
) -> dict[str, Any] | None:
    cur.execute(
        """
        SELECT id, fonte, criada_em, concluida_em, situacao, base, arquivo_nome,
               impressao, linhas, incluidos, removidos, alterados, avisos
        FROM coleta WHERE id = %s
        """,
        (coleta_id,),
    )
    return cur.fetchone()


def _validar_inteiro_nao_negativo(valor: Any) -> int | None:
    if not eh_inteiro_seguro(valor) or valor < 0:
        return None
    return int(valor)


def _validar_texto_opcional(
    valor: Any, maximo: int
) -> tuple[bool, str | None, str | None]:
    if valor is None:
        return True, None, None
    if not isinstance(valor, str) or len(valor) > maximo:
        return False, None, "tamanho"
    if tem_caractere_invalido(valor):
        return False, None, "caractere"
    return True, valor, None


def _validar_alteracao(
    item: Any, indice: int
) -> tuple[bool, dict[str, Any] | str]:
    if not isinstance(item, dict):
        return False, f"Alteração {indice}: formato inválido."

    chave = item.get("chave")
    if not isinstance(chave, str) or len(chave) == 0 or len(chave) > 255:
        return (
            False,
            f"Alteração {indice}: campo 'chave' inválido (obrigatório, até 255 caracteres).",
        )
    if tem_caractere_invalido(chave):
        return (
            False,
            f"Alteração {indice}: campo 'chave' contém caractere inválido (NUL ou surrogate).",
        )

    busca = item.get("busca")
    if not isinstance(busca, str) or len(busca) > 255:
        return (
            False,
            f"Alteração {indice}: campo 'busca' inválido (até 255 caracteres).",
        )
    if tem_caractere_invalido(busca):
        return (
            False,
            f"Alteração {indice}: campo 'busca' contém caractere inválido (NUL ou surrogate).",
        )

    tipo = item.get("tipo")
    if not isinstance(tipo, str) or tipo not in TIPOS_VALIDOS:
        return False, f"Alteração {indice}: campo 'tipo' inválido."

    ok_campo, campo, mot_campo = _validar_texto_opcional(item.get("campo"), 120)
    if not ok_campo:
        if mot_campo == "caractere":
            return (
                False,
                f"Alteração {indice}: campo 'campo' contém caractere inválido (NUL ou surrogate).",
            )
        return (
            False,
            f"Alteração {indice}: campo 'campo' inválido (até 120 caracteres).",
        )

    ok_antes, antes, mot_antes = _validar_texto_opcional(item.get("antes"), 4000)
    if not ok_antes:
        if mot_antes == "caractere":
            return (
                False,
                f"Alteração {indice}: campo 'antes' contém caractere inválido (NUL ou surrogate).",
            )
        return (
            False,
            f"Alteração {indice}: campo 'antes' inválido (até 4000 caracteres).",
        )

    ok_depois, depois, mot_depois = _validar_texto_opcional(item.get("depois"), 4000)
    if not ok_depois:
        if mot_depois == "caractere":
            return (
                False,
                f"Alteração {indice}: campo 'depois' contém caractere inválido (NUL ou surrogate).",
            )
        return (
            False,
            f"Alteração {indice}: campo 'depois' inválido (até 4000 caracteres).",
        )

    return True, {
        "chave": chave,
        "busca": busca,
        "tipo": tipo,
        "campo": campo,
        "antes": antes,
        "depois": depois,
    }


def _limpar_pendentes_antigas(
    cur: psycopg.Cursor[dict[str, Any]], fonte: str
) -> None:
    corte = (
        datetime.fromtimestamp(
            time.time() - EXPIRACAO_PENDENTE_SEG, tz=UTC
        )
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )
    cur.execute(
        """
        UPDATE coleta SET situacao = 'descartada'
        WHERE fonte = %s AND situacao = 'pendente' AND criada_em < %s
        RETURNING id
        """,
        (fonte, corte),
    )
    antigas = cur.fetchall()
    if not antigas:
        return

    ids = [r["id"] for r in antigas]
    cur.execute("DELETE FROM alteracao WHERE coleta = ANY(%s)", (ids,))
    cur.execute("DELETE FROM retrato WHERE coleta = ANY(%s)", (ids,))


def tratar_obter_retrato(fonte: str, coleta_id: int) -> Response:
    """Processa GET /api/retratos/<fonte>/<coletaId>."""
    if not validar_id_consulta(fonte):
        return erro_json("Identificador de fonte inválido.", 400)

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute(
            "SELECT dados FROM retrato WHERE coleta = %s AND fonte = %s",
            (coleta_id, fonte),
            binary=True,
        )
        row = cur.fetchone()

    if row is None:
        return erro_json("Retrato não encontrado.", 404)

    return Response(
        row["dados"],
        status=200,
        headers={
            "Content-Type": "application/gzip",
            "Cache-Control": "private, max-age=31536000, immutable",
        },
    )


def tratar_criar_coleta(req: Request) -> Response:
    """Processa POST /api/coletas."""
    corpo = ler_json_corpo(req)
    if corpo is None:
        return erro_json("Corpo JSON inválido.", 400)

    fonte = corpo.get("fonte")
    if not isinstance(fonte, str) or not validar_id_consulta(fonte):
        return erro_json("Identificador de fonte inválido.", 400)

    base: int | None = None
    if corpo.get("base") is not None:
        base_raw = corpo.get("base")
        if not eh_inteiro_seguro(base_raw) or base_raw < 1:
            return erro_json("Campo 'base' inválido.", 400)
        base = int(base_raw)

    substitui: int | None = None
    if corpo.get("substitui") is not None:
        substitui_raw = corpo.get("substitui")
        if not eh_inteiro_seguro(substitui_raw) or substitui_raw < 1:
            return erro_json("Campo 'substitui' inválido.", 400)
        substitui = int(substitui_raw)

    arquivo_nome = corpo.get("arquivoNome")
    if (
        not isinstance(arquivo_nome, str)
        or len(arquivo_nome.strip()) == 0
        or len(arquivo_nome) > 255
    ):
        return erro_json("Campo 'arquivoNome' inválido.", 400)
    if tem_caractere_invalido(arquivo_nome):
        return erro_json(
            "Campo 'arquivoNome' contém caractere inválido (NUL ou surrogate).", 400
        )

    impressao = corpo.get("impressao")
    if (
        not isinstance(impressao, str)
        or len(impressao.strip()) == 0
        or len(impressao) > 128
    ):
        return erro_json("Campo 'impressao' inválido.", 400)
    if tem_caractere_invalido(impressao):
        return erro_json(
            "Campo 'impressao' contém caractere inválido (NUL ou surrogate).", 400
        )

    linhas = _validar_inteiro_nao_negativo(corpo.get("linhas"))
    incluidos = _validar_inteiro_nao_negativo(corpo.get("incluidos"))
    removidos = _validar_inteiro_nao_negativo(corpo.get("removidos"))
    alterados = _validar_inteiro_nao_negativo(corpo.get("alterados"))
    if (
        linhas is None
        or incluidos is None
        or removidos is None
        or alterados is None
    ):
        return erro_json(
            "Contagens de coleta devem ser inteiros não negativos.", 400
        )

    avisos = corpo.get("avisos")
    if avisos is None:
        avisos = ""
    if not isinstance(avisos, str) or len(avisos) > 20000:
        return erro_json("Campo 'avisos' inválido.", 400)
    if tem_caractere_invalido(avisos):
        return erro_json(
            "Campo 'avisos' contém caractere inválido (NUL ou surrogate).", 400
        )

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM fonte WHERE id = %s FOR UPDATE", (fonte,))
        if cur.fetchone() is None:
            return erro_json("Fonte não encontrada.", 404)

        _limpar_pendentes_antigas(cur, fonte)

        cur.execute(
            "SELECT id FROM coleta WHERE fonte = %s AND situacao = 'ok' ORDER BY id DESC LIMIT 2",
            (fonte,),
        )
        ultimas = [r["id"] for r in cur.fetchall()]
        atual_id = ultimas[0] if ultimas else None

        if substitui is None:
            if base != atual_id:
                conn.commit()
                return erro_json(
                    "Outra publicação ocorreu; recalcule a diferença.", 409
                )
        else:
            # A nova versão é comparada com a coleta anterior à substituída.
            anterior_id = ultimas[1] if len(ultimas) > 1 else None
            if substitui != atual_id:
                conn.commit()
                return erro_json(
                    "Só é possível substituir a coleta mais recente da planilha.", 409
                )
            if base != anterior_id:
                conn.commit()
                return erro_json(
                    "Outra publicação ocorreu; recalcule a diferença.", 409
                )
            if base is not None:
                cur.execute("SELECT 1 FROM retrato WHERE coleta = %s", (base,))
                if cur.fetchone() is None:
                    conn.commit()
                    return erro_json(
                        "O retrato da coleta anterior não existe mais; "
                        "envie a planilha como uma coleta nova.",
                        409,
                    )

        agora = agora_iso_utc()
        cur.execute(
            """
            INSERT INTO coleta (
              fonte, criada_em, concluida_em, situacao, base, arquivo_nome, impressao,
              linhas, incluidos, removidos, alterados, avisos, substitui
            ) VALUES (%s, %s, NULL, 'pendente', %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (
                fonte,
                agora,
                base,
                arquivo_nome.strip(),
                impressao.strip(),
                linhas,
                incluidos,
                removidos,
                alterados,
                avisos,
                substitui,
            ),
        )
        inserida = cur.fetchone()
    conn.commit()
    assert inserida is not None
    return json_resposta({"id": inserida["id"]}, 201)


def _ler_corpo_limitado(req: Request, limite: int) -> bytearray | str:
    content_length = req.content_length
    if content_length is not None and content_length > limite:
        return "excedido"

    buf = bytearray()
    tamanho_bloco = 65536
    while True:
        a_ler = min(tamanho_bloco, limite - len(buf) + 1)
        bloco = req.stream.read(a_ler)
        if not bloco:
            break
        if len(buf) + len(bloco) > limite:
            return "excedido"
        buf.extend(bloco)

    if len(buf) == 0:
        return "vazio"
    return buf


def tratar_enviar_retrato(req: Request, coleta_id: int) -> Response:
    """Processa PUT /api/coletas/<id>/retrato."""
    conn = obter_db()
    with conn.cursor() as cur:
        coleta = _buscar_coleta(cur, coleta_id)
        if coleta is None:
            return erro_json("Coleta não encontrada.", 404)
        if coleta["situacao"] != "pendente":
            return erro_json("Somente coletas pendentes aceitam retrato.", 409)

        dados = _ler_corpo_limitado(req, LIMITE_RETRATO_BYTES)
        if dados == "excedido":
            return erro_json("Retrato excede o limite de 50 MB.", 413)
        if dados == "vazio":
            return erro_json("Corpo da requisição vazio.", 400)

        assert isinstance(dados, bytearray)
        cur.execute(
            """
            INSERT INTO retrato (coleta, fonte, dados)
            VALUES (%s, %s, %s)
            ON CONFLICT (coleta) DO UPDATE SET
              fonte = EXCLUDED.fonte,
              dados = EXCLUDED.dados
            """,
            (coleta["id"], coleta["fonte"], psycopg.Binary(dados)),
        )
    conn.commit()
    return json_resposta({"ok": True})


def tratar_enviar_alteracoes(req: Request, coleta_id: int) -> Response:
    """Processa POST /api/coletas/<id>/alteracoes."""
    conn = obter_db()
    with conn.cursor() as cur:
        coleta = _buscar_coleta(cur, coleta_id)
    if coleta is None:
        return erro_json("Coleta não encontrada.", 404)
    if coleta["situacao"] != "pendente":
        return erro_json("Somente coletas pendentes aceitam alterações.", 409)

    corpo = ler_json_corpo(req)
    if corpo is None or not isinstance(corpo.get("alteracoes"), list):
        return erro_json("Informe a lista 'alteracoes'.", 400)

    lista_entrada = corpo["alteracoes"]
    if len(lista_entrada) > MAX_ALTERACOES_CHAMADA:
        return erro_json(
            f"Máximo de {MAX_ALTERACOES_CHAMADA} alterações por chamada.", 400
        )

    validas: list[dict[str, Any]] = []
    for idx, item in enumerate(lista_entrada):
        ok, res = _validar_alteracao(item, idx)
        if not ok or not isinstance(res, dict):
            return erro_json(str(res), 400)
        validas.append(res)

    if not validas:
        return json_resposta({"inseridas": 0})

    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO alteracao (coleta, fonte, chave, busca, tipo, campo, antes, depois)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            [
                (
                    coleta["id"],
                    coleta["fonte"],
                    alt["chave"],
                    alt["busca"],
                    alt["tipo"],
                    alt["campo"],
                    alt["antes"],
                    alt["depois"],
                )
                for alt in validas
            ],
        )
    conn.commit()
    return json_resposta({"inseridas": len(validas)})


def _obter_retratos_mantidos() -> int:
    bruto = current_app.config.get("RETRATOS_MANTIDOS")
    if bruto is None:
        bruto = os.environ.get("RETRATOS_MANTIDOS", "3")
    try:
        return max(0, int(bruto))
    except (TypeError, ValueError):
        return 3


def tratar_concluir_coleta(coleta_id: int) -> Response:
    """Processa POST /api/coletas/<id>/concluir."""
    conn = obter_db()
    with conn.cursor() as cur:
        coleta = _buscar_coleta(cur, coleta_id)
        if coleta is None:
            return erro_json("Coleta não encontrada.", 404)

        cur.execute("SELECT 1 FROM fonte WHERE id = %s FOR UPDATE", (coleta["fonte"],))
        coleta = _buscar_coleta(cur, coleta_id)
        assert coleta is not None
        if coleta["situacao"] != "pendente":
            return erro_json("Somente coletas pendentes podem ser concluídas.", 409)

        cur.execute("SELECT 1 FROM retrato WHERE coleta = %s", (coleta["id"],))
        if cur.fetchone() is None:
            return erro_json("Retrato ainda não enviado para esta coleta.", 400)

        cur.execute("SELECT substitui FROM coleta WHERE id = %s", (coleta["id"],))
        linha_substitui = cur.fetchone()
        substitui = linha_substitui["substitui"] if linha_substitui else None
        if substitui is not None:
            cur.execute(
                """
                SELECT id FROM coleta
                WHERE fonte = %s AND situacao = 'ok'
                ORDER BY id DESC LIMIT 2
                """,
                (coleta["fonte"],),
            )
            ultimas = [r["id"] for r in cur.fetchall()]
            anterior_id = ultimas[1] if len(ultimas) > 1 else None
            if not ultimas or ultimas[0] != substitui or anterior_id != coleta["base"]:
                conn.rollback()
                return erro_json(
                    "Conflito ao concluir coleta: outra publicação ocorreu.", 409
                )
            # Apaga a versão substituída; a base (anterior a ela) volta a ser a atual por um
            # instante e a condição abaixo confirma esta coleta sobre ela.
            _apagar_coletas(cur, substitui, manter=coleta["id"])

        concluida_em = agora_iso_utc()
        cur.execute(
            """
            UPDATE coleta
            SET situacao = 'ok', concluida_em = %s
            WHERE id = %s
              AND situacao = 'pendente'
              AND (
                SELECT c2.id
                FROM coleta c2
                WHERE c2.fonte = coleta.fonte AND c2.situacao = 'ok'
                ORDER BY c2.id DESC
                LIMIT 1
              ) IS NOT DISTINCT FROM base
            """,
            (concluida_em, coleta["id"]),
        )
        atualizadas = cur.rowcount

        if atualizadas != 1:
            conn.rollback()
            return erro_json(
                "Conflito ao concluir coleta: outra publicação ocorreu.", 409
            )

        mantidos = _obter_retratos_mantidos()
        cur.execute(
            """
            DELETE FROM retrato r
            USING coleta c
            WHERE r.coleta = c.id
              AND c.fonte = %s
              AND c.situacao = 'ok'
              AND r.coleta <> %s
              AND (%s::bigint IS NULL OR r.coleta <> %s)
              AND r.coleta NOT IN (
                SELECT id FROM coleta
                WHERE fonte = %s AND situacao = 'ok'
                ORDER BY id DESC
                LIMIT %s
              )
            """,
            (
                coleta["fonte"],
                coleta["id"],
                coleta["base"],
                coleta["base"],
                coleta["fonte"],
                mantidos,
            ),
        )

    conn.commit()
    return json_resposta({"ok": True, "concluidaEm": concluida_em})


def tratar_descartar_coleta(coleta_id: int) -> Response:
    """Processa POST /api/coletas/<id>/descartar."""
    conn = obter_db()
    with conn.cursor() as cur:
        coleta = _buscar_coleta(cur, coleta_id)
        if coleta is None:
            return erro_json("Coleta não encontrada.", 404)
        if coleta["situacao"] == "ok":
            return erro_json("Coleta já concluída não pode ser descartada.", 409)

        if coleta["situacao"] == "pendente":
            cur.execute(
                "UPDATE coleta SET situacao = 'descartada' WHERE id = %s AND situacao = 'pendente'",
                (coleta["id"],),
            )
            if cur.rowcount != 1:
                conn.rollback()
                return erro_json(
                    "Coleta já concluída ou alterada; não pode ser descartada.",
                    409,
                )

        cur.execute(
            """
            DELETE FROM alteracao
            WHERE coleta = %s
              AND EXISTS (SELECT 1 FROM coleta WHERE id = %s AND situacao = 'descartada')
            """,
            (coleta["id"], coleta["id"]),
        )
        cur.execute(
            """
            DELETE FROM retrato
            WHERE coleta = %s
              AND EXISTS (SELECT 1 FROM coleta WHERE id = %s AND situacao = 'descartada')
            """,
            (coleta["id"], coleta["id"]),
        )
    conn.commit()
    return json_resposta({"ok": True})


def _apagar_coletas(
    cur: psycopg.Cursor[dict[str, Any]], coleta_id: int, *, manter: int | None = None
) -> None:
    """Apaga a coleta e descarta as pendentes calculadas sobre ela (exceto `manter`)."""
    cur.execute(
        """
        SELECT id FROM coleta
        WHERE id = %s OR (base = %s AND situacao = 'pendente' AND id IS DISTINCT FROM %s)
        """,
        (coleta_id, coleta_id, manter),
    )
    ids = [r["id"] for r in cur.fetchall()]
    cur.execute("DELETE FROM alteracao WHERE coleta = ANY(%s)", (ids,))
    cur.execute("DELETE FROM retrato WHERE coleta = ANY(%s)", (ids,))
    cur.execute(
        "UPDATE coleta SET situacao = 'descartada' WHERE id = ANY(%s) AND id <> %s",
        (ids, coleta_id),
    )
    # Pendentes que substituiriam a coleta apagada perdem o alvo.
    cur.execute(
        """
        UPDATE coleta SET situacao = 'descartada'
        WHERE substitui = %s AND situacao = 'pendente' AND id IS DISTINCT FROM %s
        """,
        (coleta_id, manter),
    )
    cur.execute("DELETE FROM coleta WHERE id = %s", (coleta_id,))


def tratar_apagar_coleta(coleta_id: int) -> Response:
    """Processa DELETE /api/coletas/<id>: apaga uma coleta enviada por engano.

    Uma coleta concluída só pode ser apagada se for a mais recente da sua fonte, porque a
    seguinte seria calculada contra ela. Ao apagá-la, a coleta concluída anterior volta a ser a
    atual; por isso o retrato dela precisa existir. Coletas pendentes que tinham esta como base
    deixam de poder ser concluídas e são descartadas junto.
    """
    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM coleta WHERE id = %s FOR UPDATE", (coleta_id,))
        coleta = _buscar_coleta(cur, coleta_id)
        if coleta is None:
            conn.rollback()
            return erro_json("Coleta não encontrada.", 404)

        if coleta["situacao"] == "ok":
            cur.execute(
                """
                SELECT id FROM coleta
                WHERE fonte = %s AND situacao = 'ok'
                ORDER BY id DESC
                LIMIT 2
                """,
                (coleta["fonte"],),
            )
            ultimas = [r["id"] for r in cur.fetchall()]
            if not ultimas or ultimas[0] != coleta["id"]:
                conn.rollback()
                return erro_json(
                    "Só é possível apagar a coleta mais recente da planilha.", 409
                )
            if len(ultimas) > 1:
                cur.execute("SELECT 1 FROM retrato WHERE coleta = %s", (ultimas[1],))
                if cur.fetchone() is None:
                    conn.rollback()
                    return erro_json(
                        "O retrato da coleta anterior não existe mais; "
                        "apagar esta deixaria a planilha sem base de comparação.",
                        409,
                    )

        _apagar_coletas(cur, coleta["id"])
    conn.commit()
    return json_resposta({"ok": True})


def tratar_listar_coletas(req: Request) -> Response:
    """Processa GET /api/coletas."""
    fonte_param = req.args.get("fonte", "").strip()
    limite_param = req.args.get("limite", "").strip()

    if fonte_param and not validar_id_consulta(fonte_param):
        return erro_json("Identificador de fonte inválido.", 400)

    limite = LIMITE_COLETAS_MAX
    if limite_param:
        parsed = validar_inteiro_positivo(limite_param)
        if parsed is None:
            return erro_json("Parâmetro 'limite' inválido.", 400)
        limite = min(parsed, LIMITE_COLETAS_MAX)

    conn = obter_db()
    with conn.cursor() as cur:
        if fonte_param:
            cur.execute(
                """
                SELECT id, fonte, criada_em, concluida_em, situacao, base, arquivo_nome,
                       impressao, linhas, incluidos, removidos, alterados, avisos
                FROM coleta WHERE fonte = %s ORDER BY id DESC LIMIT %s
                """,
                (fonte_param, limite),
            )
        else:
            cur.execute(
                """
                SELECT id, fonte, criada_em, concluida_em, situacao, base, arquivo_nome,
                       impressao, linhas, incluidos, removidos, alterados, avisos
                FROM coleta ORDER BY id DESC LIMIT %s
                """,
                (limite,),
            )
        linhas = cur.fetchall()

    return json_resposta({"coletas": [mapear_coleta(l) for l in linhas]})


def _montar_filtros_alteracoes(
    req: Request,
) -> tuple[bool, str | Response, list[Any], int]:
    fonte_param = req.args.get("fonte", "").strip()
    tipo_param = req.args.get("tipo", "").strip()
    coleta_param = req.args.get("coleta", "").strip()
    busca_param = req.args.get("busca", "").strip()
    pagina_param = req.args.get("pagina", "").strip()

    condicoes: list[str] = ["c.situacao = 'ok'"]
    params: list[Any] = []

    if fonte_param:
        if not validar_id_consulta(fonte_param):
            return False, erro_json("Identificador de fonte inválido.", 400), [], 1
        condicoes.append("a.fonte = %s")
        params.append(fonte_param)

    if tipo_param:
        if tipo_param not in TIPOS_VALIDOS:
            return False, erro_json("Parâmetro 'tipo' inválido.", 400), [], 1
        condicoes.append("a.tipo = %s")
        params.append(tipo_param)

    if coleta_param:
        coleta_id = validar_inteiro_positivo(coleta_param)
        if coleta_id is None:
            return False, erro_json("Parâmetro 'coleta' inválido.", 400), [], 1
        condicoes.append("a.coleta = %s")
        params.append(coleta_id)

    if busca_param:
        if len(busca_param) > 255:
            return (
                False,
                erro_json("Parâmetro 'busca' excede o tamanho máximo.", 400),
                [],
                1,
            )
        condicoes.append("a.busca = %s")
        params.append(busca_param)

    pagina_solicitada = 1
    if pagina_param:
        parsed_pag = validar_inteiro_positivo(pagina_param)
        if parsed_pag is not None:
            pagina_solicitada = parsed_pag

    where_sql = f"WHERE {' AND '.join(condicoes)}"
    return True, where_sql, params, pagina_solicitada


def _mapear_alteracao_consulta(r: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": r["id"],
        "coleta": r["coleta"],
        "fonte": r["fonte"],
        "chave": r["chave"],
        "busca": r["busca"],
        "tipo": r["tipo"],
        "campo": r["campo"],
        "antes": r["antes"],
        "depois": r["depois"],
        "concluidaEm": r["concluida_em"],
        "criadaEm": r["criada_em"],
    }


def tratar_listar_alteracoes(req: Request) -> Response:
    """Processa GET /api/alteracoes."""
    ok, where_ou_resp, params, pagina_solicitada = _montar_filtros_alteracoes(req)
    if not ok or isinstance(where_ou_resp, Response):
        assert isinstance(where_ou_resp, Response)
        return where_ou_resp

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute(
            f"SELECT COUNT(*) AS total FROM alteracao a JOIN coleta c ON c.id = a.coleta {where_ou_resp}",
            params,
        )
        contagem = cur.fetchone()
        total = int(contagem["total"]) if contagem is not None else 0
        total_paginas = max(1, math.ceil(total / POR_PAGINA))
        pagina = min(max(1, pagina_solicitada), total_paginas)
        offset = (pagina - 1) * POR_PAGINA

        cur.execute(
            f"""
            SELECT a.id, a.coleta, a.fonte, a.chave, a.busca, a.tipo, a.campo, a.antes, a.depois,
                   c.concluida_em, c.criada_em
            FROM alteracao a
            JOIN coleta c ON c.id = a.coleta
            {where_ou_resp}
            ORDER BY a.id DESC
            LIMIT %s OFFSET %s
            """,
            [*params, POR_PAGINA, offset],
        )
        linhas = cur.fetchall()

    return json_resposta(
        {
            "alteracoes": [_mapear_alteracao_consulta(l) for l in linhas],
            "total": total,
            "pagina": pagina,
            "porPagina": POR_PAGINA,
            "totalPaginas": total_paginas,
        }
    )


def tratar_exportar_alteracoes(req: Request) -> Response:
    """Processa GET /api/alteracoes/exportar."""
    ok, where_ou_resp, params, _ = _montar_filtros_alteracoes(req)
    if not ok or isinstance(where_ou_resp, Response):
        assert isinstance(where_ou_resp, Response)
        return where_ou_resp

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute(
            f"""
            SELECT a.id, a.coleta, a.fonte, a.chave, a.busca, a.tipo, a.campo, a.antes, a.depois,
                   c.concluida_em, c.criada_em
            FROM alteracao a
            JOIN coleta c ON c.id = a.coleta
            {where_ou_resp}
            ORDER BY a.id DESC
            LIMIT %s
            """,
            [*params, LIMITE_EXPORTACAO_ALTERACOES + 1],
        )
        linhas = cur.fetchall()

    truncado = len(linhas) > LIMITE_EXPORTACAO_ALTERACOES
    linhas = linhas[:LIMITE_EXPORTACAO_ALTERACOES]
    cabecalhos = {"X-Truncado": "1"} if truncado else None
    return json_resposta(
        {
            "alteracoes": [_mapear_alteracao_consulta(l) for l in linhas],
            "truncado": truncado,
        },
        200,
        cabecalhos,
    )
