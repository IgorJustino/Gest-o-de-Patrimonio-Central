"""Aplicador de migrações SQL para PostgreSQL."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg

DIR_MIGRACOES_PADRAO = Path(__file__).resolve().parent.parent / "migrations"
LOCK_MIGRACAO_ID = 839201475


def aplicar_migracoes(
    database_url: str | None = None,
    dir_migracoes: Path | None = None,
) -> list[str]:
    """Aplica migrações .sql pendentes em ordem alfabética e retorna os nomes aplicados."""
    url = database_url or os.environ.get("DATABASE_URL", "")
    if not url:
        raise RuntimeError("Variável DATABASE_URL não configurada.")

    pasta = dir_migracoes or DIR_MIGRACOES_PADRAO
    arquivos = sorted(pasta.glob("*.sql"))
    aplicadas: list[str] = []

    print("Migrações: conectando ao banco...", flush=True)
    with psycopg.connect(url, autocommit=False, prepare_threshold=None, connect_timeout=30) as conn:
        with conn.cursor() as cur:
            # Falha com mensagem em vez de esperar indefinidamente por uma trava (o deploy tem limite).
            cur.execute("SET LOCAL lock_timeout = '60s'")
            cur.execute("SET LOCAL statement_timeout = '300s'")
            print("Migrações: aguardando a trava de migração...", flush=True)
            cur.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK_MIGRACAO_ID,))
            try:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS schema_migracoes (
                      nome TEXT PRIMARY KEY,
                      aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now()
                    )
                    """
                )
                cur.execute("SELECT nome FROM schema_migracoes")
                ja_aplicadas = {row[0] for row in cur.fetchall()}

                for arquivo in arquivos:
                    if arquivo.name in ja_aplicadas:
                        continue
                    print(f"Migrações: aplicando {arquivo.name}...", flush=True)
                    sql = arquivo.read_text(encoding="utf-8")
                    if sql.strip():
                        cur.execute(sql)
                    cur.execute(
                        "INSERT INTO schema_migracoes (nome) VALUES (%s)",
                        (arquivo.name,),
                    )
                    aplicadas.append(arquivo.name)

                conn.commit()
            except Exception:
                conn.rollback()
                raise

    return aplicadas


def main() -> int:
    aplicadas = aplicar_migracoes()
    if aplicadas:
        print(f"Migrações aplicadas: {', '.join(aplicadas)}", flush=True)
    else:
        print("Nenhuma migração pendente.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
