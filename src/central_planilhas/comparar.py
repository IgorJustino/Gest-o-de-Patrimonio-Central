"""Concilia duas planilhas de patrimônio e gera o relatório de conciliação em Excel.

Arquivo único, que depende só do ``openpyxl``: pode ser usado como o comando
``central-planilhas comparar`` ou executado sozinho, inclusive no ambiente de código do
Claude web (envie este arquivo e as duas planilhas e peça para executá-lo)::

    python comparar.py CGPH.xlsx CPAT.xlsx -o conciliacao.xlsx

As regras são as mesmas da Central de Planilhas (regras de conciliação 2.0.0): normalização
do contrato ``contrato/normalizacao.json``, número de patrimônio sem zeros à esquerda e sem
".0", linhas "VAGO" fora da comparação, e as camadas de ``contrato/conciliacao.json``
(correspondência determinística, equivalência aprovada, sugestão heurística, divergência).
O Excel gerado é o mesmo relatório de conciliação do botão do site.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
import sys
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

# --- Normalização (mesmas regras do núcleo TypeScript e do servidor Render) ---------------

INVISIVEIS = re.compile(r"[\u200b-\u200f\u202a-\u202e\u2060\ufeff]")
ESPACOS = re.compile(r"[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+")
NUMERICO = re.compile(r"([0-9]+)(?:\.0+)?")
NAO_ALFANUMERICO = re.compile(r"[^a-z0-9]+")


def limpar(valor: object) -> str:
    """Remove caracteres invisíveis e espaços excedentes, preservando o conteúdo."""
    if valor is None:
        return ""
    texto = unicodedata.normalize("NFC", str(valor))
    texto = INVISIVEIS.sub("", texto).replace("_x000D_", "").replace("\r", "")
    return ESPACOS.sub(" ", texto).strip(" ")


def _sem_marcas(texto: str, forma: str) -> str:
    return "".join(
        letra
        for letra in unicodedata.normalize(forma, texto)
        if not unicodedata.category(letra).startswith("M")
    )


def sem_acento(valor: object) -> str:
    """Forma de comparação: minúsculas, sem acentos e sem pontuação."""
    texto = _sem_marcas(limpar(valor), "NFKD").lower().replace("ß", "ss")
    return NAO_ALFANUMERICO.sub(" ", texto).strip(" ")


def chave_busca(valor: object) -> str:
    """Chave de cruzamento: "0012345", "12345" e "12345.0" são o mesmo patrimônio."""
    texto = limpar(valor)
    correspondencia = NUMERICO.fullmatch(texto)
    if correspondencia is not None:
        return correspondencia[1].lstrip("0") or "0"
    return limpar(_sem_marcas(texto.lower().replace("ß", "ss"), "NFD")) or texto


def eh_vago(valor: object) -> bool:
    normalizado = sem_acento(valor)
    return normalizado == "vago" or normalizado.startswith("vago ")


# --- Colunas reconhecidas ------------------------------------------------------------------

CAMPOS = ("patrimonio", "descricao", "localizacao", "unidade", "situacao")
ROTULOS = {
    "patrimonio": "Patrimônio",
    "descricao": "Descrição",
    "localizacao": "Localização",
    "unidade": "Unidade",
    "situacao": "Situação",
}
COMPARADOS_PADRAO = ("localizacao", "unidade", "situacao")

# Nomes de coluna das planilhas da CGPH (exportação do Tainacan) e da CPAT, do mais específico
# para o mais genérico: vale o primeiro que existir na planilha.
SINONIMOS: dict[str, list[str]] = {
    "patrimonio": [
        "Nº Patrim. Atual",
        "Nº Patrim.",
        "Nº Patrimônio",
        "Número de Patrimônio",
        "Patrimônio",
        "Número",
    ],
    "descricao": [
        "TUITE (texto universal de item de acervo)",
        "Breve Descrição para QR Code",
        "Descrição",
        "Título",
        "Item",
    ],
    "localizacao": ["Localização", "Localização atual", "Local"],
    "unidade": [
        "UORG Responsável",
        "Unidade responsável",
        "Unidade Respósavel",
        "Unidade Responsavel",
        "UORG",
        "Unidade",
    ],
    "situacao": ["Conservação do Objeto", "Estado", "Situação", "Estado de conservação"],
}
LINHAS_PROCURA_CABECALHO = 50  # como no leitor do site


class ErroComparacao(ValueError):
    """Erro de leitura com mensagem para o usuário."""


@dataclass
class Item:
    patrimonio: str
    linha: int
    campos: dict[str, str]


@dataclass
class Planilha:
    nome: str
    arquivo: str
    aba: str
    linha_cabecalho: int
    colunas: dict[str, str]
    itens: dict[str, Item] = field(default_factory=dict)
    total_linhas: int = 0
    sem_numero: list[int] = field(default_factory=list)
    vagos: list[int] = field(default_factory=list)
    repetidos: list[tuple[str, int, int]] = field(default_factory=list)
    ocorrencias: list[Item] = field(default_factory=list)  # todas as linhas com número


# Erros de fórmula (como texto ou como célula de erro) são vazios, como no leitor do site.
ERRO_PLANILHA = re.compile(r"#(N/A|REF!|VALUE!|DIV/0!|NAME\?|NUM!|NULL!|GETTING_DATA|SPILL!|CALC!)")


def _sem_erro(texto: str) -> str:
    return "" if texto.startswith("#ERROR_") or ERRO_PLANILHA.fullmatch(texto) else texto


DATA_MEIA_NOITE = re.compile(r"^(\d{4}-\d{2}-\d{2}) 00:00:00$")


def _texto_celula(valor: object) -> str:
    if valor is None:
        return ""
    if isinstance(valor, bool):  # como no site
        return "VERDADEIRO" if valor else "FALSO"
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)
    elif isinstance(valor, datetime):
        valor = valor.date().isoformat() if valor.time() == datetime.min.time() else valor
    elif isinstance(valor, date):
        valor = valor.isoformat()
    return DATA_MEIA_NOITE.sub(r"\1", _sem_erro(limpar(valor)))


TAINACAN_SUFIXO = re.compile(r"^[a-z_]+$")


def titulo_coluna(valor: object) -> str:
    """Tira as instruções do Tainacan do título: "Título|core_title|display_yes" vira "Título"."""
    texto = limpar(valor)
    partes = texto.split("|")
    if len(partes) < 2:
        return texto
    sufixos = partes[1:]
    eh_tainacan = all(TAINACAN_SUFIXO.match(p) for p in sufixos) and any(
        p.startswith("display_") for p in sufixos
    )
    return partes[0].strip() if eh_tainacan and partes[0].strip() else texto


def remover_secoes(titulos: list[str]) -> list[str]:
    """Remove o nome da seção que algumas exportações do Tainacan grudam no título.

    "TítuloIdentificação do Objeto:" vira "Título": corta o sufixo terminado em ":" que começa
    com maiúscula grudada ao caractere anterior e se repete em pelo menos duas colunas.
    """

    def cortes(t: str) -> list[int]:
        return [k for k in range(1, len(t)) if t[k].isupper() and not t[k - 1].isspace()]

    com_dois_pontos = [t for t in titulos if t.endswith(":")]
    if len(com_dois_pontos) < 2:
        return titulos
    contagem: dict[str, int] = {}
    for t in com_dois_pontos:
        for sufixo in {t[k:] for k in cortes(t)}:
            contagem[sufixo] = contagem.get(sufixo, 0) + 1

    def sem_secao(t: str) -> str:
        if not t.endswith(":"):
            return t
        melhor: tuple[int, int, str] | None = None
        for k in cortes(t):
            sufixo, base = t[k:], t[:k].strip()
            total = contagem.get(sufixo, 0)
            if total < 2 or not base:
                continue
            if melhor is None or (total, len(sufixo)) > (melhor[0], melhor[1]):
                melhor = (total, len(sufixo), base)
        return melhor[2] if melhor else t

    return [sem_secao(t) for t in titulos]


def _cabecalho(linha: list[str]) -> list[str]:
    return remover_secoes([titulo_coluna(c) for c in linha])


def _mapear(cabecalho: list[str], escolhidas: dict[str, str]) -> dict[str, int]:
    """Devolve o índice da coluna de cada campo: primeiro pelo nome exato, depois sem acento."""
    exatas = {nome: i for i, nome in reversed(list(enumerate(cabecalho))) if nome}
    normalizadas = {sem_acento(nome): i for i, nome in reversed(list(enumerate(cabecalho))) if nome}
    mapa: dict[str, int] = {}
    for campo in CAMPOS:
        candidatos = [escolhidas[campo]] if campo in escolhidas else SINONIMOS[campo]
        for nome in candidatos:
            if limpar(nome) in exatas:
                mapa[campo] = exatas[limpar(nome)]
                break
            if sem_acento(nome) in normalizadas:
                mapa[campo] = normalizadas[sem_acento(nome)]
                break
    return mapa


def _ler_linhas(
    caminho: Path, aba: str | None
) -> list[tuple[str, list[list[str]], list[int] | None]]:
    """Lê as abas como listas de textos (CSV vira uma aba só, com o número de linha física)."""
    if caminho.suffix.lower() == ".csv":
        bruto = caminho.read_bytes()
        try:
            texto = bruto.decode("utf-8-sig")
        except UnicodeDecodeError:
            texto = bruto.decode("cp1252")
        # O delimitador é o mais frequente na primeira linha (o cabeçalho), não no arquivo todo:
        # descrições com muitas vírgulas não enganam a escolha.
        # Como no site: \r isolado ou \r\n viram quebra de linha antes de ler o CSV.
        texto = texto.replace("\r\n", "\n").replace("\r", "\n")
        primeira = next((linha for linha in texto.splitlines() if linha.strip()), "")
        delimitador = max(";,\t", key=primeira.count)
        leitor = csv.reader(io.StringIO(texto, newline=""), delimiter=delimitador)
        linhas, numeros, anterior = [], [], 0
        for linha in leitor:
            # Linha física onde o registro começa (quebras dentro de aspas ocupam várias).
            numeros.append(anterior + 1)
            anterior = leitor.line_num
            linhas.append([_texto_celula(c) for c in linha])
        return [(caminho.stem, linhas, numeros)]
    if caminho.suffix.lower() not in {".xlsx", ".xlsm"}:
        raise ErroComparacao(f"{caminho.name}: formato não suportado (use .xlsx, .xlsm ou .csv).")
    try:
        from openpyxl import load_workbook
    except ImportError as erro:  # pragma: no cover - depende do ambiente
        raise ErroComparacao("É preciso o pacote openpyxl (pip install openpyxl).") from erro
    livro = load_workbook(caminho, read_only=True, data_only=True)
    try:
        nomes = livro.sheetnames
        if aba is not None:
            if aba not in nomes:
                raise ErroComparacao(
                    f"{caminho.name}: aba '{aba}' não encontrada. Abas: {', '.join(nomes)}."
                )
            nomes = [aba]
        return [
            (
                nome,
                [
                    # Célula de erro (#N/A, #REF!...) é vazia, como no leitor do site.
                    ["" if c.data_type == "e" else _texto_celula(c.value) for c in linha]
                    for linha in livro[nome].iter_rows()
                ],
                None,
            )
            for nome in nomes
        ]
    finally:
        livro.close()


def ler_planilha(
    caminho: Path,
    nome: str,
    *,
    aba: str | None = None,
    colunas: dict[str, str] | None = None,
) -> Planilha:
    """Lê a planilha, acha a aba e a linha do cabeçalho e indexa os itens pelo número."""
    escolhidas = colunas or {}
    melhor = None
    for nome_aba, linhas, numeros in _ler_linhas(caminho, aba):
        for indice, linha in enumerate(linhas[:LINHAS_PROCURA_CABECALHO]):
            mapa = _mapear(_cabecalho(linha), escolhidas)
            if "patrimonio" in mapa and (melhor is None or len(mapa) > melhor[0]):
                melhor = (len(mapa), nome_aba, indice, linhas, mapa, numeros)
    if melhor is None:
        nomes = " | ".join(
            [escolhidas["patrimonio"]] if "patrimonio" in escolhidas else SINONIMOS["patrimonio"]
        )
        raise ErroComparacao(
            f"{caminho.name}: não achei a coluna do número de patrimônio ({nomes}) nas "
            f"{LINHAS_PROCURA_CABECALHO} primeiras linhas. Use --colunas-a/--colunas-b."
        )
    _, nome_aba, indice, linhas, mapa, numeros = melhor
    if numeros is None:
        numeros = list(range(1, len(linhas) + 1))
    cabecalho = _cabecalho(linhas[indice])
    planilha = Planilha(
        nome=nome,
        arquivo=caminho.name,
        aba=nome_aba,
        linha_cabecalho=numeros[indice],
        colunas={campo: cabecalho[i] for campo, i in mapa.items()},
    )
    primeira: dict[str, int] = {}
    for numero_linha, linha in zip(numeros[indice + 1 :], linhas[indice + 1 :], strict=True):
        if not any(linha):
            continue
        planilha.total_linhas += 1
        campos = {campo: (linha[i] if i < len(linha) else "") for campo, i in mapa.items()}
        patrimonio = campos["patrimonio"]
        chave = chave_busca(patrimonio)
        if not chave:
            planilha.sem_numero.append(numero_linha)
        elif eh_vago(patrimonio):
            planilha.vagos.append(numero_linha)
        else:
            item = Item(patrimonio, numero_linha, campos)
            planilha.ocorrencias.append(item)
            if chave in planilha.itens:
                planilha.repetidos.append((patrimonio, numero_linha, primeira[chave]))
            else:
                primeira[chave] = numero_linha
                planilha.itens[chave] = item
    return planilha


# --- Conciliação (regras 2.0.0) -------------------------------------------------------------
#
# Mesma especificação de cloudflare/src/nucleo/conciliacao.ts, verificada pelo contrato
# contrato/conciliacao.json (inclusive a impressão SHA-256 do resultado). Camadas, da mais
# forte para a mais fraca, nunca promovidas automaticamente: correspondência determinística,
# equivalência aprovada, sugestão heurística e divergência.

VERSAO_REGRAS = "2.0.0"
# Cópia de contrato/equivalencias.json (um teste garante que estão iguais), para este arquivo
# funcionar sozinho. Regras só entram depois de aprovadas.
EQUIVALENCIAS_PADRAO: dict = {"versao": "0", "regras": []}
SEMENTE_PADRAO = "conciliacao-v2"
AMOSTRA_POR_ESTRATO_PADRAO = 30
CLASSES = (
    "igual_exato",
    "igual_normalizado",
    "equivalente",
    "sugestao",
    "diverge",
    "falta_a",
    "falta_b",
    "vazio",
)
STATUS = (
    "divergente",
    "sugestao",
    "ambiguo",
    "incompleto",
    "equivalente",
    "igual",
    "so_a",
    "so_b",
)
ESTRATOS = ("divergente", "sugestao", "incompleto", "equivalente", "igual", "so_a", "so_b")
DIGITOS = re.compile(r"[0-9]+")


@dataclass
class Lado:
    nome: str
    itens: list[Item]  # todas as linhas com número, inclusive repetidas, na ordem da planilha
    sem_numero: int = 0
    vagos: int = 0
    # False quando a origem não registrou as linhas sem número e VAGO (cobertura desconhecida).
    ignoradas_conhecidas: bool = True


@dataclass
class Celula:
    a: str
    b: str
    classe: str
    regra: str | None = None
    motivo: str | None = None


@dataclass
class Repeticao:
    lado: str
    busca: str
    patrimonio: str
    tipo: str
    ocorrencias: list[Item]


@dataclass
class Linha:
    busca: str
    patrimonio: str
    status: str
    atipico: bool
    item_a: Item | None
    item_b: Item | None
    celulas: dict[str, Celula]
    repeticao_a: str | None
    repeticao_b: str | None


@dataclass
class Metrica:
    id: str
    nome: str
    definicao: str
    numerador: int | None
    denominador: int


@dataclass
class Resultado:
    nome_a: str
    nome_b: str
    campos: tuple[str, ...]
    versao_equivalencias: str
    regras_equivalencia: int
    semente: str
    amostra_por_estrato: int
    linhas: list[Linha]
    contagem: dict[str, int]
    por_campo: dict[str, dict[str, int]]
    repeticoes: list[Repeticao]
    amostra: list[tuple[str, int, Linha]]  # (estrato, população do estrato, linha)
    metricas: list[Metrica]
    verificacoes: list[tuple[str, int, int, bool]]
    canonico: str
    totais: dict[str, int]

    @property
    def impressao(self) -> str:
        return hashlib.sha256(self.canonico.encode("utf-8")).hexdigest()


def eh_digitos(texto: str) -> bool:
    return DIGITOS.fullmatch(texto) is not None


def ordem_busca(chave: str) -> tuple[int, int, str]:
    """Numérica para números só com dígitos (sem zeros à esquerda), depois texto."""
    return (0, len(chave), chave) if eh_digitos(chave) else (1, 0, chave)


def fnv1a(texto: str) -> int:
    """FNV-1a de 32 bits sobre os bytes UTF-8 (sorteio igual ao do núcleo TypeScript)."""
    h = 0x811C9DC5
    for byte in texto.encode("utf-8"):
        h = ((h ^ byte) * 0x01000193) & 0xFFFFFFFF
    return h


def _chave_regra(campo: str, x: str, y: str) -> tuple[str, str, str]:
    return (campo, x, y) if x <= y else (campo, y, x)


def indexar_regras(conjunto: dict | None) -> dict[tuple[str, str, str], str]:
    regras: dict[tuple[str, str, str], str] = {}
    for regra in (conjunto or {}).get("regras", []):
        # Só vale regra com aprovação registrada (quem e quando).
        if not str(regra.get("aprovadaPor") or "").strip():
            continue
        if not str(regra.get("aprovadaEm") or "").strip():
            continue
        x, y = (sem_acento(v) for v in regra["valores"])
        if x and y and x != y:
            regras[_chave_regra(regra["campo"], x, y)] = regra["id"]
    return regras


LIGACOES = frozenset({"de", "da", "do", "das", "dos", "e"})
SIGLA = re.compile(r"[a-z]{2,6}")  # uma letra isolada não é sigla


def _eh_sigla(sigla: str, extenso: str) -> bool:
    """ "sg" é sigla de "secretaria geral": uma palavra só de letras igual às iniciais do outro."""
    if not SIGLA.fullmatch(sigla):
        return False
    palavras = [p for p in extenso.split(" ") if p and p not in LIGACOES]
    return len(palavras) == len(sigla) and "".join(p[0] for p in palavras) == sigla


def classificar_celula(campo: str, a: str, b: str, regras: dict) -> Celula:
    norm_a, norm_b = sem_acento(a), sem_acento(b)
    if not norm_a and not norm_b:
        return Celula(a, b, "vazio")
    if not norm_a:
        return Celula(a, b, "falta_a")
    if not norm_b:
        return Celula(a, b, "falta_b")
    if a == b:
        return Celula(a, b, "igual_exato")
    if norm_a == norm_b:
        return Celula(a, b, "igual_normalizado")
    regra = regras.get(_chave_regra(campo, norm_a, norm_b))
    if regra is not None:
        return Celula(a, b, "equivalente", regra=regra)
    if norm_a.replace(" ", "") == norm_b.replace(" ", ""):
        return Celula(a, b, "sugestao", motivo="Difere só por espaços")
    tokens_a = {t for t in norm_a.split(" ") if t}
    tokens_b = {t for t in norm_b.split(" ") if t}
    if tokens_a and tokens_a == tokens_b:
        return Celula(a, b, "sugestao", motivo="Mesmas partes em outra ordem")
    if tokens_a and len(tokens_a) < len(tokens_b) and tokens_a <= tokens_b:
        return Celula(a, b, "sugestao", motivo="Valor de A contido no de B")
    if tokens_b and len(tokens_b) < len(tokens_a) and tokens_b <= tokens_a:
        return Celula(a, b, "sugestao", motivo="Valor de B contido no de A")
    if _eh_sigla(norm_a, norm_b) or _eh_sigla(norm_b, norm_a):
        return Celula(a, b, "sugestao", motivo="Possível sigla")
    return Celula(a, b, "diverge")


def _status_do_par(celulas: list[Celula]) -> str:
    classes = {c.classe for c in celulas}
    if "diverge" in classes:
        return "divergente"
    if "sugestao" in classes:
        return "sugestao"
    if classes & {"falta_a", "falta_b", "vazio"}:
        return "incompleto"
    if "equivalente" in classes:
        return "equivalente"
    return "igual"


def _estrato(status: str) -> str | None:
    return status if status in ESTRATOS else None


def conciliar(
    lado_a: Lado,
    lado_b: Lado,
    *,
    campos: tuple[str, ...] = COMPARADOS_PADRAO,
    equivalencias: dict | None = None,
    semente: str = SEMENTE_PADRAO,
    amostra_por_estrato: int = AMOSTRA_POR_ESTRATO_PADRAO,
) -> Resultado:
    campos = tuple(campos)
    regras = indexar_regras(equivalencias)
    nome_a, nome_b = lado_a.nome, lado_b.nome

    def agrupar(itens: list[Item]) -> dict[str, list[Item]]:
        grupos: dict[str, list[Item]] = {}
        for item in itens:
            grupos.setdefault(chave_busca(item.patrimonio), []).append(item)
        return grupos

    grupos_a, grupos_b = agrupar(lado_a.itens), agrupar(lado_b.itens)

    def tipo(ocorrencias: list[Item]) -> str | None:
        if len(ocorrencias) < 2:
            return None
        assinaturas = {tuple(sem_acento(o.campos.get(c, "")) for c in campos) for o in ocorrencias}
        return "identica" if len(assinaturas) == 1 else "conflitante"

    repeticoes: list[Repeticao] = []
    tipos: dict[str, dict[str, str]] = {"a": {}, "b": {}}
    for lado, grupos in (("a", grupos_a), ("b", grupos_b)):
        for busca, ocorrencias in grupos.items():
            t = tipo(ocorrencias)
            if t is not None:
                tipos[lado][busca] = t
                repeticoes.append(Repeticao(lado, busca, ocorrencias[0].patrimonio, t, ocorrencias))
    repeticoes.sort(key=lambda r: (r.lado, ordem_busca(r.busca)))

    por_campo = {c: dict.fromkeys(CLASSES, 0) for c in campos}
    linhas: list[Linha] = []
    em_ambas = 0
    for busca in list(grupos_a) + [k for k in grupos_b if k not in grupos_a]:
        item_a = grupos_a[busca][0] if busca in grupos_a else None
        item_b = grupos_b[busca][0] if busca in grupos_b else None
        rep_a, rep_b = tipos["a"].get(busca), tipos["b"].get(busca)
        celulas: dict[str, Celula] = {}
        if item_a and item_b:
            em_ambas += 1
            if "conflitante" in (rep_a, rep_b):
                status = "ambiguo"  # repetido com dados conflitantes: não comparado
            else:
                for c in campos:
                    cel = classificar_celula(
                        c, item_a.campos.get(c, ""), item_b.campos.get(c, ""), regras
                    )
                    celulas[c] = cel
                    por_campo[c][cel.classe] += 1
                status = _status_do_par(list(celulas.values()))
        else:
            status = "so_a" if item_a else "so_b"
        patrimonio = (item_a or item_b).patrimonio
        linhas.append(
            Linha(
                busca,
                patrimonio,
                status,
                not eh_digitos(busca),
                item_a,
                item_b,
                celulas,
                rep_a,
                rep_b,
            )
        )
    linhas.sort(key=lambda ln: (STATUS.index(ln.status), ordem_busca(ln.busca)))
    contagem = dict.fromkeys(STATUS, 0)
    for linha in linhas:
        contagem[linha.status] += 1

    amostra: list[tuple[str, int, Linha]] = []
    for estrato in ESTRATOS:
        do_estrato = [ln for ln in linhas if _estrato(ln.status) == estrato]
        sorteados = sorted(
            do_estrato, key=lambda ln: (fnv1a(f"{semente}|{ln.busca}"), ordem_busca(ln.busca))
        )[:amostra_por_estrato]
        for linha in sorted(sorteados, key=lambda ln: ordem_busca(ln.busca)):
            amostra.append((estrato, len(do_estrato), linha))

    itens_a, itens_b = len(lado_a.itens), len(lado_b.itens)
    unicos_a, unicos_b = len(grupos_a), len(grupos_b)

    def soma(classes: tuple[str, ...]) -> int:
        return sum(por_campo[c][k] for c in campos for k in classes)

    def preenchidos(grupos: dict[str, list[Item]]) -> int:
        # Campo preenchido em alguma ocorrência: não depende da ordem das linhas repetidas.
        return sum(
            1
            for g in grupos.values()
            for c in campos
            if any(sem_acento(o.campos.get(c, "")) for o in g)
        )

    com_diferenca = soma(("equivalente", "sugestao", "diverge"))
    rastreaveis = sum(
        1
        for ln in linhas
        if (not ln.item_a or ln.item_a.linha > 0) and (not ln.item_b or ln.item_b.linha > 0)
    )
    cobertura = (
        "Linhas com número de patrimônio utilizável sobre as linhas preenchidas lidas "
        "(sem número e VAGO ficam fora)."
    )
    completude = "Campos comparados preenchidos sobre bens distintos × campos comparados."
    metricas = [
        Metrica(
            "cobertura_a",
            f"Cobertura ({nome_a})",
            cobertura,
            itens_a if lado_a.ignoradas_conhecidas else None,
            itens_a + lado_a.sem_numero + lado_a.vagos,
        ),
        Metrica(
            "cobertura_b",
            f"Cobertura ({nome_b})",
            cobertura,
            itens_b if lado_b.ignoradas_conhecidas else None,
            itens_b + lado_b.sem_numero + lado_b.vagos,
        ),
        Metrica(
            "unicidade_a",
            f"Unicidade ({nome_a})",
            "Números distintos sobre as linhas com número.",
            unicos_a,
            itens_a,
        ),
        Metrica(
            "unicidade_b",
            f"Unicidade ({nome_b})",
            "Números distintos sobre as linhas com número.",
            unicos_b,
            itens_b,
        ),
        Metrica(
            "completude_a",
            f"Completude ({nome_a})",
            completude,
            preenchidos(grupos_a),
            unicos_a * len(campos),
        ),
        Metrica(
            "completude_b",
            f"Completude ({nome_b})",
            completude,
            preenchidos(grupos_b),
            unicos_b * len(campos),
        ),
        Metrica(
            "correspondencia_a",
            f"Correspondência ({nome_a})",
            f"Bens distintos de {nome_a} encontrados em {nome_b}.",
            em_ambas,
            unicos_a,
        ),
        Metrica(
            "ambiguidade",
            "Ambiguidade",
            "Bens nas duas planilhas com número repetido e dados conflitantes "
            "(não conclusivos) sobre os bens nas duas.",
            contagem["ambiguo"],
            em_ambas,
        ),
        Metrica(
            "diferenca_forma",
            "Diferença só de forma",
            "Campos iguais após ignorar acentos, maiúsculas e pontuação, sobre os campos "
            "preenchidos nos dois lados.",
            soma(("igual_normalizado",)),
            soma(("igual_exato", "igual_normalizado", "equivalente", "sugestao", "diverge")),
        ),
        Metrica(
            "equivalencia",
            "Equivalência semântica",
            "Diferenças reconhecidas como equivalentes por regras aprovadas, sobre as "
            "diferenças que restam após a normalização.",
            soma(("equivalente",)),
            com_diferenca,
        ),
        Metrica(
            "sugestoes",
            "Sugestões heurísticas",
            "Diferenças com indício de equivalência (espaços, ordem, valor contido no "
            "outro ou sigla), "
            "ainda não validadas, sobre as diferenças que restam após a normalização.",
            soma(("sugestao",)),
            com_diferenca,
        ),
        Metrica(
            "divergencia_confirmada",
            "Divergência confirmada",
            "Bens divergentes com decisão registrada na aba Divergências, sobre os bens "
            "divergentes. Calculada no Excel a partir da coluna Decisão.",
            None,
            contagem["divergente"],
        ),
        Metrica(
            "rastreabilidade",
            "Rastreabilidade",
            "Linhas do resultado com a linha de origem de cada lado presente.",
            rastreaveis,
            len(linhas),
        ),
    ]

    def extras(grupos: dict[str, list[Item]]) -> int:
        return sum(len(g) - 1 for g in grupos.values())

    def v(descricao: str, esperado: int, obtido: int) -> tuple[str, int, int, bool]:
        return (descricao, esperado, obtido, esperado == obtido)

    pares = sum(
        contagem[s]
        for s in ("divergente", "sugestao", "ambiguo", "incompleto", "equivalente", "igual")
    )
    verificacoes = [
        v(
            f"Linhas com número de {nome_a} = distintos + repetições",
            itens_a,
            unicos_a + extras(grupos_a),
        ),
        v(
            f"Linhas com número de {nome_b} = distintos + repetições",
            itens_b,
            unicos_b + extras(grupos_b),
        ),
        v(
            f"Distintos de {nome_a} = nas duas + só em {nome_a}",
            unicos_a,
            em_ambas + contagem["so_a"],
        ),
        v(
            f"Distintos de {nome_b} = nas duas + só em {nome_b}",
            unicos_b,
            em_ambas + contagem["so_b"],
        ),
        v("Nas duas = soma das situações", em_ambas, pares),
        v(
            "Linhas do resultado = nas duas + só A + só B",
            len(linhas),
            em_ambas + contagem["so_a"] + contagem["so_b"],
        ),
    ] + [
        v(
            f"Classes do campo {c} = nas duas − ambíguos",
            em_ambas - contagem["ambiguo"],
            sum(por_campo[c].values()),
        )
        for c in campos
    ]

    versao_eq = (equivalencias or {}).get("versao", "-")
    canonico = "\n".join(
        [
            f"regras={VERSAO_REGRAS};equivalencias={versao_eq};campos={','.join(campos)}",
            f"totais={itens_a},{lado_a.sem_numero},{lado_a.vagos},"
            f"{itens_b},{lado_b.sem_numero},{lado_b.vagos}",
        ]
        + [
            f"rep\t{x.lado}\t{x.busca}\t{x.tipo}\t" + ",".join(str(o.linha) for o in x.ocorrencias)
            for x in repeticoes
        ]
        + [
            f"{ln.busca}\t{ln.status}\t"
            + ",".join(ln.celulas[c].classe if c in ln.celulas else "-" for c in campos)
            for ln in sorted(linhas, key=lambda ln: ordem_busca(ln.busca))
        ]
    )
    return Resultado(
        nome_a,
        nome_b,
        campos,
        versao_eq,
        len(regras),
        semente,
        amostra_por_estrato,
        linhas,
        contagem,
        por_campo,
        repeticoes,
        amostra,
        metricas,
        verificacoes,
        canonico,
        {
            "itens_a": itens_a,
            "itens_b": itens_b,
            "unicos_a": unicos_a,
            "unicos_b": unicos_b,
            "em_ambas": em_ambas,
        },
    )


def lado_da_planilha(planilha: Planilha) -> Lado:
    return Lado(planilha.nome, planilha.ocorrencias, len(planilha.sem_numero), len(planilha.vagos))


# --- Excel -----------------------------------------------------------------------------------
#
# Mesma estrutura de cloudflare/src/nucleo/relatorio-comparacao.ts (o contrato confere os nomes
# das abas e a quantidade de linhas de cada uma).

CONTROLE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
CORES = {
    "diverge": "F8CBAD",
    "sugestao": "FFE699",
    "equivalente": "C6E0B4",
    "falta_a": "D9D9D9",
    "falta_b": "D9D9D9",
}
DEFINICAO_STATUS = {
    "divergente": "Ao menos um campo diverge depois de todas as camadas.",
    "sugestao": "Sem divergência firme, mas com diferença que parece a mesma informação. "
    "Precisa de validação.",
    "ambiguo": "Número repetido com dados conflitantes numa das planilhas: não comparado.",
    "incompleto": "Sem divergência, mas com campo vazio em um dos lados ou nos dois.",
    "equivalente": "Todas as diferenças cobertas por regras de equivalência aprovadas.",
    "igual": "Todos os campos iguais, exatamente ou após a normalização.",
    "so_a": "Número que não aparece na outra planilha.",
    "so_b": "Número que não aparece na outra planilha.",
}
DEFINICAO_CLASSE = {
    "igual_exato": "Correspondência determinística: valores idênticos.",
    "igual_normalizado": "Correspondência determinística: iguais ignorando acentos, maiúsculas, "
    "pontuação e espaços repetidos.",
    "equivalente": "Par de valores numa regra de equivalência aprovada (arquivo versionado).",
    "sugestao": "Heurística: difere só por espaços, tem as mesmas partes em outra ordem, um "
    "valor está contido no outro ou parece sigla do outro. Não é equivalência.",
    "diverge": "Diferença que nenhuma camada explica.",
    "falta_a": "Vazio na primeira planilha.",
    "falta_b": "Vazio na segunda planilha.",
    "vazio": "Vazio nas duas planilhas.",
}


def rotulo_status(s: str, a: str, b: str) -> str:
    return {
        "divergente": "Divergente",
        "sugestao": "Sugestão de equivalência",
        "ambiguo": "Ambíguo (repetido com dados conflitantes)",
        "incompleto": "Incompleto (falta informação)",
        "equivalente": "Equivalente por regra aprovada",
        "igual": "Igual",
        "so_a": f"Só em {a}",
        "so_b": f"Só em {b}",
    }[s]


def rotulo_classe(c: str, a: str, b: str) -> str:
    return {
        "igual_exato": "Igual (exato)",
        "igual_normalizado": "Igual após normalização",
        "equivalente": "Equivalente (regra aprovada)",
        "sugestao": "Sugestão heurística",
        "diverge": "Diverge",
        "falta_a": f"Falta em {a}",
        "falta_b": f"Falta em {b}",
        "vazio": "Vazio nas duas",
    }[c]


def rotulo_estrato(e: str, a: str, b: str) -> str:
    return {
        "divergente": "Divergente",
        "sugestao": "Sugestão",
        "incompleto": "Incompleto",
        "equivalente": "Equivalente",
        "igual": "Igual",
        "so_a": f"Só em {a}",
        "so_b": f"Só em {b}",
    }[e]


def _corte_utf16(texto: str, limite: int) -> str:
    """Corta em `limite` unidades UTF-16 (a conta do Excel) sem partir caractere."""
    saida, tamanho = [], 0
    for ch in texto:
        t = 2 if ord(ch) > 0xFFFF else 1
        if tamanho + t > limite:
            break
        saida.append(ch)
        tamanho += t
    return "".join(saida)


def criterio_literal(texto: str) -> str:
    """Texto literal num critério de COUNTIF: escapa curingas (~ * ?) e aspas."""
    return re.sub(r"[~*?]", lambda m: "~" + m.group(0), texto).replace('"', '""')


def formula_revocacao(contagem: dict[str, int], acerto) -> str:
    """Revocação: só entram os estratos com bens, para um estrato vazio não anular a conta."""
    n_div = contagem["divergente"]
    encontrados = f"({n_div}*{acerto('divergente')})" if n_div > 0 else "0"
    perdidos = [
        f"({contagem[e]}*(1-{acerto(e)}))"
        for e in ("sugestao", "incompleto", "equivalente", "igual")
        if contagem[e] > 0
    ]
    return f'IFERROR({encontrados}/({"+".join([encontrados, *perdidos])}),"")'


def nome_aba_valido(nome: str, usados: set[str]) -> str:
    """O Excel não aceita []:*?/\\ nem apóstrofo nas pontas, e corta em 31 unidades UTF-16."""

    def sem_apostrofo(t: str) -> str:
        return t.strip("'").strip()

    limpo = sem_apostrofo(re.sub(r"[\[\]:*?/\\]", "-", nome).strip()) or "Aba"
    base = sem_apostrofo(_corte_utf16(limpo, 31)) or "Aba"
    candidato, n = base, 2
    while candidato.lower() in usados:
        sufixo = f" ({n})"
        candidato, n = _corte_utf16(base, 31 - len(sufixo)) + sufixo, n + 1
    usados.add(candidato.lower())
    return candidato


@dataclass
class Numero:
    valor: float
    formato: str | None = None


@dataclass
class Formula:
    texto: str
    formato: str | None = None


@dataclass
class Aba:
    nome: str
    cabecalho: list[str]
    linhas: list[list[object]] = field(default_factory=list)
    larguras: list[int] = field(default_factory=list)
    cores: list[list[str | None]] = field(default_factory=list)
    negrito: set[int] = field(default_factory=set)
    filtro: bool = False
    listas: list[tuple[int, list[str]]] = field(default_factory=list)


def _sem_virgula(texto: str) -> str:
    return re.sub(r'[",]', " ", texto)


def _pct(numerador: int, denominador: int) -> object:
    return Numero(numerador / denominador, "0.0%") if denominador > 0 else ""


def _descricao(ln: Linha) -> str:
    if ln.item_a and "descricao" in ln.item_a.campos:
        return ln.item_a.campos["descricao"]
    if ln.item_b and "descricao" in ln.item_b.campos:
        return ln.item_b.campos["descricao"]
    return ""


def letra_coluna(indice: int) -> str:
    from openpyxl.utils import get_column_letter

    return get_column_letter(indice + 1)


def _aba_por_bem(
    r: Resultado,
    nome: str,
    linhas: list[Linha],
    extras_cab: list[str],
    extras_larg: list[int],
    extras_valores,
    decisoes: list[str] | None,
) -> Aba:
    a, b = r.nome_a, r.nome_b
    cab = [f"Patrimônio ({a})", f"Patrimônio ({b})", "Número atípico", "Descrição"]
    larg = [16, 16, 10, 50]
    for c in r.campos:
        cab += [f"{ROTULOS[c]} ({a})", f"{ROTULOS[c]} ({b})", f"Classe — {ROTULOS[c]}"]
        larg += [28, 28, 20]
    cab += [f"Linha {a}", f"Linha {b}"]
    larg += [9, 9]
    n_detalhe = len(cab)
    decisao = ["Decisão", "Responsável", "Data", "Observação"] if decisoes else []
    aba = Aba(
        nome,
        cab + extras_cab + decisao,
        larguras=larg + extras_larg + ([24, 18, 12, 40] if decisoes else []),
        filtro=True,
        listas=[(n_detalhe + len(extras_cab), [_sem_virgula(d) for d in decisoes])]
        if decisoes
        else [],
    )
    for ln in linhas:
        valores: list[object] = [
            ln.item_a.patrimonio if ln.item_a else "",
            ln.item_b.patrimonio if ln.item_b else "",
            "sim" if ln.atipico else "",
            _descricao(ln),
        ]
        cores: list[str | None] = [None, None, None, None]
        for c in r.campos:
            cel = ln.celulas.get(c)
            cor = CORES.get(cel.classe) if cel else None
            valores += [
                cel.a if cel else (ln.item_a.campos.get(c, "") if ln.item_a else ""),
                cel.b if cel else (ln.item_b.campos.get(c, "") if ln.item_b else ""),
                rotulo_classe(cel.classe, a, b) if cel else "",
            ]
            cores += [cor, cor, cor]
        valores += [
            Numero(ln.item_a.linha) if ln.item_a else "",
            Numero(ln.item_b.linha) if ln.item_b else "",
        ]
        aba.linhas.append(valores + extras_valores(ln) + [""] * len(decisao))
        aba.cores.append(cores)
    return aba


def montar_relatorio(r: Resultado, origens: dict[str, dict], impressao: str, gerado_em: str):
    a, b, campos = r.nome_a, r.nome_b, r.campos

    def por(*status: str) -> list[Linha]:
        return [ln for ln in r.linhas if ln.status in status]

    sem = ([], [], lambda ln: [])
    divergencias = _aba_por_bem(
        r,
        "Divergências",
        por("divergente"),
        *sem,
        [
            f"Corrigir em {a}",
            f"Corrigir em {b}",
            "Corrigir nas duas",
            "Equivalente (propor regra)",
            "Analisar",
        ],
    )
    sugestoes = _aba_por_bem(
        r,
        "Sugestões",
        por("sugestao"),
        ["Motivo da sugestão"],
        [40],
        lambda ln: [
            "; ".join(
                f"{ROTULOS[c]}: {ln.celulas[c].motivo}"
                for c in campos
                if c in ln.celulas and ln.celulas[c].classe == "sugestao"
            )
        ],
        ["Aprovar equivalência", "Divergência real", "Analisar"],
    )
    incompletos = _aba_por_bem(
        r,
        "Incompletos",
        por("incompleto"),
        *sem,
        [f"Completar em {a}", f"Completar em {b}", "Analisar"],
    )
    iguais = _aba_por_bem(
        r,
        "Iguais",
        por("igual", "equivalente"),
        ["Regra aplicada"],
        [16],
        lambda ln: [
            ", ".join(
                ln.celulas[c].regra for c in campos if c in ln.celulas and ln.celulas[c].regra
            )
        ],
        None,
    )

    reps = {(x.lado, x.busca): x for x in r.repeticoes}
    # A descrição já tem coluna própria: não repetir quando ela também é comparada.
    sem_descricao = [c for c in campos if c != "descricao"]
    ambiguos = Aba(
        "Ambíguos",
        ["Patrimônio", "Planilha", "Linha", "Descrição"]
        + [ROTULOS[c] for c in sem_descricao]
        + ["Tipo"],
        larguras=[16, 10, 9, 50] + [28] * len(sem_descricao) + [22],
        filtro=True,
    )
    for ln in por("ambiguo"):
        for lado, nome, item in (("a", a, ln.item_a), ("b", b, ln.item_b)):
            rep = reps.get((lado, ln.busca))
            for o in rep.ocorrencias if rep else ([item] if item else []):
                tipo = (
                    ("Repetição idêntica" if rep.tipo == "identica" else "Repetição conflitante")
                    if rep
                    else "Sem repetição"
                )
                ambiguos.linhas.append(
                    [o.patrimonio, nome, Numero(o.linha), o.campos.get("descricao", "")]
                    + [o.campos.get(c, "") for c in sem_descricao]
                    + [tipo]
                )
    em_ambas = {ln.busca for ln in r.linhas if ln.item_a and ln.item_b}
    repeticoes = Aba(
        "Repetições",
        ["Planilha", "Patrimônio", "Tipo", "Ocorrências", "Linhas", "Nas duas planilhas"],
        larguras=[10, 16, 14, 12, 30, 16],
        filtro=True,
        linhas=[
            [
                a if x.lado == "a" else b,
                x.patrimonio,
                "Idêntica" if x.tipo == "identica" else "Conflitante",
                Numero(len(x.ocorrencias)),
                ", ".join(str(o.linha) for o in x.ocorrencias),
                "sim" if x.busca in em_ambas else "não",
            ]
            for x in r.repeticoes
        ],
    )

    campos_so = ("descricao", "localizacao", "unidade", "situacao")

    def aba_so(status: str, nome: str) -> Aba:
        aba = Aba(
            f"Só em {nome}",
            ["Patrimônio", "Número atípico"]
            + [ROTULOS[c] for c in campos_so]
            + ["Linha", "Repetição"],
            larguras=[16, 10, 60, 28, 28, 20, 9, 14],
            filtro=True,
        )
        for ln in por(status):
            item = ln.item_a if status == "so_a" else ln.item_b
            rep = ln.repeticao_a if status == "so_a" else ln.repeticao_b
            aba.linhas.append(
                [ln.patrimonio, "sim" if ln.atipico else ""]
                + [item.campos.get(c, "") for c in campos_so]
                + [
                    Numero(item.linha),
                    "" if rep is None else ("Idêntica" if rep == "identica" else "Conflitante"),
                ]
            )
        return aba

    cab_amostra = ["Estrato", "População do estrato", "Patrimônio", "Situação atribuída"]
    for c in campos:
        cab_amostra += [f"{ROTULOS[c]} ({a})", f"{ROTULOS[c]} ({b})"]
    cab_amostra += [f"Linha {a}", f"Linha {b}", "Conferência", "Observação"]
    col_conf = letra_coluna(len(cab_amostra) - 2)
    amostra = Aba(
        "Amostra",
        cab_amostra,
        larguras=[20, 12, 16, 26] + [28, 28] * len(campos) + [9, 9, 14, 40],
        filtro=True,
        listas=[(len(cab_amostra) - 2, ["Correto", "Incorreto"])],
    )
    for estrato, populacao, ln in r.amostra:
        linha = [
            rotulo_estrato(estrato, a, b),
            Numero(populacao),
            ln.patrimonio,
            rotulo_status(ln.status, a, b),
        ]
        for c in campos:
            linha += [
                ln.item_a.campos.get(c, "") if ln.item_a else "",
                ln.item_b.campos.get(c, "") if ln.item_b else "",
            ]
        linha += [
            Numero(ln.item_a.linha) if ln.item_a else "",
            Numero(ln.item_b.linha) if ln.item_b else "",
            "",
            "",
        ]
        amostra.linhas.append(linha)

    # Painel
    painel = Aba(
        "Painel",
        ["Indicador", "Valor", "Numerador", "Denominador", "Definição"],
        larguras=[46, 22, 14, 14, 90],
    )

    def secao(titulo: str) -> None:
        painel.negrito.add(len(painel.linhas))
        painel.linhas.append([titulo, "", "", "", ""])

    def proxima() -> int:
        return len(painel.linhas) + 2

    col_decisao = letra_coluna(len(divergencias.cabecalho) - 4)
    ultima_div = max(len(divergencias.linhas) + 1, 2)
    secao("INDICADORES DE QUALIDADE")
    for m in r.metricas:
        if m.id == "divergencia_confirmada":
            n = proxima()
            faixa = f"'Divergências'!{col_decisao}2:{col_decisao}{ultima_div}"
            painel.linhas.append(
                [
                    m.nome,
                    Formula(f'IF(D{n}=0,"",C{n}/D{n})', "0.0%"),
                    # Só "Corrigir ..." confirma a divergência; "Analisar" está pendente e
                    # "Equivalente (propor regra)" a nega.
                    Formula(f'COUNTIF({faixa},"Corrigir*")'),
                    Numero(m.denominador),
                    m.definicao,
                ]
            )
        elif m.numerador is None:
            painel.linhas.append(
                [
                    m.nome,
                    "não registrado",
                    # O conhecido é o numerador (linhas com número); o total lido é que falta.
                    Numero(m.denominador),
                    "não registrado",
                    f"{m.definicao} A origem não registrou as linhas sem número e VAGO.",
                ]
            )
        else:
            painel.linhas.append(
                [
                    m.nome,
                    _pct(m.numerador, m.denominador),
                    Numero(m.numerador),
                    Numero(m.denominador),
                    m.definicao,
                ]
            )
    linha_acerto: dict[str, int] = {}
    for e in ESTRATOS:
        rotulo = rotulo_estrato(e, a, b)
        n = proxima()
        linha_acerto[e] = n
        rotulo_formula = criterio_literal(rotulo)
        criterio = f'Amostra!$A:$A,"{rotulo_formula}"'
        conf = f"Amostra!${col_conf}:${col_conf}"
        painel.linhas.append(
            [
                f"Acerto na amostra — {rotulo}",
                Formula(f'IF(D{n}=0,"",C{n}/D{n})', "0.0%"),
                Formula(f'COUNTIFS({criterio},{conf},"Correto")'),
                Formula(
                    f'COUNTIFS({criterio},{conf},"Correto")+COUNTIFS({criterio},{conf},"Incorreto")'
                ),
                "Proporção marcada Correto entre os itens conferidos do estrato (aba Amostra). "
                "Correto = a situação atribuída está certa. Para divergentes, é a precisão "
                "estimada.",
            ]
        )
    painel.linhas.append(
        [
            "Revocação estimada das divergências",
            Formula(formula_revocacao(r.contagem, lambda e: f"B{linha_acerto[e]}"), "0.0%"),
            "",
            "",
            "Divergências reais encontradas sobre as reais estimadas: (divergentes × precisão) ÷ "
            "(divergentes × precisão + Σ estrato × taxa de erro), somando sugestões, incompletos, "
            "equivalentes e iguais. Um item desses estratos marcado Incorreto é divergência real "
            "não detectada. Estratos vazios ficam fora da conta.",
        ]
    )
    painel.linhas.append(
        [
            "Impressão do resultado (SHA-256)",
            impressao,
            "",
            "",
            "Reprodutibilidade: as mesmas planilhas com as mesmas regras geram a mesma impressão.",
        ]
    )
    painel.linhas.append(["", "", "", "", ""])
    secao("SITUAÇÃO DOS BENS")
    for s in STATUS:
        painel.linhas.append(
            [rotulo_status(s, a, b), Numero(r.contagem[s]), "", "", DEFINICAO_STATUS[s]]
        )
    painel.linhas.append(["", "", "", "", ""])
    secao("CLASSES POR CAMPO (bens nas duas planilhas, exceto ambíguos)")
    painel.negrito.add(len(painel.linhas))
    painel.linhas.append(["Classe"] + [ROTULOS[c] for c in campos])
    for k in CLASSES:
        painel.linhas.append([rotulo_classe(k, a, b)] + [Numero(r.por_campo[c][k]) for c in campos])
    painel.linhas.append(["", "", "", "", ""])
    secao("VERIFICAÇÕES DE RECONCILIAÇÃO DOS TOTAIS")
    for descricao, esperado, obtido, ok in r.verificacoes:
        painel.linhas.append(
            [descricao, "OK" if ok else "FALHA", Numero(esperado), Numero(obtido), ""]
        )

    # Metodologia
    met = Aba("Metodologia", ["Item", "Valor"], larguras=[40, 110])

    def item(chave: str, valor: object) -> None:
        met.linhas.append([chave, "" if valor is None else str(valor)])

    item("Ferramenta", "Central de Planilhas CGPH — conciliação de planilhas")
    item("Versão das regras", VERSAO_REGRAS)
    item(
        "Regras de equivalência",
        f"versão {r.versao_equivalencias} ({r.regras_equivalencia} regras aprovadas)",
    )
    item("Campos comparados", ", ".join(ROTULOS[c] for c in campos))
    item("Semente da amostra", r.semente)
    item("Amostra por estrato", r.amostra_por_estrato)
    item("Gerado em", gerado_em)
    item("Impressão do resultado (SHA-256)", impressao)
    met.linhas.append(["", ""])
    for nome, chave_itens in ((a, "itens_a"), (b, "itens_b")):
        o = origens[nome]
        item(f"{nome} — arquivo", o["arquivo"])
        item(f"{nome} — tamanho (bytes)", o["tamanho"])
        item(f"{nome} — SHA-256 do arquivo", o["sha256"])
        item(f"{nome} — aba", o["aba"])
        item(f"{nome} — linha do cabeçalho", o["linha_cabecalho"])
        item(f"{nome} — colunas", o["colunas"])
        item(f"{nome} — linhas com número", r.totais[chave_itens])
    met.linhas.append(["", ""])
    item(
        "Cruzamento",
        'Pelo número de patrimônio: sem zeros à esquerda e sem o sufixo ".0"; '
        "demais números sem diferenciar acentos e maiúsculas.",
    )
    item(
        "Repetições",
        "Repetição idêntica (mesmos dados nos campos comparados) usa a primeira "
        "linha; repetição conflitante torna o bem ambíguo e ele não é comparado.",
    )
    item(
        "Número atípico",
        "Número que não é formado só por dígitos (possível código interno, não um bem faltando).",
    )
    for k in CLASSES:
        item(f"Classe: {rotulo_classe(k, a, b)}", DEFINICAO_CLASSE[k])
    for s in STATUS:
        item(f"Situação: {rotulo_status(s, a, b)}", DEFINICAO_STATUS[s])
    item(
        "Ordem das camadas",
        "Determinística, equivalência aprovada, sugestão heurística, "
        "divergência. Nenhuma sugestão é promovida automaticamente.",
    )
    met.linhas.append(["", ""])
    item(
        "Ressalva",
        "Sugestões são indícios: só viram equivalência depois de aprovadas e "
        "registradas no arquivo de regras.",
    )
    item(
        "Ressalva",
        "Uma divergência só é confirmada quando a decisão é registrada na aba Divergências.",
    )
    item(
        "Ressalva",
        "A unidade responsável, sozinha, não determina se um bem pertence ao acervo "
        "histórico (RN72 pendente).",
    )
    item(
        "Ressalva",
        "Os valores mostrados são os originais das planilhas; a normalização é "
        "usada só para comparar.",
    )
    item(
        "Ressalva",
        "A amostra estima a precisão por estrato; a revocação é aproximada e depende de "
        "conferir os divergentes e os estratos sem divergência (sugestões, incompletos, "
        "equivalentes e iguais). Os não correspondidos (Só em …) medem a qualidade do cruzamento "
        "pelo número, não entram na revocação.",
    )
    item(
        "Conferência",
        "Na aba Amostra, Correto = a situação atribuída está certa (para sugestão: é mesmo a "
        "mesma informação); Incorreto = está errada (para sugestão, igual ou equivalente: é "
        "divergência real).",
    )

    return [
        painel,
        divergencias,
        sugestoes,
        incompletos,
        ambiguos,
        repeticoes,
        iguais,
        aba_so("so_a", a),
        aba_so("so_b", b),
        amostra,
        met,
    ]


def _celula(planilha, valor: object, *, fonte=None, preenchimento=None):
    from openpyxl.cell import WriteOnlyCell

    formato = None
    if isinstance(valor, Numero):
        valor, formato = valor.valor, valor.formato
    elif isinstance(valor, Formula):
        celula = WriteOnlyCell(planilha, value="=" + valor.texto)
        celula.data_type = "f"
        if valor.formato:
            celula.number_format = valor.formato
        if fonte is not None:
            celula.font = fonte
        return celula
    elif isinstance(valor, str):
        valor = CONTROLE.sub("", valor)[:32767]
    celula = WriteOnlyCell(planilha, value=valor)
    if isinstance(valor, str):
        celula.data_type = "s"  # texto sempre: zeros à esquerda e "=..." nunca viram fórmula
    if formato:
        celula.number_format = formato
    if fonte is not None:
        celula.font = fonte
    if preenchimento is not None:
        celula.fill = preenchimento
    return celula


def gravar_excel(abas: list[Aba], saida: Path) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation

    negrito = Font(bold=True)
    titulo = Font(bold=True, color="FFFFFF")
    fundo_titulo = PatternFill("solid", fgColor="1F4E8C")
    preenchimentos = {cor: PatternFill("solid", fgColor=cor) for cor in set(CORES.values())}
    livro = Workbook(write_only=True)
    usados: set[str] = set()
    for aba in abas:
        planilha = livro.create_sheet(nome_aba_valido(aba.nome, usados))
        for i, largura in enumerate(aba.larguras):
            planilha.column_dimensions[letra_coluna(i)].width = largura
        planilha.freeze_panes = "A2"
        ultima = len(aba.linhas) + 1
        if aba.filtro:
            planilha.auto_filter.ref = f"A1:{letra_coluna(len(aba.cabecalho) - 1)}{ultima}"
        for coluna, opcoes in aba.listas:
            lista = ",".join(opcoes)
            if len(lista) > 255:  # limite do Excel para a lista de opções
                continue
            validacao = DataValidation(
                type="list", formula1=f'"{lista}"', allow_blank=True, showErrorMessage=True
            )
            letra = letra_coluna(coluna)
            validacao.add(f"{letra}2:{letra}{max(ultima, 2)}")
            planilha.data_validations.append(validacao)
        planilha.append(
            [_celula(planilha, t, fonte=titulo, preenchimento=fundo_titulo) for t in aba.cabecalho]
        )
        for i, linha in enumerate(aba.linhas):
            fonte = negrito if i in aba.negrito else None
            cores = aba.cores[i] if i < len(aba.cores) else []
            planilha.append(
                [
                    _celula(
                        planilha,
                        valor,
                        fonte=fonte,
                        preenchimento=preenchimentos[cores[j]]
                        if j < len(cores) and cores[j]
                        else None,
                    )
                    for j, valor in enumerate(linha)
                ]
            )
    saida.parent.mkdir(parents=True, exist_ok=True)
    livro.save(saida)


def origem_da_planilha(planilha: Planilha, caminho: Path) -> dict:
    return {
        "arquivo": planilha.arquivo,
        "tamanho": caminho.stat().st_size,
        "sha256": hashlib.sha256(caminho.read_bytes()).hexdigest(),
        "aba": planilha.aba,
        "linha_cabecalho": planilha.linha_cabecalho,
        "colunas": "; ".join(f"{c}: {nome}" for c, nome in planilha.colunas.items()),
    }


# --- Linha de comando ----------------------------------------------------------------------


def _colunas_opcao(texto: str | None) -> dict[str, str]:
    """Converte "patrimonio=Nº Patrim.;localizacao=Local" em dicionário."""
    if not texto:
        return {}
    escolhidas: dict[str, str] = {}
    for parte in texto.split(";"):
        if not parte.strip():
            continue
        campo, sep, coluna = parte.partition("=")
        campo = campo.strip()
        if not sep or campo not in CAMPOS or not coluna.strip():
            raise ErroComparacao(
                f"Opção de coluna inválida: '{parte}'. Campos: {', '.join(CAMPOS)}."
            )
        escolhidas[campo] = coluna.strip()
    return escolhidas


def configurar_parser(parser: argparse.ArgumentParser) -> argparse.ArgumentParser:
    parser.add_argument("planilha_a", type=Path, help="primeira planilha (.xlsx, .xlsm ou .csv)")
    parser.add_argument("planilha_b", type=Path, help="segunda planilha")
    parser.add_argument(
        "-o",
        "--saida",
        type=Path,
        default=Path("conciliacao.xlsx"),
        help="Excel a gerar (padrão: conciliacao.xlsx)",
    )
    parser.add_argument(
        "--nome-a", help="nome curto da primeira planilha (padrão: CGPH)", default="CGPH"
    )
    parser.add_argument(
        "--nome-b", help="nome curto da segunda planilha (padrão: CPAT)", default="CPAT"
    )
    parser.add_argument(
        "--aba-a", help="aba da primeira planilha (padrão: a que tiver o cabeçalho)"
    )
    parser.add_argument("--aba-b", help="aba da segunda planilha")
    parser.add_argument(
        "--colunas-a", help='colunas da primeira, ex.: "patrimonio=Nº Patrim.;unidade=UORG"'
    )
    parser.add_argument("--colunas-b", help="colunas da segunda, no mesmo formato")
    parser.add_argument(
        "--campos",
        default=",".join(COMPARADOS_PADRAO),
        help="campos comparados (padrão: localizacao,unidade,situacao; pode incluir descricao)",
    )
    parser.add_argument(
        "--equivalencias",
        type=Path,
        help="arquivo JSON de regras de equivalência aprovadas (padrão: as embutidas, iguais a "
        "contrato/equivalencias.json)",
    )
    parser.add_argument(
        "--amostra",
        type=int,
        default=AMOSTRA_POR_ESTRATO_PADRAO,
        help=f"itens sorteados por estrato para validação (padrão: {AMOSTRA_POR_ESTRATO_PADRAO})",
    )
    parser.add_argument(
        "--semente", default=SEMENTE_PADRAO, help="semente do sorteio reprodutível da amostra"
    )
    return parser


def executar(args: argparse.Namespace) -> int:
    try:
        campos = tuple(dict.fromkeys(c.strip() for c in args.campos.split(",") if c.strip()))
        if args.nome_a.strip().lower() == args.nome_b.strip().lower():
            raise ErroComparacao("--nome-a e --nome-b precisam ser diferentes.")
        invalidos = [c for c in campos if c not in CAMPOS or c == "patrimonio"]
        if invalidos:
            raise ErroComparacao(f"Campo inválido em --campos: {', '.join(invalidos)}.")
        for caminho in (args.planilha_a, args.planilha_b):
            if not caminho.is_file():
                raise ErroComparacao(f"Arquivo não encontrado: {caminho}")
        print(f"Lendo {args.planilha_a.name}...", flush=True)
        a = ler_planilha(
            args.planilha_a, args.nome_a, aba=args.aba_a, colunas=_colunas_opcao(args.colunas_a)
        )
        print(f"Lendo {args.planilha_b.name}...", flush=True)
        b = ler_planilha(
            args.planilha_b, args.nome_b, aba=args.aba_b, colunas=_colunas_opcao(args.colunas_b)
        )
        equivalencias = EQUIVALENCIAS_PADRAO
        if args.equivalencias:
            try:
                equivalencias = json.loads(args.equivalencias.read_text(encoding="utf-8"))
            except (OSError, ValueError) as erro:
                raise ErroComparacao(f"Arquivo de equivalências inválido: {erro}") from erro
        if args.amostra < 0:
            raise ErroComparacao("--amostra deve ser zero ou positivo.")
        # Como no site: campo sem coluna numa planilha conta como falta de informação.
        comparados = campos
        resultado = conciliar(
            lado_da_planilha(a),
            lado_da_planilha(b),
            campos=comparados,
            equivalencias=equivalencias,
            semente=args.semente,
            amostra_por_estrato=args.amostra,
        )
        abas = montar_relatorio(
            resultado,
            {
                a.nome: origem_da_planilha(a, args.planilha_a),
                b.nome: origem_da_planilha(b, args.planilha_b),
            },
            resultado.impressao,
            datetime.now().strftime("%d/%m/%Y %H:%M"),
        )
        gravar_excel(abas, args.saida)
    except ErroComparacao as erro:
        print(f"Erro: {erro}", file=sys.stderr)
        return 2
    faltando = [ROTULOS[c] for c in campos if c not in a.colunas or c not in b.colunas]
    k = resultado.contagem
    print(
        f"{a.nome}: {len(a.itens)} bens (aba '{a.aba}', cabeçalho na linha {a.linha_cabecalho}). "
        f"{b.nome}: {len(b.itens)} bens (aba '{b.aba}', cabeçalho na linha {b.linha_cabecalho})."
    )
    print(
        f"Nas duas: {resultado.totais['em_ambas']}. Divergentes: {k['divergente']}. "
        f"Sugestões: {k['sugestao']}. Ambíguos: {k['ambiguo']}. Incompletos: {k['incompleto']}. "
        f"Iguais: {k['igual'] + k['equivalente']}. Só em {a.nome}: {k['so_a']}. "
        f"Só em {b.nome}: {k['so_b']}."
    )
    falhas = [d for d, _, _, ok in resultado.verificacoes if not ok]
    if falhas:
        print(f"Aviso: falha na reconciliação dos totais: {'; '.join(falhas)}.")
    print(f"Impressão do resultado: {resultado.impressao}")
    if faltando:
        print(
            f"Aviso: coluna ausente numa das planilhas, contada como falta de informação: "
            f"{', '.join(faltando)}."
        )
    print(f"Arquivo gerado: {args.saida}")
    return 3 if falhas else 0


def main(argv: list[str] | None = None) -> int:
    parser = configurar_parser(
        argparse.ArgumentParser(
            prog="comparar",
            description="Concilia duas planilhas de patrimônio e gera o relatório de conciliação.",
        )
    )
    return executar(parser.parse_args(argv))


if __name__ == "__main__":
    sys.exit(main())
