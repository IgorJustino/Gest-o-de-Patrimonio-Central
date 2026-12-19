"""Compara duas planilhas de patrimônio e gera um Excel de divergências.

Arquivo único, que depende só do ``openpyxl``: pode ser usado como o comando
``central-planilhas comparar`` ou executado sozinho, inclusive no ambiente de código do
Claude web (envie este arquivo e as duas planilhas e peça para executá-lo)::

    python comparar.py CGPH.xlsx CPAT.xlsx -o divergencias.xlsx

As regras são as mesmas da Central de Planilhas: normalização do contrato
``contrato/normalizacao.json``, número de patrimônio sem zeros à esquerda e sem ".0",
linhas "VAGO" ignoradas e números repetidos contados pela primeira ocorrência.
"""

from __future__ import annotations

import argparse
import csv
import io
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
LINHAS_PROCURA_CABECALHO = 30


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


def _texto_celula(valor: object) -> str:
    if valor is None:
        return ""
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)
    elif isinstance(valor, datetime):
        valor = valor.date().isoformat() if valor.time() == datetime.min.time() else valor
    elif isinstance(valor, date):
        valor = valor.isoformat()
    return limpar(valor)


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


def _ler_linhas(caminho: Path, aba: str | None) -> list[tuple[str, list[list[str]]]]:
    """Lê as abas como listas de textos (CSV vira uma aba só)."""
    if caminho.suffix.lower() == ".csv":
        bruto = caminho.read_bytes()
        try:
            texto = bruto.decode("utf-8-sig")
        except UnicodeDecodeError:
            texto = bruto.decode("cp1252")
        # O delimitador é o mais frequente na primeira linha (o cabeçalho), não no arquivo todo:
        # descrições com muitas vírgulas não enganam a escolha.
        primeira = next((linha for linha in texto.splitlines() if linha.strip()), "")
        delimitador = max(";,\t", key=primeira.count)
        leitor = csv.reader(io.StringIO(texto, newline=""), delimiter=delimitador)
        linhas = [[limpar(c) for c in linha] for linha in leitor]
        return [(caminho.stem, linhas)]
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
                    [_texto_celula(c) for c in linha]
                    for linha in livro[nome].iter_rows(values_only=True)
                ],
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
    melhor: tuple[int, str, int, list[list[str]], dict[str, int]] | None = None
    for nome_aba, linhas in _ler_linhas(caminho, aba):
        for indice, linha in enumerate(linhas[:LINHAS_PROCURA_CABECALHO]):
            mapa = _mapear(_cabecalho(linha), escolhidas)
            if "patrimonio" in mapa and (melhor is None or len(mapa) > melhor[0]):
                melhor = (len(mapa), nome_aba, indice, linhas, mapa)
    if melhor is None:
        nomes = " | ".join(
            [escolhidas["patrimonio"]] if "patrimonio" in escolhidas else SINONIMOS["patrimonio"]
        )
        raise ErroComparacao(
            f"{caminho.name}: não achei a coluna do número de patrimônio ({nomes}) nas "
            f"{LINHAS_PROCURA_CABECALHO} primeiras linhas. Use --colunas-a/--colunas-b."
        )
    _, nome_aba, indice, linhas, mapa = melhor
    cabecalho = _cabecalho(linhas[indice])
    planilha = Planilha(
        nome=nome,
        arquivo=caminho.name,
        aba=nome_aba,
        linha_cabecalho=indice + 1,
        colunas={campo: cabecalho[i] for campo, i in mapa.items()},
    )
    primeira: dict[str, int] = {}
    for numero_linha, linha in enumerate(linhas[indice + 1 :], start=indice + 2):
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
        elif chave in planilha.itens:
            planilha.repetidos.append((patrimonio, numero_linha, primeira[chave]))
        else:
            primeira[chave] = numero_linha
            planilha.itens[chave] = Item(patrimonio, numero_linha, campos)
    return planilha


# --- Comparação ----------------------------------------------------------------------------


@dataclass
class Divergencia:
    a: Item
    b: Item
    campos: list[str]


@dataclass
class Resultado:
    a: Planilha
    b: Planilha
    comparados: tuple[str, ...]
    incluir_vazios: bool
    so_a: list[Item]
    so_b: list[Item]
    divergencias: list[Divergencia]
    iguais: int
    por_campo: dict[str, int]


def _ordem(chave: str) -> tuple[int, int, str]:
    return (0, len(chave), chave) if chave.isdigit() else (1, 0, chave)


def comparar(
    a: Planilha,
    b: Planilha,
    *,
    comparados: tuple[str, ...] = COMPARADOS_PADRAO,
    incluir_vazios: bool = False,
) -> Resultado:
    """Cruza pelo número de patrimônio e compara os campos sem diferenciar acentos e maiúsculas.

    Um valor vazio num dos lados só conta como divergência com ``incluir_vazios``.
    """
    comparados = tuple(c for c in comparados if c in a.colunas and c in b.colunas)
    so_a = [a.itens[k] for k in sorted(a.itens.keys() - b.itens.keys(), key=_ordem)]
    so_b = [b.itens[k] for k in sorted(b.itens.keys() - a.itens.keys(), key=_ordem)]
    divergencias: list[Divergencia] = []
    por_campo = dict.fromkeys(comparados, 0)
    for chave in sorted(a.itens.keys() & b.itens.keys(), key=_ordem):
        item_a, item_b = a.itens[chave], b.itens[chave]
        diferentes = []
        for campo in comparados:
            va, vb = (
                sem_acento(item_a.campos.get(campo, "")),
                sem_acento(item_b.campos.get(campo, "")),
            )
            if va != vb and (incluir_vazios or (va and vb)):
                diferentes.append(campo)
                por_campo[campo] += 1
        if diferentes:
            divergencias.append(Divergencia(item_a, item_b, diferentes))
    comuns = len(a.itens.keys() & b.itens.keys())
    return Resultado(
        a,
        b,
        comparados,
        incluir_vazios,
        so_a,
        so_b,
        divergencias,
        comuns - len(divergencias),
        por_campo,
    )


# --- Excel ---------------------------------------------------------------------------------

CONTROLE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _celula(planilha, valor: object, *, fonte=None, preenchimento=None):
    from openpyxl.cell import WriteOnlyCell

    if isinstance(valor, str):
        valor = CONTROLE.sub("", valor)[:32767]
    celula = WriteOnlyCell(planilha, value=valor)
    if isinstance(valor, str):
        celula.data_type = "s"  # texto sempre: zeros à esquerda e "=..." nunca viram fórmula
    if fonte is not None:
        celula.font = fonte
    if preenchimento is not None:
        celula.fill = preenchimento
    return celula


def gerar_excel(resultado: Resultado, saida: Path) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter

    negrito = Font(bold=True)
    titulo = Font(bold=True, color="FFFFFF")
    fundo_titulo = PatternFill("solid", fgColor="1F4E8C")
    destaque = PatternFill("solid", fgColor="FCE4B6")
    a, b = resultado.a, resultado.b
    livro = Workbook(write_only=True)

    def aba(nome: str, cabecalho: list[str], larguras: list[int]):
        # O Excel não aceita []:*?/\ no nome da aba e corta em 31 caracteres.
        planilha = livro.create_sheet(re.sub(r"[\[\]:*?/\\]", "-", nome)[:31])
        for i, largura in enumerate(larguras, start=1):
            planilha.column_dimensions[get_column_letter(i)].width = largura
        planilha.freeze_panes = "A2"
        planilha.append(
            [_celula(planilha, t, fonte=titulo, preenchimento=fundo_titulo) for t in cabecalho]
        )
        return planilha

    # Resumo
    resumo = aba("Resumo", ["Item", a.nome, b.nome], [42, 45, 45])

    def linha(texto: str, va: object = "", vb: object = "", forte: bool = False) -> None:
        fonte = negrito if forte else None
        resumo.append(
            [_celula(resumo, texto, fonte=fonte), _celula(resumo, va), _celula(resumo, vb)]
        )

    linha("Arquivo", a.arquivo, b.arquivo)
    linha("Aba lida", a.aba, b.aba)
    linha("Linha do cabeçalho", a.linha_cabecalho, b.linha_cabecalho)
    for campo in CAMPOS:
        linha(
            f"Coluna usada para {ROTULOS[campo]}",
            a.colunas.get(campo, "(não encontrada)"),
            b.colunas.get(campo, "(não encontrada)"),
        )
    linha("")
    linha("Linhas com dados", a.total_linhas, b.total_linhas)
    linha("Bens com número (sem repetição)", len(a.itens), len(b.itens), forte=True)
    linha("Linhas sem número de patrimônio", len(a.sem_numero), len(b.sem_numero))
    linha("Linhas VAGO", len(a.vagos), len(b.vagos))
    linha("Números repetidos (só a 1ª linha conta)", len(a.repetidos), len(b.repetidos))
    linha("")
    comuns = len(a.itens.keys() & b.itens.keys())
    linha("Bens nas duas planilhas", comuns, comuns, forte=True)
    linha(f"Só na {a.nome} / só na {b.nome}", len(resultado.so_a), len(resultado.so_b), forte=True)
    linha("Bens com divergência", len(resultado.divergencias), "", forte=True)
    for campo in resultado.comparados:
        linha(f"  divergem em {ROTULOS[campo]}", resultado.por_campo[campo])
    linha("Bens iguais nos campos comparados", resultado.iguais)
    linha("")
    linha("Campos comparados", ", ".join(ROTULOS[c] for c in resultado.comparados))
    linha("Valor vazio conta como divergência", "sim" if resultado.incluir_vazios else "não")
    linha(
        "Regra",
        "Cruzamento pelo número de patrimônio (zeros à esquerda e '.0' ignorados); "
        "comparação sem diferenciar acentos, maiúsculas e pontuação.",
    )
    linha("Gerado em", datetime.now().strftime("%d/%m/%Y %H:%M"))

    # Divergências
    cab = ["Patrimônio", "Diverge em", f"Descrição ({a.nome})"]
    larg = [16, 26, 50]
    for campo in resultado.comparados:
        cab += [f"{ROTULOS[campo]} ({a.nome})", f"{ROTULOS[campo]} ({b.nome})"]
        larg += [32, 32]
    cab += [f"Linha {a.nome}", f"Linha {b.nome}"]
    larg += [10, 10]
    div = aba("Divergências", cab, larg)
    for d in resultado.divergencias:
        celulas = [
            _celula(div, d.a.patrimonio, fonte=negrito),
            _celula(div, ", ".join(ROTULOS[c] for c in d.campos)),
            _celula(div, d.a.campos.get("descricao", "")),
        ]
        for campo in resultado.comparados:
            cor = destaque if campo in d.campos else None
            celulas += [
                _celula(div, d.a.campos.get(campo, ""), preenchimento=cor),
                _celula(div, d.b.campos.get(campo, ""), preenchimento=cor),
            ]
        celulas += [_celula(div, d.a.linha), _celula(div, d.b.linha)]
        div.append(celulas)

    # Só em uma das planilhas
    for planilha, itens in ((a, resultado.so_a), (b, resultado.so_b)):
        so = aba(
            f"Só na {planilha.nome}",
            ["Patrimônio", "Descrição", "Localização", "Unidade", "Situação", "Linha"],
            [16, 60, 32, 32, 22, 10],
        )
        for item in itens:
            so.append(
                [_celula(so, item.patrimonio, fonte=negrito)]
                + [_celula(so, item.campos.get(c, "")) for c in CAMPOS[1:]]
                + [_celula(so, item.linha)]
            )

    # Avisos de leitura
    avisos = aba(
        "Avisos", ["Planilha", "Aviso", "Patrimônio", "Linha", "Detalhe"], [16, 34, 18, 10, 40]
    )
    for planilha in (a, b):
        for numero, linha_rep, linha_primeira in planilha.repetidos:
            avisos.append(
                [
                    _celula(avisos, v)
                    for v in (
                        planilha.nome,
                        "Número repetido",
                        numero,
                        linha_rep,
                        f"primeira ocorrência na linha {linha_primeira}",
                    )
                ]
            )
        for linha_sem in planilha.sem_numero:
            avisos.append(
                [
                    _celula(avisos, v)
                    for v in (planilha.nome, "Sem número de patrimônio", "", linha_sem, "")
                ]
            )
        for linha_vago in planilha.vagos:
            avisos.append([_celula(avisos, v) for v in (planilha.nome, "VAGO", "", linha_vago, "")])

    saida.parent.mkdir(parents=True, exist_ok=True)
    livro.save(saida)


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
        default=Path("divergencias.xlsx"),
        help="Excel a gerar (padrão: divergencias.xlsx)",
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
        "--incluir-vazios",
        action="store_true",
        help="contar como divergência quando um dos lados está vazio",
    )
    return parser


def executar(args: argparse.Namespace) -> int:
    try:
        campos = tuple(c.strip() for c in args.campos.split(",") if c.strip())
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
        resultado = comparar(a, b, comparados=campos, incluir_vazios=args.incluir_vazios)
        gerar_excel(resultado, args.saida)
    except ErroComparacao as erro:
        print(f"Erro: {erro}", file=sys.stderr)
        return 2
    faltando = [ROTULOS[c] for c in campos if c not in resultado.comparados]
    print(
        f"{a.nome}: {len(a.itens)} bens (aba '{a.aba}', cabeçalho na linha {a.linha_cabecalho}). "
        f"{b.nome}: {len(b.itens)} bens (aba '{b.aba}', cabeçalho na linha {b.linha_cabecalho})."
    )
    print(
        f"Nas duas: {len(a.itens.keys() & b.itens.keys())}. Só na {a.nome}: {len(resultado.so_a)}. "
        f"Só na {b.nome}: {len(resultado.so_b)}. Com divergência: {len(resultado.divergencias)}."
    )
    if faltando:
        print(f"Aviso: não comparado por falta de coluna: {', '.join(faltando)}.")
    print(f"Arquivo gerado: {args.saida}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = configurar_parser(
        argparse.ArgumentParser(
            prog="comparar",
            description="Compara duas planilhas de patrimônio e gera um Excel de divergências.",
        )
    )
    return executar(parser.parse_args(argv))


if __name__ == "__main__":
    sys.exit(main())
