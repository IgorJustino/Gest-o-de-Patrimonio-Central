"""Consultas sobre a base central."""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass

from central_planilhas.config import CAMPOS, Config
from central_planilhas.normalizacao import NUMERICO, chave_busca, limpar, sem_acento

POR_PAGINA = 50
TERMOS = re.compile(r'"([^"]+)"|(\S+)')
CAMPOS_COMPARAVEIS = [c for c in CAMPOS if c != "patrimonio"]


@dataclass
class Pagina:
    linhas: list
    total: int
    pagina: int
    por_pagina: int

    @property
    def paginas(self) -> int:
        return total_paginas(self.total, self.por_pagina)


def total_paginas(total: int, por_pagina: int) -> int:
    return max(1, -(-total // por_pagina))


def _like(termo: str) -> str:
    escapado = termo.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escapado}%"


def _termos(texto: str) -> list[str]:
    termos = [sem_acento(a or b) for a, b in TERMOS.findall(texto or "")]
    return [t for t in termos if t]


def buscar(
    conn: sqlite3.Connection,
    texto: str,
    fonte: str | None = None,
    pagina: int = 1,
    por_pagina: int | None = POR_PAGINA,
) -> Pagina:
    """Busca sem distinção de acentos em todas as colunas; termos combinados com E.

    Um número isolado também encontra o patrimônio escrito com zeros à esquerda ou ".0".
    """
    onde: list[str] = []
    params: list[object] = []
    if fonte:
        onde.append("fonte = ?")
        params.append(fonte)
    numero = chave_busca(texto) if NUMERICO.match(limpar(texto)) else None
    if numero is not None:
        onde.append("(patrimonio_busca = ? OR texto_busca LIKE ? ESCAPE '\\')")
        params += [numero, _like(sem_acento(texto))]
    else:
        for termo in _termos(texto):
            onde.append("texto_busca LIKE ? ESCAPE '\\'")
            params.append(_like(termo))
    filtro = f"WHERE {' AND '.join(onde)}" if onde else ""
    total = conn.execute(f"SELECT COUNT(*) FROM item {filtro}", params).fetchone()[0]

    ordem = "ORDER BY (patrimonio_busca = ?) DESC, " if numero is not None else "ORDER BY "
    ordem += "length(patrimonio_busca), patrimonio_busca, fonte"
    params_ordem = [numero] if numero is not None else []
    pagina, limite = _limite(pagina, por_pagina, total)
    linhas = conn.execute(
        f"SELECT * FROM item {filtro} {ordem}{limite}", params + params_ordem
    ).fetchall()
    return Pagina(linhas, total, pagina, por_pagina or max(total, 1))


def por_patrimonio(conn: sqlite3.Connection, patrimonio_busca: str) -> list[dict]:
    """O mesmo patrimônio em todas as fontes, com todas as colunas."""
    linhas = conn.execute(
        "SELECT * FROM item WHERE patrimonio_busca = ? ORDER BY fonte, chave",
        (patrimonio_busca,),
    ).fetchall()
    return [{**dict(linha), "dados": json.loads(linha["dados"])} for linha in linhas]


def historico(conn: sqlite3.Connection, patrimonio_busca: str) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT a.*, c.inicio FROM alteracao a JOIN coleta c ON c.id = a.coleta_id "
        "WHERE a.patrimonio_busca = ? ORDER BY a.id DESC LIMIT 500",
        (patrimonio_busca,),
    ).fetchall()


def ausentes(conn: sqlite3.Connection, fonte_a: str, fonte_b: str) -> list[sqlite3.Row]:
    """Itens da fonte A cujo patrimônio não aparece na fonte B."""
    return conn.execute(
        "SELECT * FROM item i WHERE i.fonte = ? AND NOT EXISTS ("
        "  SELECT 1 FROM item j WHERE j.fonte = ? AND j.patrimonio_busca = i.patrimonio_busca"
        ") ORDER BY length(i.patrimonio_busca), i.patrimonio_busca",
        (fonte_a, fonte_b),
    ).fetchall()


def divergencias(
    conn: sqlite3.Connection,
    fonte_a: str,
    fonte_b: str,
    campo: str,
    ignorar_vazios: bool = True,
) -> list[dict]:
    """Patrimônios presentes nas duas fontes com valor diferente no campo escolhido.

    A comparação desconsidera maiúsculas, acentos, pontuação e espaços.
    """
    if campo not in CAMPOS_COMPARAVEIS:
        raise ValueError(f"Campo inválido: {campo}")
    linhas = conn.execute(
        f"SELECT a.patrimonio_busca, a.patrimonio AS patrimonio_a, a.descricao AS descricao_a, "
        f"a.{campo} AS valor_a, b.patrimonio AS patrimonio_b, b.{campo} AS valor_b "
        "FROM item a JOIN item b ON b.patrimonio_busca = a.patrimonio_busca AND b.fonte = ? "
        "WHERE a.fonte = ? ORDER BY length(a.patrimonio_busca), a.patrimonio_busca",
        (fonte_b, fonte_a),
    ).fetchall()
    resultado = []
    for linha in linhas:
        va, vb = sem_acento(linha["valor_a"]), sem_acento(linha["valor_b"])
        if va == vb or (ignorar_vazios and (not va or not vb)):
            continue
        resultado.append(dict(linha))
    return resultado


def alteracoes(
    conn: sqlite3.Connection,
    fonte: str | None = None,
    tipo: str | None = None,
    coleta_id: int | None = None,
    pagina: int = 1,
    por_pagina: int | None = POR_PAGINA,
) -> Pagina:
    onde, params = [], []
    for coluna, valor in (("a.fonte", fonte), ("a.tipo", tipo), ("a.coleta_id", coleta_id)):
        if valor:
            onde.append(f"{coluna} = ?")
            params.append(valor)
    filtro = f"WHERE {' AND '.join(onde)}" if onde else ""
    total = conn.execute(f"SELECT COUNT(*) FROM alteracao a {filtro}", params).fetchone()[0]
    pagina, limite = _limite(pagina, por_pagina, total)
    linhas = conn.execute(
        "SELECT a.*, c.inicio FROM alteracao a JOIN coleta c ON c.id = a.coleta_id "
        f"{filtro} ORDER BY a.id DESC{limite}",
        params,
    ).fetchall()
    return Pagina(linhas, total, pagina, por_pagina or max(total, 1))


def _limite(pagina: int, por_pagina: int | None, total: int) -> tuple[int, str]:
    if not por_pagina:
        return 1, ""
    pagina = min(max(1, pagina), total_paginas(total, por_pagina))
    return pagina, f" LIMIT {por_pagina} OFFSET {(pagina - 1) * por_pagina}"


def coletas(conn: sqlite3.Connection, limite: int = 200) -> list[sqlite3.Row]:
    return conn.execute("SELECT * FROM coleta ORDER BY id DESC LIMIT ?", (limite,)).fetchall()


def situacao_fontes(conn: sqlite3.Connection, cfg: Config) -> list[dict]:
    resultado = []
    for fonte in cfg.fontes:
        itens = conn.execute("SELECT COUNT(*) FROM item WHERE fonte = ?", (fonte.id,)).fetchone()[0]
        ultima = conn.execute(
            "SELECT * FROM coleta WHERE fonte = ? ORDER BY id DESC LIMIT 1", (fonte.id,)
        ).fetchone()
        ultima_ok = conn.execute(
            "SELECT * FROM coleta WHERE fonte = ? AND situacao = 'ok' ORDER BY id DESC LIMIT 1",
            (fonte.id,),
        ).fetchone()
        resultado.append({"fonte": fonte, "itens": itens, "ultima": ultima, "ultima_ok": ultima_ok})
    return resultado
