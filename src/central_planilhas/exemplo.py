"""Gera planilhas fictícias, com padrões diferentes entre si, para testar a aplicação.

Os dados são inventados. A planilha "CPAT" muda a cada --dia, para simular a
atualização diária; as planilhas do setor permanecem iguais.
"""

from __future__ import annotations

import csv
import random
from datetime import date, timedelta
from pathlib import Path

from openpyxl import Workbook

DESCRICOES = [
    "Mesa de escritório", "Cadeira giratória", "Cadeira fixa", "Armário de aço",
    "Estante de madeira", "Microcomputador", "Monitor 24 polegadas", "Impressora multifuncional",
    "Arquivo de aço com 4 gavetas", "Poltrona", "Sofá de 3 lugares", "Mesa de reunião",
    "Gaveteiro volante", "Ar-condicionado split", "Frigobar", "Telefone IP", "Luminária de mesa",
    "Quadro - pintura a óleo", "Escultura em bronze", "Tapete persa", "Vaso decorativo",
    "Gravura emoldurada", "Relógio de parede", "Aparador de madeira",
]
ACERVO = {"Quadro - pintura a óleo", "Escultura em bronze", "Tapete persa", "Vaso decorativo",
          "Gravura emoldurada", "Aparador de madeira", "Poltrona"}
PREDIOS = ["Palácio", "Anexo I", "Anexo II"]
UNIDADES = ["CGPH", "CPAT", "UNID-A", "UNID-B", "UNID-C", "UNID-D", "UNID-E", "UNID-F"]
SITUACOES = ["Em uso"] * 8 + ["Ocioso", "Em manutenção", "Baixado"]
CONTAS = ["123110301", "123110302", "123110303", "123110305", "123110306"]


def _local(rng: random.Random) -> str:
    andar = rng.randint(1, 9)
    return f"{rng.choice(PREDIOS)} - {andar}º andar - Sala {andar}{rng.randint(1, 30):02d}"


def _bem(numero: int, rng: random.Random) -> dict:
    return {
        "numero": numero,
        "descricao": rng.choice(DESCRICOES),
        "conta": rng.choice(CONTAS),
        "local": _local(rng),
        "unidade": rng.choice(UNIDADES),
        "valor": round(rng.uniform(80, 25000), 2),
        "aquisicao": date(2000, 1, 1) + timedelta(days=rng.randint(0, 9000)),
        "situacao": rng.choice(SITUACOES),
    }


def bens_cpat(linhas: int, dia: int) -> list[dict]:
    rng = random.Random(42)
    numeros = rng.sample(range(100_000, 999_999), linhas)
    bens = {n: _bem(n, rng) for n in sorted(numeros)}
    for d in range(1, dia + 1):
        mudanca = random.Random(1000 + d)
        chaves = sorted(bens)
        for n in mudanca.sample(chaves, min(40, len(chaves))):
            bens[n]["local"] = _local(mudanca)
        for n in mudanca.sample(chaves, min(10, len(chaves))):
            bens[n]["situacao"] = mudanca.choice(SITUACOES)
        for n in mudanca.sample(chaves, min(5, len(chaves))):
            del bens[n]
        for _ in range(10):
            novo = mudanca.randint(1_000_000, 1_099_999)
            bens[novo] = _bem(novo, mudanca)
    return [bens[n] for n in sorted(bens)]


def _cpat(caminho: Path, bens: list[dict]) -> None:
    livro = Workbook(write_only=True)
    aba = livro.create_sheet("Inventário")
    aba.append(["INVENTÁRIO PATRIMONIAL - SERE (dados fictícios para teste)"])
    aba.append([])
    aba.append(["Número", "Descrição", "Conta SIAFI", "Localização", "Unidade Responsavel",
                "Valor (R$)", "Data de Aquisição", "Situação"])
    for b in bens:
        aba.append([b["numero"], b["descricao"], b["conta"], b["local"], b["unidade"],
                    b["valor"], b["aquisicao"], b["situacao"]])
    livro.save(caminho)


def gerar(pasta: Path, linhas: int = 57_000, dia: int = 0) -> Path:
    pasta.mkdir(parents=True, exist_ok=True)
    bens = bens_cpat(linhas, dia)
    _cpat(pasta / "cpat_inventario.xlsx", bens)

    configuracao = pasta / "config.toml"
    if dia > 0 and configuracao.exists():
        return configuracao  # apenas a planilha da CPAT muda nos dias seguintes

    rng = random.Random(7)
    base = bens_cpat(linhas, 0)

    # Acervo da CGPH: números com zeros à esquerda (texto), colunas com outros nomes.
    acervo = [b for b in base if b["descricao"] in ACERVO]
    acervo = rng.sample(acervo, min(2500, len(acervo)))
    livro = Workbook()
    aba = livro.active
    aba.title = "Acervo"
    aba.append(["Nº Patrim.", "Item", "Localização atual", "UORG", "Obs."])
    for b in sorted(acervo, key=lambda x: x["numero"]):
        local = _local(rng) if rng.random() < 0.04 else b["local"].upper()
        aba.append([f"{b['numero']:07d}", b["descricao"], local, b["unidade"], ""])
    for n in range(40):
        aba.append([f"{9_000_000 + n:07d}", "Gravura emoldurada", _local(rng), "CGPH",
                    "Sem registro na CPAT"])
    livro.save(pasta / "acervo_cgph.xlsx")

    # Mobiliário do setor: CSV em cp1252 com ";", números às vezes como "123456.0".
    mobiliario = rng.sample(base, min(1500, len(base)))
    with (pasta / "mobiliario_setor.csv").open("w", encoding="cp1252", newline="") as saida:
        escritor = csv.writer(saida, delimiter=";")
        escritor.writerow(["PATRIMONIO", "DESCRICAO", "LOCAL", "ESTADO"])
        for b in mobiliario:
            numero = f"{b['numero']}.0" if rng.random() < 0.3 else str(b["numero"])
            estado = rng.choice(["Bom", "Regular", "Ruim"])
            escritor.writerow([numero, b["descricao"].upper(), b["local"], estado])

    # Controle de empréstimos: cabeçalho na linha 4, dados na segunda aba.
    livro = Workbook()
    instrucoes = livro.active
    instrucoes.title = "Instruções"
    instrucoes.append(["Preencha a aba Controle a cada saída de bem."])
    controle = livro.create_sheet("Controle")
    controle.append(["CONTROLE DE EMPRÉSTIMOS DE BENS"])
    controle.append(["Atualizado pela equipe do setor"])
    controle.append([])
    controle.append(["Tombo", "Descrição do bem", "Destino", "Data de saída",
                     "Previsão de retorno"])
    for b in rng.sample(acervo, min(200, len(acervo))):
        saida_em = date(2026, 1, 1) + timedelta(days=rng.randint(0, 300))
        controle.append([b["numero"], b["descricao"], f"Exposição {rng.randint(1, 12)}",
                         saida_em, saida_em + timedelta(days=rng.randint(30, 120))])
    livro.save(pasta / "emprestimos_setor.xlsx")

    configuracao.write_text(CONFIG_EXEMPLO, encoding="utf-8")
    return configuracao


CONFIG_EXEMPLO = """\
# Configuração gerada para as planilhas fictícias de exemplo.

[geral]
pasta_dados = "dados"
intervalo_minutos = 60

[[fonte]]
id = "cpat"
nome = "CPAT - Inventário"
caminho = "cpat_inventario.xlsx"
[fonte.colunas]
"Número" = "patrimonio"
"Descrição" = "descricao"
"Localização" = "localizacao"
"Unidade Responsavel" = "unidade"
"Situação" = "situacao"

[[fonte]]
id = "acervo"
nome = "CGPH - Acervo"
caminho = "acervo_cgph.xlsx"
[fonte.colunas]
"Nº Patrim." = "patrimonio"
"Item" = "descricao"
"Localização atual" = "localizacao"
"UORG" = "unidade"

[[fonte]]
id = "mobiliario"
nome = "Setor - Mobiliário"
caminho = "mobiliario_setor.csv"
[fonte.colunas]
"PATRIMONIO" = "patrimonio"
"DESCRICAO" = "descricao"
"LOCAL" = "localizacao"
"ESTADO" = "situacao"

[[fonte]]
id = "emprestimos"
nome = "Setor - Empréstimos"
caminho = "emprestimos_setor.xlsx"
aba = "Controle"
[fonte.colunas]
"Tombo" = "patrimonio"
"Descrição do bem" = "descricao"
"Destino" = "localizacao"
"""
