"""Ferramenta de comparação de duas planilhas (src/central_planilhas/comparar.py)."""

import json
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

from central_planilhas import comparar as cmp
from central_planilhas.cli import main as cli_main

CONTRATO = Path(__file__).resolve().parents[1] / "contrato" / "normalizacao.json"
CASOS = json.loads(CONTRATO.read_text(encoding="utf-8"))


@pytest.mark.parametrize("caso", CASOS, ids=[repr(caso["entrada"]) for caso in CASOS])
def test_segue_o_contrato_de_normalizacao(caso):
    assert cmp.limpar(caso["entrada"]) == caso["limpar"]
    assert cmp.sem_acento(caso["entrada"]) == caso["sem_acento"]
    assert cmp.chave_busca(caso["entrada"]) == caso["chave_busca"]


@pytest.mark.parametrize(
    ("entrada", "limpar", "sem_acento", "chave"),
    [
        # Casos em que a versão Python antiga divergia do núcleo TypeScript.
        ("Linha 1_x000D_\nLinha 2", "Linha 1 Linha 2", "linha 1 linha 2", "linha 1 linha 2"),
        ("A\rB", "AB", "ab", "ab"),
        ("ΟΣ", "ΟΣ", "", "ος"),
    ],
)
def test_segue_o_nucleo_typescript_onde_o_python_antigo_divergia(
    entrada, limpar, sem_acento, chave
):
    assert cmp.limpar(entrada) == limpar
    assert cmp.sem_acento(entrada) == sem_acento
    assert cmp.chave_busca(entrada) == chave


def _planilha(caminho: Path, linhas: list[list], *, aba: str = "Planilha", antes: int = 0) -> Path:
    livro = Workbook()
    ws = livro.active
    ws.title = aba
    for _ in range(antes):
        ws.append([" "])
    for linha in linhas:
        ws.append(linha)
    livro.save(caminho)
    return caminho


@pytest.fixture
def planilhas(tmp_path):
    cgph = _planilha(
        tmp_path / "cgph.xlsx",
        [
            [
                "Nº Patrim. Atual",
                "Título",
                "Localização",
                "UORG Responsável",
                "Conservação do Objeto",
            ],
            ["00123", "Mesa", "Sala 1", "CGPH", "Bom"],
            ["456", "Cadeira", "Sala 2", "CGPH", "Bom"],
            ["789", "Armário", "", "CGPH", "Regular"],
            ["999", "Quadro", "Sala 9", "CGPH", "Bom"],
            ["VAGO", "", "", "", ""],
            ["", "Sem número", "", "", ""],
            ["456", "Cadeira repetida", "Sala X", "CGPH", "Bom"],
        ],
    )
    cpat = _planilha(
        tmp_path / "cpat.xlsx",
        [
            ["Número", "Descrição", "Localização", "Unidade responsável", "Estado"],
            [123.0, "Mesa", "SALA 1", "cgph", "bom"],
            [456, "Cadeira", "Sala 3", "CGPH", "Ruim"],
            [789, "Armário", "Sala 7", "CGPH", "Regular"],
            [555, "Estante", "Depósito", "CPAT", "Bom"],
        ],
        aba="Inventário ATIVO",
        antes=1,
    )
    return cgph, cpat


def test_cruza_pelo_numero_e_compara_sem_acento_nem_maiusculas(planilhas):
    a = cmp.ler_planilha(planilhas[0], "CGPH")
    b = cmp.ler_planilha(planilhas[1], "CPAT")
    assert (a.linha_cabecalho, b.linha_cabecalho, b.aba) == (1, 2, "Inventário ATIVO")
    assert a.colunas["descricao"] == "Título" and b.colunas["unidade"] == "Unidade responsável"
    assert (len(a.vagos), len(a.sem_numero), a.repetidos) == (1, 1, [("456", 8, 3)])

    r = cmp.comparar(a, b)
    assert [i.patrimonio for i in r.so_a] == ["999"]
    assert [i.patrimonio for i in r.so_b] == ["555"]
    # 123: "Sala 1" x "SALA 1" e "cgph" x "CGPH" são iguais; 789 tem localização vazia na CGPH.
    assert [(d.a.patrimonio, d.campos) for d in r.divergencias] == [
        ("456", ["localizacao", "situacao"])
    ]
    assert r.iguais == 2 and r.por_campo == {"localizacao": 1, "unidade": 0, "situacao": 1}

    com_vazios = cmp.comparar(a, b, incluir_vazios=True)
    assert [d.a.patrimonio for d in com_vazios.divergencias] == ["456", "789"]


def test_comando_gera_excel_com_as_abas_e_valores_como_texto(planilhas, tmp_path, capsys):
    saida = tmp_path / "saida" / "divergencias.xlsx"
    assert cli_main(["comparar", str(planilhas[0]), str(planilhas[1]), "-o", str(saida)]) == 0
    assert "Com divergência: 1" in capsys.readouterr().out

    livro = load_workbook(saida)
    assert livro.sheetnames == ["Resumo", "Divergências", "Só na CGPH", "Só na CPAT", "Avisos"]
    div = list(livro["Divergências"].iter_rows(values_only=True))
    assert div[1][:2] == ("456", "Localização, Situação")
    assert livro["Divergências"]["D2"].fill.fgColor.rgb.endswith("FCE4B6")
    assert list(livro["Só na CGPH"].iter_rows(values_only=True))[1][0] == "999"
    avisos = [linha[1] for linha in livro["Avisos"].iter_rows(min_row=2, values_only=True)]
    assert sorted(avisos) == ["Número repetido", "Sem número de patrimônio", "VAGO"]


def test_texto_que_parece_formula_continua_texto(tmp_path):
    a = _planilha(tmp_path / "a.xlsx", [["Patrimônio", "Localização"], ["1", "texto"]])
    livro = load_workbook(a)
    livro.active["B2"].value = '=HYPERLINK("x")'
    livro.active["B2"].data_type = "s"  # texto que começa com "=", como vem de algumas exportações
    livro.save(a)
    b = _planilha(tmp_path / "b.xlsx", [["Patrimônio", "Localização"], ["1", "Sala"]])
    saida = tmp_path / "s.xlsx"
    assert cmp.main([str(a), str(b), "-o", str(saida)]) == 0
    celula = load_workbook(saida)["Divergências"]["D2"]
    assert celula.data_type == "s" and celula.value == '=HYPERLINK("x")'


def test_colunas_escolhidas_e_erros_claros(planilhas, tmp_path, capsys):
    b = cmp.ler_planilha(planilhas[1], "CPAT", colunas={"localizacao": "Estado"})
    assert b.colunas["localizacao"] == "Estado"

    sem_chave = _planilha(tmp_path / "x.xlsx", [["Código", "Nome"], ["1", "a"]])
    assert cmp.main([str(sem_chave), str(planilhas[1])]) == 2
    assert "não achei a coluna do número de patrimônio" in capsys.readouterr().err
    assert cmp.main([str(planilhas[0]), str(planilhas[1]), "--campos", "cor"]) == 2


def test_le_csv_com_ponto_e_virgula_e_latin1(tmp_path, planilhas):
    csv = tmp_path / "cgph.csv"
    csv.write_bytes("Patrimônio;Localização\n0456;Sala 3\n".encode("cp1252"))
    a = cmp.ler_planilha(csv, "CGPH")
    r = cmp.comparar(a, cmp.ler_planilha(planilhas[1], "CPAT"))
    assert list(a.itens) == ["456"] and r.divergencias == []


def test_titulos_da_exportacao_do_tainacan(tmp_path):
    assert cmp.titulo_coluna("Nº Patrim. Atual|numeric|display_yes") == "Nº Patrim. Atual"
    assert cmp.titulo_coluna("A|B") == "A|B"
    assert cmp.remover_secoes(
        [
            "Nº Patrim. Atual",
            "TítuloIdentificação do Objeto:",
            "AutoriaIdentificação do Objeto:",
            "Localização 2018 AIG-UNBLocalização e Responsável:",
            "LocalizaçãoLocalização e Responsável:",
            "Conservação do ObjetoConservação, Restauro e Segurança:",
            "Notas para ConservaçãoConservação, Restauro e Segurança:",
            "Obs:",
        ]
    ) == [
        "Nº Patrim. Atual",
        "Título",
        "Autoria",
        "Localização 2018 AIG-UNB",
        "Localização",
        "Conservação do Objeto",
        "Notas para Conservação",
        "Obs:",
    ]
    assert cmp.remover_secoes(["Número", "Data início:", "Data fim:"]) == [
        "Número",
        "Data início:",
        "Data fim:",
    ]

    arquivo = _planilha(
        tmp_path / "tainacan.xlsx",
        [
            [
                "special_item_id",
                "Nº Patrim. Atual|numeric|display_yes",
                "LocalizaçãoLocalização e Responsável:",
                "UORG ResponsávelLocalização e Responsável:",
            ],
            ["10", "77", "Sala 4", "CGPH"],
        ],
    )
    planilha = cmp.ler_planilha(arquivo, "CGPH")
    assert planilha.colunas == {
        "patrimonio": "Nº Patrim. Atual",
        "localizacao": "Localização",
        "unidade": "UORG Responsável",
    }
    assert planilha.itens["77"].campos["localizacao"] == "Sala 4"


def test_csv_detecta_delimitador_pelo_cabecalho_e_preserva_quebras(tmp_path):
    ponto_virgula = tmp_path / "a.csv"
    ponto_virgula.write_text(
        'Patrimônio;Descrição\n1;"Mesa, grande, de madeira, com gavetas, e tampo"\n'
        '2;"linha1\nlinha2"\n',
        encoding="utf-8",
    )
    a = cmp.ler_planilha(ponto_virgula, "A")
    assert a.itens["1"].campos["descricao"] == "Mesa, grande, de madeira, com gavetas, e tampo"
    assert a.itens["2"].campos["descricao"] == "linha1 linha2"

    tabulado = tmp_path / "b.csv"
    tabulado.write_text("Patrimônio\tLocalização\n3\tSala\n", encoding="utf-8")
    assert cmp.ler_planilha(tabulado, "B").itens["3"].campos["localizacao"] == "Sala"


def test_nome_com_caractere_proibido_vira_aba_valida(planilhas, tmp_path):
    saida = tmp_path / "s.xlsx"
    args = [str(planilhas[0]), str(planilhas[1]), "-o", str(saida), "--nome-a", "CG/PH[1]"]
    assert cmp.main(args) == 0
    assert "Só na CG-PH-1-" in load_workbook(saida).sheetnames
