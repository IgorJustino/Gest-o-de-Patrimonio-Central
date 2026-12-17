"""Banco SQLite local: estado atual dos itens, coletas e alterações."""

from __future__ import annotations

import re
import sqlite3
from contextlib import closing

from central_planilhas.config import Config
from central_planilhas.normalizacao import chave_busca

SUFIXO_REPETICAO = re.compile(r"#[0-9]+$")

ESQUEMA = """
CREATE TABLE IF NOT EXISTS coleta (
    id INTEGER PRIMARY KEY,
    fonte TEXT NOT NULL,
    inicio TEXT NOT NULL,
    fim TEXT,
    situacao TEXT NOT NULL,          -- em_andamento, ok, sem_mudanca, erro
    hash TEXT,
    arquivo TEXT,
    linhas INTEGER,
    incluidos INTEGER,
    removidos INTEGER,
    alterados INTEGER,
    colunas TEXT,                    -- JSON com as colunas da planilha
    mensagem TEXT
);
CREATE INDEX IF NOT EXISTS coleta_fonte ON coleta(fonte, id);

CREATE TABLE IF NOT EXISTS item (
    fonte TEXT NOT NULL,
    chave TEXT NOT NULL,             -- número como na planilha (+ #2, #3 se repetido)
    patrimonio TEXT NOT NULL,
    patrimonio_busca TEXT NOT NULL,  -- forma usada para cruzar planilhas
    descricao TEXT NOT NULL DEFAULT '',
    localizacao TEXT NOT NULL DEFAULT '',
    unidade TEXT NOT NULL DEFAULT '',
    situacao TEXT NOT NULL DEFAULT '',
    dados TEXT NOT NULL,             -- JSON com todas as colunas preenchidas
    texto_busca TEXT NOT NULL,
    linha_origem INTEGER,
    PRIMARY KEY (fonte, chave)
);
CREATE INDEX IF NOT EXISTS item_busca ON item(patrimonio_busca, fonte);
CREATE INDEX IF NOT EXISTS item_fonte_busca ON item(fonte, patrimonio_busca);

CREATE TABLE IF NOT EXISTS alteracao (
    id INTEGER PRIMARY KEY,
    coleta_id INTEGER NOT NULL REFERENCES coleta(id),
    fonte TEXT NOT NULL,
    chave TEXT NOT NULL,
    patrimonio_busca TEXT NOT NULL,
    tipo TEXT NOT NULL,              -- incluido, removido, alterado
    campo TEXT,
    antes TEXT,
    depois TEXT
);
CREATE INDEX IF NOT EXISTS alteracao_coleta ON alteracao(coleta_id);
CREATE INDEX IF NOT EXISTS alteracao_patrimonio ON alteracao(patrimonio_busca);
"""


def conectar(cfg: Config, *, somente_leitura: bool = False) -> sqlite3.Connection:
    caminho = cfg.banco.resolve().as_uri()
    if caminho.startswith("file://") and not caminho.startswith("file:///"):
        # Em caminhos UNC, o servidor faz parte do caminho SQLite, sem autoridade na URI.
        caminho = caminho.replace("file://", "file:////", 1)
    modo = "ro" if somente_leitura else "rw"
    conn = sqlite3.connect(f"{caminho}?mode={modo}", uri=True, timeout=60)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def preparar(cfg: Config) -> None:
    cfg.pasta_dados.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(cfg.banco, timeout=60)) as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript(ESQUEMA)
        with conn:
            # Serializa a migração com outras inicializações do mesmo banco.
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("PRAGMA user_version").fetchone()[0] == 0:
                conn.create_function("chave_busca", 1, chave_busca, deterministic=True)
                conn.execute(
                    "UPDATE item SET patrimonio_busca = chave_busca(patrimonio) "
                    "WHERE patrimonio_busca <> chave_busca(patrimonio)"
                )
                # Um sufixo antigo pode ter vindo da planilha ou da contagem de repetições.
                conn.create_function(
                    "tem_sufixo", 1, lambda chave: bool(SUFIXO_REPETICAO.search(chave)),
                    deterministic=True,
                )
                conn.execute(
                    "UPDATE alteracao SET patrimonio_busca = chave_busca(chave) "
                    "WHERE NOT tem_sufixo(chave) AND patrimonio_busca <> chave_busca(chave)"
                )
                # Com sufixo: usa a chave do item atual, se existir; senão, retira o sufixo.
                conn.create_function(
                    "sem_sufixo", 1, lambda chave: SUFIXO_REPETICAO.sub("", chave),
                    deterministic=True,
                )
                conn.execute(
                    "UPDATE alteracao SET patrimonio_busca = COALESCE("
                    "(SELECT i.patrimonio_busca FROM item i "
                    " WHERE i.fonte = alteracao.fonte AND i.chave = alteracao.chave), "
                    "chave_busca(sem_sufixo(chave))) WHERE tem_sufixo(chave)"
                )
                conn.execute("PRAGMA user_version=1")
            conn.execute(
                "UPDATE coleta SET situacao='erro', mensagem='Coleta interrompida.', "
                "fim=datetime('now', 'localtime') "
                "WHERE situacao='em_andamento' "
                "AND inicio < datetime('now', 'localtime', '-2 hours')"
            )
