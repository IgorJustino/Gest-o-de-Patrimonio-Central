"""Leitura e validação do arquivo de configuração (TOML)."""

from __future__ import annotations

import re
import tomllib
from dataclasses import dataclass
from pathlib import Path

CAMPOS: dict[str, str] = {
    "patrimonio": "Patrimônio",
    "descricao": "Descrição",
    "localizacao": "Localização",
    "unidade": "Unidade",
    "situacao": "Situação",
}
ID_VALIDO = re.compile(r"[a-z0-9_-]+")
ID_RESERVADO = re.compile(r"con|prn|aux|nul|com[1-9]|lpt[1-9]")


class ErroConfig(ValueError):
    """Configuração inválida."""


@dataclass(frozen=True)
class Fonte:
    id: str
    nome: str
    caminho: Path
    colunas: dict[str, str]  # coluna da planilha -> campo padrão
    aba: str | None = None
    linha_cabecalho: int | None = None  # 1 = primeira linha; None = detecção automática

    @property
    def coluna_chave(self) -> str:
        return next(coluna for coluna, campo in self.colunas.items() if campo == "patrimonio")


@dataclass(frozen=True)
class Config:
    arquivo: Path
    pasta_dados: Path
    intervalo_minutos: int
    manter_coletas: int
    host: str
    porta: int
    fontes: tuple[Fonte, ...]

    @property
    def banco(self) -> Path:
        return self.pasta_dados / "central.sqlite3"

    def fonte(self, id_fonte: str) -> Fonte | None:
        return next((f for f in self.fontes if f.id == id_fonte), None)


def _resolver(base: Path, valor: str) -> Path:
    caminho = Path(valor).expanduser()
    return caminho if caminho.is_absolute() else base / caminho


def _fonte(base: Path, indice: int, item: dict) -> Fonte:
    id_fonte = str(item.get("id", ""))
    rotulo = f"fonte '{id_fonte}'" if id_fonte else f"fonte nº {indice}"
    if not ID_VALIDO.fullmatch(id_fonte):
        raise ErroConfig(
            f"{rotulo}: 'id' deve conter apenas letras minúsculas, números, '-' ou '_'."
        )
    if ID_RESERVADO.fullmatch(id_fonte):
        raise ErroConfig(f"{rotulo}: 'id' é um nome reservado no Windows.")
    caminho = item.get("caminho")
    if not caminho:
        raise ErroConfig(f"{rotulo}: informe 'caminho'.")

    colunas = {str(k): str(v) for k, v in (item.get("colunas") or {}).items()}
    desconhecidos = sorted(set(colunas.values()) - set(CAMPOS))
    if desconhecidos:
        raise ErroConfig(
            f"{rotulo}: campos desconhecidos {desconhecidos}. Use: {', '.join(CAMPOS)}."
        )
    campos = list(colunas.values())
    repetidos = sorted({c for c in campos if campos.count(c) > 1})
    if repetidos:
        raise ErroConfig(f"{rotulo}: cada campo pode ser associado a uma só coluna: {repetidos}.")
    if "patrimonio" not in campos:
        raise ErroConfig(f"{rotulo}: associe uma coluna ao campo 'patrimonio'.")

    linha = item.get("linha_cabecalho")
    if linha is not None and (isinstance(linha, bool) or not isinstance(linha, int) or linha < 1):
        raise ErroConfig(f"{rotulo}: 'linha_cabecalho' deve ser um inteiro a partir de 1.")

    return Fonte(
        id=id_fonte,
        nome=str(item.get("nome") or id_fonte),
        caminho=_resolver(base, str(caminho)),
        colunas=colunas,
        aba=item.get("aba") or None,
        linha_cabecalho=linha,
    )


def carregar_config(arquivo: Path | str) -> Config:
    arquivo = Path(arquivo)
    if not arquivo.is_file():
        raise ErroConfig(
            f"Arquivo de configuração não encontrado: {arquivo}. "
            "Copie config.exemplo.toml para config.toml e ajuste os caminhos."
        )
    with arquivo.open("rb") as entrada:
        try:
            bruto = tomllib.load(entrada)
        except tomllib.TOMLDecodeError as erro:
            raise ErroConfig(f"{arquivo}: {erro}") from erro

    base = arquivo.resolve().parent
    geral = bruto.get("geral", {})
    fontes = [_fonte(base, i, item) for i, item in enumerate(bruto.get("fonte", []), 1)]
    if not fontes:
        raise ErroConfig("Nenhuma seção [[fonte]] configurada.")
    ids = [f.id for f in fontes]
    repetidos = sorted({i for i in ids if ids.count(i) > 1})
    if repetidos:
        raise ErroConfig(f"Identificadores de fonte repetidos: {repetidos}.")

    return Config(
        arquivo=arquivo.resolve(),
        pasta_dados=_resolver(base, str(geral.get("pasta_dados", "dados"))),
        intervalo_minutos=max(1, int(geral.get("intervalo_minutos", 60))),
        manter_coletas=max(1, int(geral.get("manter_coletas", 30))),
        host=str(geral.get("host", "127.0.0.1")),
        porta=int(geral.get("porta", 8000)),
        fontes=tuple(fontes),
    )
