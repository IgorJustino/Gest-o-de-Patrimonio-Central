"""Normalizações conservadoras de texto e de número de patrimônio."""

from __future__ import annotations

import re
import unicodedata

INVISIVEIS = re.compile(r"[​-‏‪-‮⁠﻿]")
ESPACOS = re.compile(r"\s+")
NAO_ALFANUMERICO = re.compile(r"[^a-z0-9]+")
# "0012345", "12345" e "12345.0" (número lido como decimal) representam o mesmo patrimônio.
NUMERICO = re.compile(r"^0*(\d+?)(?:\.0+)?$")


def limpar(valor: object | None) -> str:
    """Remove caracteres invisíveis e espaços excedentes, preservando o conteúdo."""
    if valor is None:
        return ""
    texto = unicodedata.normalize("NFC", str(valor))
    texto = INVISIVEIS.sub("", texto)
    return ESPACOS.sub(" ", texto).strip()


def sem_acento(valor: object | None) -> str:
    """Forma de comparação: minúsculas, sem acentos e sem pontuação."""
    texto = unicodedata.normalize("NFKD", limpar(valor))
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    return ESPACOS.sub(" ", NAO_ALFANUMERICO.sub(" ", texto.casefold())).strip()


def chave_busca(patrimonio: object | None) -> str:
    """Chave de cruzamento entre planilhas.

    Números puramente numéricos perdem zeros à esquerda e o sufixo ".0";
    os demais preservam a pontuação, sem distinção de acentos ou maiúsculas.
    """
    texto = limpar(patrimonio)
    correspondencia = NUMERICO.match(texto)
    if correspondencia:
        return correspondencia.group(1)
    decomposto = unicodedata.normalize("NFD", texto.casefold())
    sem_acentos = "".join(c for c in decomposto if not unicodedata.combining(c))
    return limpar(sem_acentos) or texto
