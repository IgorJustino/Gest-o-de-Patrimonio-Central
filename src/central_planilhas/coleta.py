"""Coleta: copia cada planilha, detecta mudanças e atualiza a base central."""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import sqlite3
import tempfile
import time
from collections.abc import Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import datetime
from hashlib import sha256
from pathlib import Path

from central_planilhas.banco import conectar, preparar
from central_planilhas.config import Config, Fonte
from central_planilhas.leitura import ErroLeitura, Leitura, hash_arquivo, ler_planilha
from central_planilhas.normalizacao import chave_busca, limpar, sem_acento

FORMATO_DATA = "%Y-%m-%d %H:%M:%S"
NOME_COPIA = re.compile(
    r"([0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6})(?:_([2-9]|[1-9][0-9]+))?\.(xlsx?|xlsm|csv)"
)
VALIDADE_TRAVA = 2 * 60 * 60
LOGGER = logging.getLogger(__name__)


class ColetaOcupada(RuntimeError):
    """Outra execução possui a trava da pasta de dados."""


@contextmanager
def _proteger_trava(caminho: Path) -> Iterator[None]:
    # O arquivo auxiliar tem identidade estável para serializar a troca de uma trava vencida.
    with caminho.open("a+b") as arquivo:
        if os.name == "nt":
            import msvcrt

            arquivo.seek(0)
            msvcrt.locking(arquivo.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl

            fcntl.flock(arquivo, fcntl.LOCK_EX)
        yield


def trava_ativa(cfg: Config) -> bool:
    try:
        idade = time.time() - (cfg.pasta_dados / ".coleta.lock").stat().st_mtime
    except FileNotFoundError:
        return False
    # Data no futuro (relógio alterado) não mantém a trava indefinidamente.
    return 0 <= idade < VALIDADE_TRAVA


@contextmanager
def trava_coleta(cfg: Config) -> Iterator[None]:
    cfg.pasta_dados.mkdir(parents=True, exist_ok=True)
    caminho = cfg.pasta_dados / ".coleta.lock"
    guarda = cfg.pasta_dados / ".coleta.lock.guard"
    with _proteger_trava(guarda):
        try:
            fd = os.open(caminho, os.O_WRONLY | os.O_CREAT | os.O_EXCL)
        except FileExistsError:
            if trava_ativa(cfg):
                raise ColetaOcupada("Outra coleta em andamento") from None
            caminho.unlink(missing_ok=True)
            fd = os.open(caminho, os.O_WRONLY | os.O_CREAT | os.O_EXCL)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as arquivo:
                json.dump({"pid": os.getpid(), "inicio": datetime.now().isoformat()}, arquivo)
            identidade = caminho.stat()
        except Exception:
            caminho.unlink(missing_ok=True)
            raise
    try:
        yield
    finally:
        try:
            with _proteger_trava(guarda):
                atual = caminho.stat()
                if os.path.samestat(atual, identidade) and (
                    atual.st_mtime_ns == identidade.st_mtime_ns
                ):
                    caminho.unlink()
        except FileNotFoundError:
            pass
        except OSError:
            LOGGER.exception("Falha ao liberar a trava de coleta")


@dataclass
class Resultado:
    fonte: str
    situacao: str  # ok, sem_mudanca, erro
    mensagem: str = ""
    linhas: int = 0
    incluidos: int = 0
    removidos: int = 0
    alterados: int = 0


@dataclass
class Item:
    chave: str
    patrimonio: str
    patrimonio_busca: str
    campos: dict[str, str]
    dados: dict[str, str]
    linha_origem: int


def montar_itens(leitura: Leitura) -> tuple[list[Item], int, int]:
    """Retorna os itens, a quantidade de linhas sem número e a de números repetidos."""
    coluna_chave = leitura.mapa["patrimonio"]
    colunas = leitura.colunas
    proximos: dict[str, int] = {}
    usadas: set[str] = set()
    itens: list[Item] = []
    sem_numero = repetidos = 0
    for linha, registro in zip(leitura.dados.index, leitura.dados.to_dict("records"), strict=True):
        patrimonio = limpar(registro[coluna_chave])
        busca = chave_busca(patrimonio)
        if not busca:
            sem_numero += 1
            continue
        sufixo = proximos.get(patrimonio, 2)
        if patrimonio in proximos:
            repetidos += 1
        chave = patrimonio
        while chave in usadas:
            chave = f"{patrimonio}#{sufixo}"
            sufixo += 1
        usadas.add(chave)
        proximos[patrimonio] = sufixo
        itens.append(
            Item(
                chave=chave,
                patrimonio=patrimonio,
                patrimonio_busca=busca,
                campos={campo: registro[col] for campo, col in leitura.mapa.items()},
                dados={c: registro[c] for c in colunas if registro[c] != ""},
                linha_origem=int(linha),
            )
        )
    return itens, sem_numero, repetidos


def diferencas(
    anteriores: dict[str, dict[str, str]],
    atuais: dict[str, dict[str, str]],
    colunas: list[str],
) -> Iterator[tuple[str, str, str | None, str | None, str | None]]:
    """Gera (chave, tipo, coluna, antes, depois), comparando apenas as colunas informadas."""
    for chave, dados in atuais.items():
        antigo = anteriores.get(chave)
        if antigo is None:
            yield chave, "incluido", None, None, None
            continue
        for coluna in colunas:
            antes, depois = antigo.get(coluna, ""), dados.get(coluna, "")
            if antes != depois:
                yield chave, "alterado", coluna, antes, depois
    for chave in anteriores.keys() - atuais.keys():
        yield chave, "removido", None, None, None


def _finalizar(conn: sqlite3.Connection, coleta_id: int, **valores: object) -> None:
    valores["fim"] = datetime.now().strftime(FORMATO_DATA)
    atribuicoes = ", ".join(f"{nome} = ?" for nome in valores)
    conn.execute(f"UPDATE coleta SET {atribuicoes} WHERE id = ?", [*valores.values(), coleta_id])


def _remover_antigas(pasta: Path, manter: int, fonte: Fonte) -> None:
    origem = fonte.caminho.resolve()
    copias = []
    for caminho in pasta.iterdir():
        nome = NOME_COPIA.fullmatch(caminho.name)
        if not nome or not caminho.is_file() or caminho.resolve() == origem:
            continue
        try:
            data = datetime.strptime(nome[1], "%Y-%m-%d_%H%M%S")
        except ValueError:
            continue
        copias.append((data, int(nome[2] or 1), caminho))
    for _, _, antiga in sorted(copias, reverse=True)[manter:]:
        antiga.unlink(missing_ok=True)


def coletar_fonte(
    conn: sqlite3.Connection, cfg: Config, fonte: Fonte, agora: datetime | None = None,
    forcar: bool = False,
) -> Resultado:
    try:
        with trava_coleta(cfg):
            preparar(cfg)
            return _coletar_fonte(conn, cfg, fonte, agora, forcar)
    except Exception as erro:
        return Resultado(fonte.id, "erro", _mensagem_erro(erro))


def _mensagem_erro(erro: Exception) -> str:
    if isinstance(erro, (ErroLeitura, ColetaOcupada)):
        return str(erro)
    return f"{type(erro).__name__}: {erro}"


def _impressao(caminho: Path, fonte: Fonte) -> str:
    configuracao = json.dumps(
        {"aba": fonte.aba, "linha_cabecalho": fonte.linha_cabecalho, "colunas": fonte.colunas},
        sort_keys=True,
    )
    return f"{hash_arquivo(caminho)}:{sha256(configuracao.encode()).hexdigest()[:16]}"


def _copiar_origem(origem: Path, temporario: Path) -> None:
    try:
        antes = origem.stat()
    except FileNotFoundError as erro:
        raise ErroLeitura(f"Arquivo não encontrado: {origem}") from erro
    try:
        shutil.copy2(origem, temporario)
    finally:
        try:
            depois = origem.stat()
        except FileNotFoundError:
            depois = None
        if depois is None or (antes.st_size, antes.st_mtime_ns) != (
            depois.st_size, depois.st_mtime_ns
        ):
            raise ErroLeitura(
                "A planilha estava sendo gravada durante a coleta; "
                "nova tentativa na próxima execução."
            )


def _coletar_fonte(
    conn: sqlite3.Connection, cfg: Config, fonte: Fonte, agora: datetime | None, forcar: bool,
) -> Resultado:
    agora = agora or datetime.now()
    pasta = cfg.pasta_dados / "coletas" / fonte.id
    coleta_id = None
    temporario = None
    copia_movida: Path | None = None
    try:
        with conn:
            coleta_id = conn.execute(
                "INSERT INTO coleta (fonte, inicio, situacao) VALUES (?, ?, 'em_andamento')",
                (fonte.id, agora.strftime(FORMATO_DATA)),
            ).lastrowid
        pasta.mkdir(parents=True, exist_ok=True)
        base = f"{agora:%Y-%m-%d_%H%M%S}"
        extensao = fonte.caminho.suffix.casefold()
        destino = pasta / f"{base}{extensao}"
        sufixo = 2
        while os.path.lexists(destino):
            destino = pasta / f"{base}_{sufixo}{extensao}"
            sufixo += 1
        fd, nome_temporario = tempfile.mkstemp(prefix=".coleta-", suffix=extensao, dir=pasta)
        temporario = Path(nome_temporario)
        os.close(fd)
        _copiar_origem(fonte.caminho, temporario)
        impressao = _impressao(temporario, fonte)
        anterior = conn.execute(
            "SELECT hash, colunas FROM coleta WHERE fonte = ? AND situacao = 'ok' "
            "ORDER BY id DESC LIMIT 1",
            (fonte.id,),
        ).fetchone()
        if anterior is not None and anterior["hash"] == impressao:
            temporario.unlink()
            _finalizar(
                conn, coleta_id, situacao="sem_mudanca",
                mensagem="Arquivo sem alteração desde a última coleta.",
            )
            conn.commit()
            return Resultado(fonte.id, "sem_mudanca", "Arquivo sem alteração.")
        leitura = ler_planilha(temporario, fonte)
        itens, sem_numero, repetidos = montar_itens(leitura)
        colunas = leitura.colunas
        avisos = list(leitura.avisos)
        if sem_numero:
            avisos.append(f"{sem_numero} linha(s) sem número de patrimônio ignorada(s).")
        if repetidos:
            avisos.append(
                f"{repetidos} repetição(ões) de número de patrimônio; "
                "as repetições recebem o sufixo #2, #3 etc."
            )

        atuais = {item.chave: item.dados for item in itens}
        chaves_busca = {item.chave: item.patrimonio_busca for item in itens}
        alteracoes: list[tuple] = []
        if anterior is None:
            avisos.insert(0, "Carga inicial: alterações serão registradas a partir da próxima.")
        else:
            anteriores = {}
            for linha in conn.execute(
                "SELECT chave, dados, patrimonio_busca FROM item WHERE fonte = ?", (fonte.id,)
            ):
                anteriores[linha["chave"]] = json.loads(linha["dados"])
                chaves_busca.setdefault(linha["chave"], linha["patrimonio_busca"])
            removidos = len(anteriores.keys() - atuais.keys())
            if not forcar and removidos > 20 and removidos * 100 > len(anteriores) * 30:
                raise ErroLeitura(
                    f"A coleta removeria {removidos} dos {len(anteriores)} itens anteriores "
                    "(mais de 30% e mais de 20 itens). Verifique a planilha. Para aplicar, "
                    "execute coletar --forcar."
                )
            colunas_antes = dict.fromkeys(json.loads(anterior["colunas"] or "[]"))
            colunas_atuais = set(colunas)
            comuns = [c for c in colunas if c in colunas_antes]
            novas = [c for c in colunas if c not in colunas_antes]
            retiradas = [c for c in colunas_antes if c not in colunas_atuais]
            if novas:
                avisos.append(f"Colunas novas na planilha: {novas}.")
            if retiradas:
                avisos.append(f"Colunas retiradas da planilha: {retiradas}.")
            if anteriores and len(itens) < len(anteriores) / 2:
                avisos.append(
                    "A planilha tem menos da metade dos itens da coleta anterior. Verifique "
                    "se o arquivo foi salvo com filtro aplicado ou incompleto."
                )
            alteracoes = [
                (coleta_id, fonte.id, chave, chaves_busca[chave], tipo, coluna, antes, depois)
                for chave, tipo, coluna, antes, depois in diferencas(anteriores, atuais, comuns)
            ]

        contagem = {"incluido": 0, "removido": 0}
        alterados: set[str] = set()
        for _, _, chave, _, tipo, *_ in alteracoes:
            if tipo == "alterado":
                alterados.add(chave)
            else:
                contagem[tipo] += 1

        temporario.replace(destino)
        copia_movida = destino
        with conn:
            conn.execute("DELETE FROM item WHERE fonte = ?", (fonte.id,))
            conn.executemany(
                "INSERT INTO item (fonte, chave, patrimonio, patrimonio_busca, descricao, "
                "localizacao, unidade, situacao, dados, texto_busca, linha_origem) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    (
                        fonte.id, item.chave, item.patrimonio, item.patrimonio_busca,
                        item.campos.get("descricao", ""), item.campos.get("localizacao", ""),
                        item.campos.get("unidade", ""), item.campos.get("situacao", ""),
                        json.dumps(item.dados, ensure_ascii=False),
                        sem_acento(" ".join(item.dados.values())),
                        item.linha_origem,
                    )
                    for item in itens
                ),
            )
            conn.executemany(
                "INSERT INTO alteracao (coleta_id, fonte, chave, patrimonio_busca, tipo, "
                "campo, antes, depois) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                alteracoes,
            )
            _finalizar(
                conn, coleta_id, situacao="ok", hash=impressao,
                arquivo=str(destino.relative_to(cfg.pasta_dados)), linhas=len(itens),
                incluidos=contagem["incluido"], removidos=contagem["removido"],
                alterados=len(alterados), colunas=json.dumps(colunas, ensure_ascii=False),
                mensagem="\n".join(avisos),
            )
    except Exception as erro:
        mensagem = _mensagem_erro(erro)
        try:
            conn.rollback()
            if coleta_id is not None:
                with conn:
                    _finalizar(conn, coleta_id, situacao="erro", mensagem=mensagem)
        except sqlite3.Error:
            LOGGER.exception("Falha ao registrar erro da coleta de %s", fonte.id)
        for sobra in (temporario, copia_movida):
            if sobra is None:
                continue
            try:
                sobra.unlink(missing_ok=True)
            except Exception:
                LOGGER.exception("Falha ao remover a cópia de %s", fonte.id)
        return Resultado(fonte.id, "erro", mensagem)

    try:
        _remover_antigas(pasta, cfg.manter_coletas, fonte)
    except Exception as erro:
        avisos.append(f"Falha na retenção de cópias: {_mensagem_erro(erro)}")
        try:
            with conn:
                conn.execute(
                    "UPDATE coleta SET mensagem = ? WHERE id = ?", ("\n".join(avisos), coleta_id)
                )
        except sqlite3.Error:
            LOGGER.exception("Falha ao registrar aviso da retenção de %s", fonte.id)
    return Resultado(
        fonte.id, "ok", "\n".join(avisos), len(itens),
        contagem["incluido"], contagem["removido"], len(alterados),
    )


def coletar_fontes_com_trava(cfg: Config, forcar: bool = False) -> list[Resultado]:
    """Coleta todas as fontes enquanto o chamador mantém a trava da pasta de dados."""
    preparar(cfg)
    with closing(conectar(cfg)) as conn:
        return [_coletar_fonte(conn, cfg, fonte, None, forcar) for fonte in cfg.fontes]


def coletar_tudo(cfg: Config, forcar: bool = False) -> list[Resultado]:
    try:
        with trava_coleta(cfg):
            return coletar_fontes_com_trava(cfg, forcar)
    except Exception as erro:
        return [Resultado(fonte.id, "erro", _mensagem_erro(erro)) for fonte in cfg.fontes]
