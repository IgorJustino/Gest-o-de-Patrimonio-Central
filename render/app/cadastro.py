"""Rotas de cargas, cadastro de bens e ocorrências."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import psycopg
from flask import Flask, Request, Response, request
from psycopg.types.json import Jsonb
from werkzeug.routing import PathConverter

from .banco import obter_db
from .fontes import CAMPOS_VALIDOS
from .http_util import (
    MAX_SAFE_INTEGER,
    eh_inteiro_seguro,
    erro_json,
    json_resposta,
    ler_json_corpo,
    tem_caractere_invalido,
    validar_id_consulta,
    validar_inteiro_positivo,
)

MAX_ITENS_CHAMADA = 1000
POR_PAGINA = 50
LIMITE_CARGAS = 200
LIMITE_EXPORTACAO_OCORRENCIAS = 20000
MAX_TERMOS_BUSCA = 20
LIMITE_NUMERO = 255
LOCK_CONCLUSAO_CADASTRO = 839201476
CAMPOS_COMPARAVEIS = CAMPOS_VALIDOS - {"patrimonio"}
TIPOS_OCORRENCIA = {"repetido", "ausente_principal", "rejeitado_principal", "sem_numero"}
# Geradas na conclusão, ao comparar a carga com o cadastro (RN80, RN82).
TIPOS_OCORRENCIA_CADASTRO = {"vago_cadastrado", "repetido_cadastrado"}

# Mesmos caracteres invisíveis e espaços de limpar() no núcleo TypeScript.
INVISIVEIS = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060\ufeff]")
ESPACOS = re.compile(r"[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+")
NUMERICO = re.compile(r"([0-9]+)(?:\.0+)?")
NAO_ALFANUMERICO = re.compile(r"[^a-z0-9]+")

FILTROS_BENS = {
    "": "TRUE",
    "acervo": "acervo",
    "acervo_sem_complemento": "acervo AND complementos = '{}'::jsonb",
    "ausentes": "NOT presente",
    "vagos": "vago",
}
ORDEM_NUMERO = """
CASE WHEN numero ~ '^[0-9]+$' THEN length(numero) END NULLS LAST, numero COLLATE "C"
"""
ULTIMA_CARGA = "WHERE situacao = 'ok' ORDER BY concluida_em DESC, id DESC LIMIT 1"
COLUNAS_OCORRENCIA = "o.id, o.carga, o.tipo, o.fonte, o.numero, o.patrimonio, o.linha, o.descricao, o.dados"


def _limpar(texto: str) -> str:
    texto = unicodedata.normalize("NFC", texto)
    texto = INVISIVEIS.sub("", texto).replace("_x000D_", "").replace("\r", "")
    return ESPACOS.sub(" ", texto).strip(" ")


def _sem_marcas(texto: str, forma: str) -> str:
    return "".join(
        letra for letra in unicodedata.normalize(forma, texto)
        if not unicodedata.category(letra).startswith("M")
    )


def _sem_acento(texto: str) -> str:
    texto = _sem_marcas(_limpar(texto), "NFKD").lower().replace("ß", "ss")
    return NAO_ALFANUMERICO.sub(" ", texto).strip(" ")


def _chave_busca(texto: str) -> str:
    texto = _limpar(texto)
    correspondencia = NUMERICO.fullmatch(texto)
    if correspondencia is not None:
        return correspondencia[1].lstrip("0") or "0"
    return _limpar(_sem_marcas(texto.lower().replace("ß", "ss"), "NFD")) or texto


def _escapar_like(termo: str) -> str:
    return termo.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _iso_utc(momento: datetime) -> str:
    return momento.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _mapear_carga(carga: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": carga["id"],
        "criadaEm": _iso_utc(carga["criada_em"]),
        "concluidaEm": _iso_utc(carga["concluida_em"]) if carga["concluida_em"] else None,
        "situacao": carga["situacao"],
        "fontePrincipal": carga["fonte_principal"],
        "coletaPrincipal": carga["coleta_principal"],
        "complementares": carga["complementares"],
        "bens": carga["bens"],
        "vagos": carga["vagos"],
        "ocorrencias": carga["ocorrencias"],
        "incluidos": carga["incluidos"],
        "alterados": carga["alterados"],
        "ausentes": carga["ausentes"],
        "reaparecidos": carga["reaparecidos"],
    }


def _mapear_bem(bem: dict[str, Any]) -> dict[str, Any]:
    return {
        "numero": bem["numero"],
        "patrimonio": bem["patrimonio"],
        "campos": {campo: bem[campo] for campo in sorted(CAMPOS_COMPARAVEIS) if bem[campo] is not None},
        "conta": bem["conta"],
        "acervo": bem["acervo"],
        "presente": bem["presente"],
        "dados": bem["dados"],
        "complementos": bem["complementos"],
        "criadoEm": _iso_utc(bem["criado_em"]),
        "atualizadoEm": _iso_utc(bem["atualizado_em"]),
    }


def _mapear_vago(numero: dict[str, Any]) -> dict[str, Any]:
    return {
        "numero": numero["numero"],
        "patrimonio": numero["patrimonio"],
        "campos": {},
        "conta": None,
        "acervo": False,
        "presente": False,
        "dados": {},
        "complementos": {},
        "criadoEm": _iso_utc(numero["criado_em"]),
        "atualizadoEm": _iso_utc(numero["atualizado_em"]),
    }


def _texto_valido(valor: Any) -> bool:
    return isinstance(valor, str) and not tem_caractere_invalido(valor)


def _numero_valido(valor: Any) -> bool:
    return _texto_valido(valor) and 0 < len(valor) <= LIMITE_NUMERO and bool(_limpar(valor))


def _fonte_valida(valor: Any) -> bool:
    return isinstance(valor, str) and validar_id_consulta(valor)


def _inteiro_positivo(valor: Any) -> bool:
    return eh_inteiro_seguro(valor) and valor > 0


def _mapa_texto_valido(valor: Any) -> bool:
    return isinstance(valor, dict) and all(
        _texto_valido(chave) and _texto_valido(texto) for chave, texto in valor.items()
    )


def _montar_item(item: Any, tipo: str) -> dict[str, Any] | None:
    if (
        not isinstance(item, dict)
        or not _numero_valido(item.get("numero"))
        or not _texto_valido(item.get("patrimonio"))
        or not _inteiro_positivo(item.get("linha"))
    ):
        return None

    campos_item = ("numero", "patrimonio", "linha")
    if tipo == "vago":
        return {campo: item[campo] for campo in campos_item}

    campos = item.get("campos")
    conta = item.get("conta")
    complementos = item.get("complementos")
    if (
        not _mapa_texto_valido(campos)
        or campos.keys() - CAMPOS_COMPARAVEIS
        or (conta is not None and not _texto_valido(conta))
        or not isinstance(item.get("acervo"), bool)
        or not _mapa_texto_valido(item.get("dados"))
        or not isinstance(complementos, dict)
        or not all(_fonte_valida(fonte) and _mapa_texto_valido(dados)
                   for fonte, dados in complementos.items())
        or not _texto_valido(item.get("textoBusca"))
    ):
        return None

    return {
        **{campo: item[campo] for campo in campos_item},
        "campos": campos,
        "conta": conta,
        "acervo": item["acervo"],
        "dados": item["dados"],
        "complementos": complementos,
        "textoBusca": item["textoBusca"],
    }


def _validar_ocorrencia(item: Any) -> bool:
    if not isinstance(item, dict):
        return False
    tipo = item.get("tipo")
    numero = item.get("numero")
    return (
        isinstance(tipo, str)
        and tipo in TIPOS_OCORRENCIA
        and (numero is None if tipo == "sem_numero" else _numero_valido(numero))
        and _fonte_valida(item.get("fonte"))
        and _texto_valido(item.get("patrimonio"))
        and _inteiro_positivo(item.get("linha"))
        and _texto_valido(item.get("descricao"))
        and _mapa_texto_valido(item.get("dados"))
    )


def _coletas_sao_atuais(cur: psycopg.Cursor, coletas: dict[str, int]) -> bool:
    # A publicação de coletas usa o mesmo bloqueio na fonte. O bloqueio nas
    # coletas referenciadas também impede que sejam apagadas durante a validação.
    cur.execute("SELECT id FROM fonte WHERE id = ANY(%s) ORDER BY id FOR UPDATE", (list(coletas),))
    cur.execute(
        "SELECT id FROM coleta WHERE id = ANY(%s) ORDER BY id FOR KEY SHARE",
        (list(coletas.values()),),
    )
    cur.execute(
        """
        SELECT f.id AS fonte, atual.id
        FROM fonte f
        CROSS JOIN LATERAL (
          SELECT id FROM coleta WHERE fonte = f.id AND situacao = 'ok' ORDER BY id DESC LIMIT 1
        ) atual
        WHERE f.id = ANY(%s)
        """,
        (list(coletas),),
    )
    return coletas == {linha["fonte"]: linha["id"] for linha in cur}


def _bloquear_carga(cur: psycopg.Cursor, carga_id: int) -> dict[str, Any] | Response:
    cur.execute("SELECT * FROM carga WHERE id = %s FOR UPDATE", (carga_id,))
    carga = cur.fetchone()
    if carga is None:
        return erro_json("Carga não encontrada.", 404)
    return carga


def _bloquear_carga_pendente(cur: psycopg.Cursor, carga_id: int) -> dict[str, Any] | Response:
    carga = _bloquear_carga(cur, carga_id)
    if isinstance(carga, Response):
        return carga
    if carga["situacao"] != "pendente":
        return erro_json("Somente cargas pendentes podem ser alteradas.", 409)
    return carga


def tratar_criar_carga(req: Request) -> Response:
    corpo = ler_json_corpo(req)
    if corpo is None:
        return erro_json("Corpo JSON inválido.", 400)

    fonte = corpo.get("fontePrincipal")
    if not _fonte_valida(fonte):
        return erro_json("Identificador de fonte principal inválido.", 400)
    coleta = corpo.get("coletaPrincipal")
    if not _inteiro_positivo(coleta):
        return erro_json("Identificador de coleta principal inválido.", 400)

    coletas = {fonte: coleta}
    complementares = corpo.get("complementares")
    if not isinstance(complementares, list):
        return erro_json("Informe a lista 'complementares'.", 400)
    complementares_validas = []
    for item in complementares:
        if (
            not isinstance(item, dict)
            or not _fonte_valida(item.get("fonte"))
            or not _inteiro_positivo(item.get("coleta"))
        ):
            return erro_json("Fonte ou coleta complementar inválida.", 400)
        if item["fonte"] in coletas:
            return erro_json("A mesma fonte foi informada mais de uma vez.", 400)
        coletas[item["fonte"]] = item["coleta"]
        complementares_validas.append({"fonte": item["fonte"], "coleta": item["coleta"]})

    contagens = [corpo.get(campo) for campo in ("bens", "vagos", "ocorrencias")]
    if not all(eh_inteiro_seguro(valor) and valor >= 0 for valor in contagens):
        return erro_json("Contagens de carga devem ser inteiros não negativos.", 400)

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute(
            """
            WITH descartadas AS (
              UPDATE carga SET situacao = 'descartada'
              WHERE situacao = 'pendente' AND criada_em < now() - interval '24 hours'
              RETURNING id
            ), itens_removidos AS (
              DELETE FROM carga_item WHERE carga IN (SELECT id FROM descartadas)
            )
            DELETE FROM ocorrencia WHERE carga IN (SELECT id FROM descartadas)
            """
        )
        if not _coletas_sao_atuais(cur, coletas):
            conn.commit()
            return erro_json("Outra publicação ocorreu; simule a carga novamente.", 409)

        cur.execute(
            """
            INSERT INTO carga (fonte_principal, coleta_principal, complementares, bens, vagos, ocorrencias)
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (fonte, coleta, Jsonb(complementares_validas), *contagens),
        )
        inserida = cur.fetchone()
    conn.commit()
    assert inserida is not None
    return json_resposta(inserida, 201)


def tratar_enviar_itens_carga(req: Request, carga_id: int) -> Response:
    corpo = ler_json_corpo(req)
    if corpo is None or not all(isinstance(corpo.get(campo), list) for campo in ("bens", "vagos")):
        return erro_json("Informe as listas 'bens' e 'vagos'.", 400)
    if len(corpo["bens"]) + len(corpo["vagos"]) > MAX_ITENS_CHAMADA:
        return erro_json(f"Máximo de {MAX_ITENS_CHAMADA} itens por chamada.", 400)

    itens = []
    for tipo, lista in (("bem", corpo["bens"]), ("vago", corpo["vagos"])):
        for indice, item in enumerate(lista):
            payload = _montar_item(item, tipo)
            if payload is None:
                return erro_json(f"Item {indice} do tipo '{tipo}' inválido.", 400)
            itens.append((carga_id, tipo, payload["numero"], Jsonb(payload)))

    conn = obter_db()
    try:
        with conn.cursor() as cur:
            carga = _bloquear_carga_pendente(cur, carga_id)
            if isinstance(carga, Response):
                return carga
            cur.executemany(
                "INSERT INTO carga_item (carga, tipo, numero, payload) VALUES (%s, %s, %s, %s)",
                itens,
            )
        conn.commit()
    except psycopg.errors.UniqueViolation:
        conn.rollback()
        return erro_json("Número de patrimônio repetido na carga.", 400)
    return json_resposta({"inseridos": len(itens)})


def tratar_enviar_ocorrencias_carga(req: Request, carga_id: int) -> Response:
    corpo = ler_json_corpo(req)
    if corpo is None or not isinstance(corpo.get("ocorrencias"), list):
        return erro_json("Informe a lista 'ocorrencias'.", 400)
    if len(corpo["ocorrencias"]) > MAX_ITENS_CHAMADA:
        return erro_json(f"Máximo de {MAX_ITENS_CHAMADA} ocorrências por chamada.", 400)

    ocorrencias = []
    for indice, item in enumerate(corpo["ocorrencias"]):
        if not _validar_ocorrencia(item):
            return erro_json(f"Ocorrência {indice} inválida.", 400)
        ocorrencias.append((
            carga_id, item["tipo"], item["fonte"], item.get("numero"), item["patrimonio"],
            item["linha"], item["descricao"], Jsonb(item["dados"]),
        ))

    conn = obter_db()
    with conn.cursor() as cur:
        carga = _bloquear_carga_pendente(cur, carga_id)
        if isinstance(carga, Response):
            return carga
        cur.executemany(
            """
            INSERT INTO ocorrencia (carga, tipo, fonte, numero, patrimonio, linha, descricao, dados)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            ocorrencias,
        )
    conn.commit()
    return json_resposta({"inseridas": len(ocorrencias)})


def _contagens_conferem(cur: psycopg.Cursor, carga: dict[str, Any]) -> bool:
    cur.execute(
        """
        SELECT count(*) FILTER (WHERE tipo = 'bem') AS bens,
               count(*) FILTER (WHERE tipo = 'vago') AS vagos,
               (SELECT count(*) FROM ocorrencia WHERE carga = %s) AS ocorrencias
        FROM carga_item WHERE carga = %s
        """,
        (carga["id"], carga["id"]),
    )
    recebidas = cur.fetchone()
    assert recebidas is not None
    return all(recebidas[campo] == carga[campo] for campo in recebidas)


BENS_DA_CARGA = """
SELECT numero, payload->>'patrimonio' AS patrimonio,
       payload->'campos'->>'descricao' AS descricao,
       payload->'campos'->>'localizacao' AS localizacao,
       payload->'campos'->>'unidade' AS unidade,
       payload->'campos'->>'situacao' AS situacao,
       payload->>'conta' AS conta, (payload->>'acervo')::boolean AS acervo,
       payload->'dados' AS dados, payload->'complementos' AS complementos,
       payload->>'textoBusca' AS texto_busca, (payload->>'linha')::bigint AS linha
FROM carga_item WHERE carga = %s AND tipo = 'bem'
"""


def _registrar_alteracoes(
    cur: psycopg.Cursor, carga_id: int, momento: datetime
) -> dict[str, int]:
    cur.execute(
        f"""
        WITH itens AS ({BENS_DA_CARGA}), eventos AS (
          INSERT INTO evento_bem (bem, carga, tipo, campo, antes, depois, momento)
          SELECT b.id, %s,
                 CASE WHEN d.campo IS NULL THEN 'reaparecido' ELSE 'alterado' END,
                 d.campo, d.antes, d.depois, %s
          FROM itens i
          JOIN bem b USING (numero)
          CROSS JOIN LATERAL (
            SELECT campo, antes, depois
            FROM (VALUES
              ('descricao', b.descricao, i.descricao),
              ('localizacao', b.localizacao, i.localizacao),
              ('unidade', b.unidade, i.unidade),
              ('situacao', b.situacao, i.situacao),
              ('conta', b.conta, i.conta),
              ('acervo', b.acervo::text, i.acervo::text)
            ) AS campos(campo, antes, depois)
            WHERE antes IS DISTINCT FROM depois

            UNION ALL
            SELECT 'dados:' || coalesce(a.key, n.key), a.value #>> '{{}}', n.value #>> '{{}}'
            FROM jsonb_each(b.dados) a
            FULL JOIN jsonb_each(i.dados) n USING (key)
            WHERE b.dados IS DISTINCT FROM i.dados AND a.value IS DISTINCT FROM n.value

            UNION ALL
            SELECT coalesce(fonte_antiga.key, fonte_nova.key) || ':' || colunas.campo,
                   colunas.antes, colunas.depois
            FROM jsonb_each(b.complementos) fonte_antiga
            FULL JOIN jsonb_each(i.complementos) fonte_nova USING (key)
            CROSS JOIN LATERAL (
              SELECT coalesce(a.key, n.key) AS campo,
                     a.value #>> '{{}}' AS antes, n.value #>> '{{}}' AS depois
              FROM jsonb_each(fonte_antiga.value) a
              FULL JOIN jsonb_each(fonte_nova.value) n USING (key)
              WHERE a.value IS DISTINCT FROM n.value
            ) colunas
            WHERE b.complementos IS DISTINCT FROM i.complementos
              AND fonte_antiga.value IS DISTINCT FROM fonte_nova.value

            UNION ALL
            SELECT NULL, NULL, NULL WHERE NOT b.presente
          ) d
          RETURNING bem, tipo
        )
        SELECT count(DISTINCT bem) FILTER (WHERE tipo = 'alterado') AS alterados,
               count(*) FILTER (WHERE tipo = 'reaparecido') AS reaparecidos
        FROM eventos
        """,
        (carga_id, carga_id, momento),
    )
    contagens = cur.fetchone()
    assert contagens is not None
    return contagens


def _registrar_ocorrencias_cadastro(cur: psycopg.Cursor, carga_id: int) -> int:
    """Compara a carga com os bens presentes no cadastro (RN80 e RN82)."""
    cur.execute(
        """
        INSERT INTO ocorrencia (carga, tipo, fonte, numero, patrimonio, linha, descricao, dados)
        SELECT c.id, 'vago_cadastrado', c.fonte_principal, b.numero, b.patrimonio,
               (i.payload->>'linha')::bigint,
               'Número ' || b.patrimonio || ' passou a constar como VAGO na fonte principal. '
               || 'O bem foi preservado como ausente para revisão.',
               b.dados
        FROM carga c
        JOIN carga_item i ON i.carga = c.id AND i.tipo = 'vago'
        JOIN bem b ON b.numero = i.numero AND b.presente
        WHERE c.id = %(carga)s
        UNION ALL
        SELECT c.id, 'repetido_cadastrado', c.fonte_principal, b.numero, b.patrimonio, r.linha,
               'Número ' || b.patrimonio || ' repetido na última carga; '
               || 'dados anteriores mantidos e bem continua presente.',
               b.dados
        FROM carga c
        JOIN (
          SELECT numero, min(linha) AS linha FROM ocorrencia o
          WHERE o.carga = %(carga)s AND o.tipo = 'repetido'
            AND o.fonte = (SELECT fonte_principal FROM carga WHERE id = %(carga)s)
          GROUP BY numero
        ) r ON true
        JOIN bem b ON b.numero = r.numero AND b.presente
        WHERE c.id = %(carga)s
        """,
        {"carga": carga_id},
    )
    return cur.rowcount


def _atualizar_cadastro(
    cur: psycopg.Cursor, carga_id: int, momento: datetime
) -> dict[str, int]:
    cur.execute(
        """
        INSERT INTO numero (numero, patrimonio, vago, criado_em, atualizado_em)
        SELECT numero, payload->>'patrimonio', tipo = 'vago', %s, %s
        FROM carga_item WHERE carga = %s
        ON CONFLICT (numero) DO UPDATE
        SET patrimonio = EXCLUDED.patrimonio, vago = EXCLUDED.vago, atualizado_em = EXCLUDED.atualizado_em
        WHERE (numero.patrimonio, numero.vago) IS DISTINCT FROM (EXCLUDED.patrimonio, EXCLUDED.vago)
        """,
        (momento, momento, carga_id),
    )
    ocorrencias_cadastro = _registrar_ocorrencias_cadastro(cur, carga_id)
    contagens = _registrar_alteracoes(cur, carga_id, momento)

    cur.execute(
        f"""
        WITH itens AS ({BENS_DA_CARGA}), incluidos AS (
          INSERT INTO bem (
            numero, patrimonio, descricao, localizacao, unidade, situacao, conta, acervo, presente,
            dados, complementos, texto_busca, linha, carga_inclusao, carga_atualizacao, criado_em, atualizado_em
          )
          SELECT numero, patrimonio, descricao, localizacao, unidade, situacao, conta, acervo, true,
                 dados, complementos, texto_busca, linha, %s, %s, %s, %s
          FROM itens i WHERE NOT EXISTS (SELECT 1 FROM bem b WHERE b.numero = i.numero)
          RETURNING id
        ), atualizados AS (
          UPDATE bem b
          SET patrimonio = i.patrimonio, descricao = i.descricao, localizacao = i.localizacao,
              unidade = i.unidade, situacao = i.situacao, conta = i.conta, acervo = i.acervo,
              presente = true, dados = i.dados, complementos = i.complementos, texto_busca = i.texto_busca,
              linha = i.linha,
              -- linha, patrimônio e texto de busca não geram evento: sozinhos, não contam como atualização.
              carga_atualizacao = CASE WHEN NOT b.presente OR
                  (b.descricao, b.localizacao, b.unidade, b.situacao, b.conta, b.acervo, b.dados, b.complementos)
                  IS DISTINCT FROM
                  (i.descricao, i.localizacao, i.unidade, i.situacao, i.conta, i.acervo, i.dados, i.complementos)
                THEN %s ELSE b.carga_atualizacao END,
              atualizado_em = CASE WHEN NOT b.presente OR
                  (b.descricao, b.localizacao, b.unidade, b.situacao, b.conta, b.acervo, b.dados, b.complementos)
                  IS DISTINCT FROM
                  (i.descricao, i.localizacao, i.unidade, i.situacao, i.conta, i.acervo, i.dados, i.complementos)
                THEN %s ELSE b.atualizado_em END
          FROM itens i
          WHERE b.numero = i.numero
            AND (NOT b.presente OR
                 (b.patrimonio, b.descricao, b.localizacao, b.unidade, b.situacao, b.conta, b.acervo,
                  b.dados, b.complementos, b.texto_busca, b.linha)
                 IS DISTINCT FROM
                 (i.patrimonio, i.descricao, i.localizacao, i.unidade, i.situacao, i.conta, i.acervo,
                  i.dados, i.complementos, i.texto_busca, i.linha))
        ), ausentes AS (
          UPDATE bem b
          SET presente = false, carga_atualizacao = %s, atualizado_em = %s
          WHERE b.presente AND NOT EXISTS (
            SELECT 1 FROM itens i WHERE i.numero = b.numero
          ) AND NOT EXISTS (
            -- RN82: número repetido na principal mantém o bem com os dados da última carga válida.
            SELECT 1 FROM ocorrencia o
            WHERE o.carga = %s AND o.tipo = 'repetido_cadastrado' AND o.numero = b.numero
          )
          RETURNING id
        ), eventos AS (
          INSERT INTO evento_bem (bem, carga, tipo, momento)
          SELECT id, %s, 'incluido', %s FROM incluidos
          UNION ALL
          SELECT id, %s, 'ausente', %s FROM ausentes
          RETURNING tipo
        )
        SELECT count(*) FILTER (WHERE tipo = 'incluido') AS incluidos,
               count(*) FILTER (WHERE tipo = 'ausente') AS ausentes
        FROM eventos
        """,
        (
            carga_id, carga_id, carga_id, momento, momento,
            carga_id, momento, carga_id, momento, carga_id,
            carga_id, momento, carga_id, momento,
        ),
    )
    transicoes = cur.fetchone()
    assert transicoes is not None
    return {**contagens, **transicoes, "ocorrencias_cadastro": ocorrencias_cadastro}


def tratar_concluir_carga(carga_id: int) -> Response:
    conn = obter_db()
    with conn.cursor() as cur:
        # Cada conclusão substitui a visão de presença de todo o cadastro.
        cur.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK_CONCLUSAO_CADASTRO,))
        carga = _bloquear_carga_pendente(cur, carga_id)
        if isinstance(carga, Response):
            return carga

        coletas = {item["fonte"]: item["coleta"] for item in carga["complementares"]}
        coletas[carga["fonte_principal"]] = carga["coleta_principal"]
        if not _coletas_sao_atuais(cur, coletas):
            return erro_json("Outra publicação ocorreu; simule a carga novamente.", 409)
        if not _contagens_conferem(cur, carga):
            return erro_json("As contagens recebidas divergem das declaradas para a carga.", 400)

        momento = datetime.now(UTC)
        contagens = _atualizar_cadastro(cur, carga_id, momento)
        cur.execute("DELETE FROM carga_item WHERE carga = %s", (carga_id,))
        cur.execute(
            """
            UPDATE carga
            SET situacao = 'ok', concluida_em = %(momento)s, incluidos = %(incluidos)s,
                alterados = %(alterados)s, ausentes = %(ausentes)s, reaparecidos = %(reaparecidos)s,
                ocorrencias = ocorrencias + %(ocorrencias_cadastro)s
            WHERE id = %(carga_id)s
            RETURNING *
            """,
            {**contagens, "momento": momento, "carga_id": carga_id},
        )
        carga = cur.fetchone()
    conn.commit()
    assert carga is not None
    return json_resposta(_mapear_carga(carga))


def tratar_descartar_carga(carga_id: int) -> Response:
    conn = obter_db()
    with conn.cursor() as cur:
        carga = _bloquear_carga(cur, carga_id)
        if isinstance(carga, Response):
            return carga
        if carga["situacao"] == "ok":
            return erro_json("Carga já concluída não pode ser descartada.", 409)
        if carga["situacao"] == "pendente":
            cur.execute("UPDATE carga SET situacao = 'descartada' WHERE id = %s", (carga_id,))
            cur.execute("DELETE FROM carga_item WHERE carga = %s", (carga_id,))
            cur.execute("DELETE FROM ocorrencia WHERE carga = %s", (carga_id,))
    conn.commit()
    return json_resposta({"ok": True})


def tratar_listar_cargas() -> Response:
    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute("SELECT * FROM carga ORDER BY id DESC LIMIT %s", (LIMITE_CARGAS,))
        cargas = [_mapear_carga(carga) for carga in cur]
    return json_resposta({"cargas": cargas})


def _inteiro_da_consulta(valor: str) -> int | None:
    valor = valor.lstrip("0")
    if len(valor) > len(str(MAX_SAFE_INTEGER)):
        return None
    return validar_inteiro_positivo(valor)


def _pagina_solicitada(req: Request) -> int:
    return _inteiro_da_consulta(req.args.get("pagina", "").strip()) or 1


def _consultar_pagina(
    cur: psycopg.Cursor,
    origem: str,
    condicao: str,
    parametros: list[Any],
    colunas: str,
    ordem: str,
    solicitada: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    cur.execute(f"SELECT count(*) AS total FROM {origem} WHERE {condicao}", parametros)
    contagem = cur.fetchone()
    assert contagem is not None
    total = contagem["total"]
    total_paginas = max(1, (total + POR_PAGINA - 1) // POR_PAGINA)
    pagina = min(solicitada, total_paginas)
    cur.execute(
        f"""
        SELECT {colunas} FROM {origem} WHERE {condicao}
        ORDER BY {ordem} LIMIT %s OFFSET %s
        """,
        (*parametros, POR_PAGINA, (pagina - 1) * POR_PAGINA),
    )
    return cur.fetchall(), {"total": total, "pagina": pagina, "totalPaginas": total_paginas}


def tratar_listar_cadastro(req: Request) -> Response:
    filtro = req.args.get("filtro", "").strip()
    if filtro not in FILTROS_BENS:
        return erro_json("Parâmetro 'filtro' inválido.", 400)
    q = req.args.get("q", "")
    if tem_caractere_invalido(q):
        return erro_json("Parâmetro 'q' inválido.", 400)

    vagos = filtro == "vagos"
    condicao = FILTROS_BENS[filtro]
    parametros: list[Any] = []
    if _limpar(q):
        parametros.append(_chave_busca(q))
        # A normalização já troca símbolos por espaço; o escape é só uma garantia a mais.
        termos = _sem_acento(q).split()[:MAX_TERMOS_BUSCA]
        if termos and not vagos:
            # Um ILIKE por termo (e não ILIKE ALL) para o Postgres usar o índice trigram.
            condicao += " AND (numero = %s OR (" + " AND ".join(["texto_busca ILIKE %s"] * len(termos)) + "))"
            parametros.extend(f"%{_escapar_like(termo)}%" for termo in termos)
        else:
            condicao += " AND numero = %s"

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        linhas, paginacao = _consultar_pagina(
            cur, "numero" if vagos else "bem", condicao, parametros, "*", ORDEM_NUMERO,
            _pagina_solicitada(req),
        )
    mapear = _mapear_vago if vagos else _mapear_bem
    return json_resposta({"bens": [mapear(linha) for linha in linhas], **paginacao})


def tratar_resumir_cadastro() -> Response:
    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        cur.execute(
            """
            SELECT count(*) AS bens, count(*) FILTER (WHERE acervo) AS acervo,
                   count(*) FILTER (WHERE presente) AS presentes,
                   count(*) FILTER (WHERE NOT presente) AS ausentes,
                   (SELECT count(*) FROM numero WHERE vago) AS vagos
            FROM bem
            """
        )
        resumo = cur.fetchone()
        cur.execute(f"SELECT * FROM carga {ULTIMA_CARGA}")
        ultima = cur.fetchone()
    assert resumo is not None
    return json_resposta({
        **resumo,
        "ocorrencias": ultima["ocorrencias"] if ultima else 0,
        "ultimaCarga": _mapear_carga(ultima) if ultima else None,
    })


def tratar_obter_bem(consulta: str) -> Response:
    if not _numero_valido(consulta):
        return erro_json("Número de patrimônio inválido.", 400)

    conn = obter_db()
    with conn.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        cur.execute(
            """
            SELECT candidato.numero, coalesce(n.vago, false) AS vago
            FROM (VALUES (%s::text, 1), (%s::text, 2)) candidato(numero, ordem)
            LEFT JOIN numero n ON n.numero = candidato.numero
            WHERE n.numero IS NOT NULL OR EXISTS (
              SELECT 1 FROM ocorrencia o JOIN carga c ON c.id = o.carga
              WHERE o.numero = candidato.numero AND c.situacao = 'ok'
            )
            ORDER BY candidato.ordem LIMIT 1
            """,
            (consulta, _chave_busca(consulta)),
        )
        numero = cur.fetchone()
        if numero is None:
            return erro_json("Número de patrimônio não encontrado.", 404)

        cur.execute("SELECT * FROM bem WHERE numero = %s", (numero["numero"],))
        bem = cur.fetchone()
        eventos = []
        if bem is not None:
            cur.execute(
                """
                SELECT id, carga, tipo, campo, antes, depois, momento
                FROM evento_bem WHERE bem = %s ORDER BY momento DESC, id DESC
                """,
                (bem["id"],),
            )
            eventos = [{**evento, "momento": _iso_utc(evento["momento"])} for evento in cur]

        cur.execute(
            f"""
            SELECT {COLUNAS_OCORRENCIA} FROM ocorrencia o JOIN carga c ON c.id = o.carga
            WHERE o.numero = %s AND c.situacao = 'ok'
            ORDER BY o.id DESC
            """,
            (numero["numero"],),
        )
        ocorrencias = cur.fetchall()

    return json_resposta({
        # RN80: o bem que passou a VAGO continua visível, como ausente.
        "bem": _mapear_bem(bem) if bem is not None else None,
        "vago": numero["vago"],
        "eventos": eventos,
        "ocorrencias": ocorrencias,
    })


def tratar_consultar_ocorrencias(req: Request, *, exportar: bool = False) -> Response:
    carga = req.args.get("carga", "").strip()
    tipo = req.args.get("tipo", "").strip()
    fonte = req.args.get("fonte", "").strip()
    condicoes = ["c.situacao = 'ok'"]
    parametros: list[Any] = []
    if carga:
        carga_id = _inteiro_da_consulta(carga)
        if carga_id is None:
            return erro_json("Identificador de carga inválido.", 400)
        condicoes.append("o.carga = %s")
        parametros.append(carga_id)
    else:
        condicoes.append(f"o.carga = (SELECT id FROM carga {ULTIMA_CARGA})")
    if tipo:
        if tipo not in TIPOS_OCORRENCIA | TIPOS_OCORRENCIA_CADASTRO:
            return erro_json("Parâmetro 'tipo' inválido.", 400)
        condicoes.append("o.tipo = %s")
        parametros.append(tipo)
    if fonte:
        if not validar_id_consulta(fonte):
            return erro_json("Identificador de fonte inválido.", 400)
        condicoes.append("o.fonte = %s")
        parametros.append(fonte)
    condicao = " AND ".join(condicoes)
    origem = "ocorrencia o JOIN carga c ON c.id = o.carga"

    conn = obter_db()
    with conn.cursor() as cur:
        if exportar:
            cur.execute(
                f"SELECT {COLUNAS_OCORRENCIA} FROM {origem} WHERE {condicao} ORDER BY o.id LIMIT %s",
                [*parametros, LIMITE_EXPORTACAO_OCORRENCIAS + 1],
            )
            ocorrencias = cur.fetchall()
            truncado = len(ocorrencias) > LIMITE_EXPORTACAO_OCORRENCIAS
            ocorrencias = ocorrencias[:LIMITE_EXPORTACAO_OCORRENCIAS]
            cabecalhos = {"X-Truncado": "1"} if truncado else None
            return json_resposta({"ocorrencias": ocorrencias, "truncado": truncado}, 200, cabecalhos)

        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        ocorrencias, paginacao = _consultar_pagina(
            cur, origem, condicao, parametros, COLUNAS_OCORRENCIA, "o.id", _pagina_solicitada(req),
        )
    return json_resposta({"ocorrencias": ocorrencias, **paginacao})


class _NumeroPatrimonio(PathConverter):
    # A chave de patrimônio pode conter barras em qualquer posição.
    part_isolating = False
    regex = r"(?s:.+?)"


def registrar_rotas_cadastro(
    app: Flask, _exigir_csrf_e_sessao: Callable[[], Response | None]
) -> None:
    app.url_map.converters["numero_patrimonio"] = _NumeroPatrimonio

    @app.route("/api/cargas", methods=["GET", "POST"])
    def rota_cargas() -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        if request.method == "POST":
            return tratar_criar_carga(request)
        return tratar_listar_cargas()

    @app.post("/api/cargas/<carga_raw>/<any(itens,ocorrencias,concluir,descartar):acao>")
    def rota_carga(carga_raw: str, acao: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        if erro is not None:
            return erro
        carga_id = _inteiro_da_consulta(carga_raw)
        if carga_id is None:
            return erro_json("Identificador de carga inválido.", 400)
        if acao == "itens":
            return tratar_enviar_itens_carga(request, carga_id)
        if acao == "ocorrencias":
            return tratar_enviar_ocorrencias_carga(request, carga_id)
        if acao == "concluir":
            return tratar_concluir_carga(carga_id)
        return tratar_descartar_carga(carga_id)

    @app.get("/api/cadastro")
    def rota_cadastro() -> Response:
        erro = _exigir_csrf_e_sessao()
        return erro if erro is not None else tratar_listar_cadastro(request)

    @app.get("/api/cadastro/resumo")
    def rota_cadastro_resumo() -> Response:
        erro = _exigir_csrf_e_sessao()
        return erro if erro is not None else tratar_resumir_cadastro()

    @app.get("/api/bens/<numero_patrimonio:numero>", merge_slashes=False)
    def rota_bem(numero: str) -> Response:
        erro = _exigir_csrf_e_sessao()
        return erro if erro is not None else tratar_obter_bem(numero)

    @app.get("/api/ocorrencias")
    def rota_ocorrencias() -> Response:
        erro = _exigir_csrf_e_sessao()
        return erro if erro is not None else tratar_consultar_ocorrencias(request)

    @app.get("/api/ocorrencias/exportar")
    def rota_exportar_ocorrencias() -> Response:
        erro = _exigir_csrf_e_sessao()
        return erro if erro is not None else tratar_consultar_ocorrencias(request, exportar=True)
