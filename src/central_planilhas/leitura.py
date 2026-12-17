"""Leitura de planilhas XLSX/XLS/CSV como texto, com detecção do cabeçalho."""

from __future__ import annotations

import codecs
import csv
import hashlib
import io
from dataclasses import dataclass, field
from itertools import islice
from pathlib import Path

import pandas as pd

from central_planilhas.config import Fonte
from central_planilhas.normalizacao import limpar, sem_acento

LINHAS_PROCURA_CABECALHO = 50
ENCODINGS = ("utf-8-sig", "cp1252", "latin-1")
DATA_MEIA_NOITE = r"^(\d{4}-\d{2}-\d{2}) 00:00:00$"


class ErroLeitura(ValueError):
    """A planilha não pôde ser lida conforme a configuração."""


@dataclass
class Leitura:
    dados: pd.DataFrame  # colunas originais (texto), indexadas pelo número da linha
    linha_cabecalho: int  # 1 = primeira linha
    mapa: dict[str, str]  # campo padrão -> coluna da planilha
    avisos: list[str] = field(default_factory=list)

    @property
    def colunas(self) -> list[str]:
        return self.dados.columns.tolist()


def hash_arquivo(caminho: Path, bloco: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with caminho.open("rb") as arquivo:
        while parte := arquivo.read(bloco):
            digest.update(parte)
    return digest.hexdigest()


def _ler_csv(caminho: Path) -> pd.DataFrame:
    conteudo = caminho.read_bytes()
    encodings = ENCODINGS
    if conteudo.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        encodings = ("utf-16", *encodings)
    for encoding in encodings:
        try:
            texto = conteudo.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    candidatos = ";,\t|"
    with io.StringIO(texto, newline="") as arquivo:
        amostra = arquivo.read(256 * 1024)
        try:
            delimitador = csv.Sniffer().sniff(amostra, delimiters=candidatos).delimiter
        except csv.Error:
            arquivo.seek(0)
            primeiras = list(islice((linha for linha in arquivo if linha.strip()), 50))
            delimitador = max(candidatos, key=lambda d: sum(linha.count(d) for linha in primeiras))
        arquivo.seek(0)
        linhas = list(csv.reader(arquivo, delimiter=delimitador))
    largura = max((len(linha) for linha in linhas), default=0)
    return pd.DataFrame([linha + [""] * (largura - len(linha)) for linha in linhas], dtype=str)


def _ler_bruto(caminho: Path, aba: str | None) -> pd.DataFrame:
    sufixo = caminho.suffix.casefold()
    if sufixo == ".csv":
        return _ler_csv(caminho)
    if sufixo not in {".xlsx", ".xlsm", ".xls"}:
        raise ErroLeitura(f"Formato não suportado: {sufixo}. Use .xlsx, .xlsm, .xls ou .csv.")
    try:
        return pd.read_excel(
            caminho,
            sheet_name=aba if aba else 0,
            header=None,
            dtype=str,
            keep_default_na=False,
            na_filter=False,
        )
    except ValueError as erro:
        if aba:
            abas = pd.ExcelFile(caminho).sheet_names
            raise ErroLeitura(f"Aba '{aba}' não encontrada. Abas existentes: {abas}.") from erro
        raise


def _nomes_colunas(celulas: list[str]) -> list[str]:
    bases = [limpar(celula) or f"Coluna {posicao}" for posicao, celula in enumerate(celulas, 1)]
    reservados = set(bases)
    nomes: list[str] = []
    usados: set[str] = set()
    proximos: dict[str, int] = {}
    for nome in bases:
        candidato = nome
        sufixo = proximos.get(nome, 2)
        if nome in usados:
            candidato = f"{nome} ({sufixo})"
            while candidato in usados or candidato in reservados:
                sufixo += 1
                candidato = f"{nome} ({sufixo})"
            proximos[nome] = sufixo + 1
        usados.add(candidato)
        nomes.append(candidato)
    return nomes


def _achar_cabecalho(bruto: pd.DataFrame, fonte: Fonte) -> int:
    if fonte.linha_cabecalho:
        indice = fonte.linha_cabecalho - 1
        if indice >= len(bruto):
            raise ErroLeitura(f"A planilha tem apenas {len(bruto)} linha(s).")
        return indice
    melhor_indice, melhor_total = None, 0
    for indice, linha in enumerate(bruto.head(LINHAS_PROCURA_CABECALHO).itertuples(index=False)):
        mapa = _mapear_colunas([nome for valor in linha if (nome := limpar(valor))], fonte)
        if "patrimonio" in mapa and len(mapa) > melhor_total:
            melhor_indice, melhor_total = indice, len(mapa)
    if melhor_indice is not None:
        return melhor_indice
    preenchida = next(
        ([v for v in linha if limpar(v)] for _, linha in bruto.head(20).iterrows() if any(
            limpar(v) for v in linha)),
        [],
    )
    raise ErroLeitura(
        f"Coluna-chave '{fonte.coluna_chave}' não encontrada nas "
        f"{LINHAS_PROCURA_CABECALHO} primeiras linhas. "
        f"Primeira linha preenchida: {preenchida[:12]}."
    )


def _mapear_colunas(colunas: list[str], fonte: Fonte) -> dict[str, str]:
    exatas = set(colunas)
    por_nome: dict[str, str] = {}
    for coluna in colunas:
        normalizada = sem_acento(coluna)
        if normalizada:
            por_nome.setdefault(normalizada, coluna)
    mapa: dict[str, str] = {}
    for original, campo in fonte.colunas.items():
        nome = limpar(original)
        real = nome if nome in exatas else por_nome.get(sem_acento(nome))
        if real is not None:
            mapa[campo] = real
    return mapa


def ler_planilha(caminho: Path, fonte: Fonte) -> Leitura:
    bruto = _ler_bruto(caminho, fonte.aba).fillna("").astype(str)
    if bruto.empty:
        raise ErroLeitura("A planilha está vazia.")
    indice = _achar_cabecalho(bruto, fonte)

    cabecalho = bruto.iloc[indice].tolist()
    colunas = _nomes_colunas(cabecalho)
    dados = bruto.iloc[indice + 1 :].copy()
    dados.columns = colunas
    dados = dados.apply(
        lambda serie: serie.map(limpar).str.replace(DATA_MEIA_NOITE, r"\1", regex=True)
    )
    # Colunas sem título e sem conteúdo são sobras de formatação.
    sobras = [
        c for c, titulo in zip(colunas, cabecalho, strict=True)
        if not limpar(titulo) and not (dados[c] != "").any()
    ]
    dados = dados.drop(columns=sobras)
    colunas = [c for c in colunas if c not in sobras]
    dados = dados[(dados[colunas] != "").any(axis=1)]
    dados.index += 1

    mapa = _mapear_colunas(colunas, fonte)
    avisos: list[str] = []
    for original, campo in fonte.colunas.items():
        if campo in mapa:
            continue
        if campo == "patrimonio":
            raise ErroLeitura(
                f"Coluna-chave '{original}' não encontrada na linha {indice + 1}. "
                f"Colunas: {colunas[:15]}."
            )
        else:
            avisos.append(f"Coluna '{original}' ({campo}) não encontrada na planilha.")

    return Leitura(dados, indice + 1, mapa, avisos)
