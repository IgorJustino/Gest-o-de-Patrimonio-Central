"""Ferramenta de comparação de duas planilhas (src/central_planilhas/comparar.py)."""

import json
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

from central_planilhas import comparar as cmp
from central_planilhas.cli import main as cli_main

RAIZ = Path(__file__).resolve().parents[1]
CONTRATO = RAIZ / "contrato" / "normalizacao.json"
CASOS = json.loads(CONTRATO.read_text(encoding="utf-8"))
CONCILIACAO = json.loads((RAIZ / "contrato" / "conciliacao.json").read_text(encoding="utf-8"))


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


def _status(r):
    return {ln.patrimonio: ln.status for ln in r.linhas}


def test_cruza_pelo_numero_e_classifica_em_camadas(planilhas):
    a = cmp.ler_planilha(planilhas[0], "CGPH")
    b = cmp.ler_planilha(planilhas[1], "CPAT")
    assert (a.linha_cabecalho, b.linha_cabecalho, b.aba) == (1, 2, "Inventário ATIVO")
    assert a.colunas["descricao"] == "Título" and b.colunas["unidade"] == "Unidade responsável"
    assert (len(a.vagos), len(a.sem_numero), a.repetidos) == (1, 1, [("456", 8, 3)])
    assert [o.linha for o in a.ocorrencias] == [2, 3, 4, 5, 8]

    r = cmp.conciliar(cmp.lado_da_planilha(a), cmp.lado_da_planilha(b))
    # 123: "Sala 1" x "SALA 1" e "cgph" x "CGPH" só diferem na forma; 456 está repetido na
    # CGPH com dados conflitantes (não conclusivo); 789 tem localização vazia na CGPH.
    assert _status(r) == {
        "00123": "igual",
        "456": "ambiguo",
        "789": "incompleto",
        "999": "so_a",
        "555": "so_b",
    }
    assert [(x.lado, x.patrimonio, x.tipo) for x in r.repeticoes] == [("a", "456", "conflitante")]
    assert all(ok for *_, ok in r.verificacoes)
    metricas = {m.id: (m.numerador, m.denominador) for m in r.metricas}
    assert metricas["cobertura_a"] == (5, 7) and metricas["unicidade_a"] == (4, 5)


def test_comando_gera_o_relatorio_de_conciliacao(planilhas, tmp_path, capsys):
    saida = tmp_path / "saida" / "conciliacao.xlsx"
    assert cli_main(["comparar", str(planilhas[0]), str(planilhas[1]), "-o", str(saida)]) == 0
    saida_texto = capsys.readouterr().out
    assert "Ambíguos: 1" in saida_texto and "Impressão do resultado: " in saida_texto

    livro = load_workbook(saida)
    assert livro.sheetnames == [
        "Painel",
        "Divergências",
        "Sugestões",
        "Incompletos",
        "Ambíguos",
        "Repetições",
        "Iguais",
        "Só em CGPH",
        "Só em CPAT",
        "Amostra",
        "Metodologia",
    ]
    painel = list(livro["Painel"].iter_rows(values_only=True))
    verificacoes = [ln for ln in painel if ln[1] in ("OK", "FALHA")]
    assert verificacoes and all(ln[1] == "OK" for ln in verificacoes)
    ambiguos = list(livro["Ambíguos"].iter_rows(min_row=2, values_only=True))
    assert [(ln[1], ln[2], ln[-1]) for ln in ambiguos] == [
        ("CGPH", 3, "Repetição conflitante"),
        ("CGPH", 8, "Repetição conflitante"),
        ("CPAT", 4, "Sem repetição"),
    ]
    assert livro["Incompletos"].auto_filter.ref.startswith("A1:")
    listas = livro["Incompletos"].data_validations.dataValidation
    assert listas and "Completar em CGPH" in listas[0].formula1
    formulas = [c for ln in livro["Painel"].iter_rows() for c in ln if c.data_type == "f"]
    assert any("COUNTIF('Divergências'!" in c.value for c in formulas)
    metodologia = dict(livro["Metodologia"].iter_rows(min_row=2, values_only=True))
    assert metodologia["Versão das regras"] == cmp.VERSAO_REGRAS
    assert len(metodologia["CGPH — SHA-256 do arquivo"]) == 64


def test_texto_que_parece_formula_continua_texto(tmp_path):
    a = _planilha(tmp_path / "a.xlsx", [["Patrimônio", "Localização"], ["1", "texto"]])
    livro = load_workbook(a)
    livro.active["B2"].value = '=HYPERLINK("x")'
    livro.active["B2"].data_type = "s"  # texto que começa com "=", como vem de algumas exportações
    livro.save(a)
    b = _planilha(tmp_path / "b.xlsx", [["Patrimônio", "Localização"], ["1", "Sala"]])
    saida = tmp_path / "s.xlsx"
    assert cmp.main([str(a), str(b), "-o", str(saida)]) == 0
    celula = load_workbook(saida)["Divergências"]["E2"]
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
    b = cmp.ler_planilha(planilhas[1], "CPAT")
    r = cmp.conciliar(cmp.lado_da_planilha(a), cmp.lado_da_planilha(b), campos=("localizacao",))
    assert list(a.itens) == ["456"] and _status(r)["0456"] == "igual"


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
    assert "Só em CG-PH-1-" in load_workbook(saida).sheetnames


def _lado(bruto: dict) -> cmp.Lado:
    itens = [cmp.Item(i["patrimonio"], i["linha"], dict(i["campos"])) for i in bruto["itens"]]
    return cmp.Lado(bruto["nome"], itens, bruto["semNumero"], bruto["vagos"])


def _conciliar_caso(caso: dict) -> cmp.Resultado:
    op = caso["opcoes"]
    return cmp.conciliar(
        _lado(caso["a"]),
        _lado(caso["b"]),
        campos=tuple(op["campos"]),
        equivalencias=op["equivalencias"],
        semente=op["semente"],
        amostra_por_estrato=op["amostraPorEstrato"],
    )


@pytest.mark.parametrize("caso", CONCILIACAO["casos"], ids=lambda c: c["nome"])
def test_segue_o_contrato_de_conciliacao(caso):
    """Mesmas classes, métricas, amostra e impressão SHA-256 do núcleo TypeScript."""
    assert cmp.VERSAO_REGRAS == CONCILIACAO["versaoRegras"]
    r = _conciliar_caso(caso)
    e = caso["esperado"]
    assert [
        [ln.busca, ln.status, [ln.celulas[c].classe for c in r.campos if c in ln.celulas]]
        for ln in r.linhas
    ] == e["linhas"]
    assert r.contagem == e["contagem"]
    assert [[x.lado, x.busca, x.tipo, [o.linha for o in x.ocorrencias]] for x in r.repeticoes] == e[
        "repeticoes"
    ]
    assert [ln.busca for ln in r.linhas if ln.atipico] == e["atipicos"]
    por_busca = {ln.busca: ln for ln in r.linhas}
    for busca, motivo in e["motivos"].items():
        assert [c.motivo for c in por_busca[busca].celulas.values() if c.motivo] == [motivo]
    for busca, regra in e["regras"].items():
        assert [c.regra for c in por_busca[busca].celulas.values() if c.regra] == [regra]
    assert {m.id: [m.numerador, m.denominador] for m in r.metricas} == e["metricas"]
    assert all(ok for *_, ok in r.verificacoes)
    assert [[estrato, ln.busca] for estrato, _, ln in r.amostra] == e["amostra"]
    assert r.impressao == e["impressao"]

    origem = {
        "arquivo": "x",
        "tamanho": 1,
        "sha256": "0",
        "aba": "a",
        "linha_cabecalho": 1,
        "colunas": "c",
    }
    abas = cmp.montar_relatorio(r, {r.nome_a: origem, r.nome_b: origem}, r.impressao, "hoje")
    assert [[aba.nome, len(aba.linhas)] for aba in abas] == e["abas"]


def test_equivalencias_embutidas_iguais_ao_arquivo_versionado():
    arquivo = json.loads((RAIZ / "contrato" / "equivalencias.json").read_text(encoding="utf-8"))
    assert cmp.EQUIVALENCIAS_PADRAO == {"versao": arquivo["versao"], "regras": arquivo["regras"]}


def test_mesma_entrada_mesma_impressao_e_regra_muda_o_resultado(planilhas, tmp_path, capsys):
    args = [str(planilhas[0]), str(planilhas[1]), "-o", str(tmp_path / "x.xlsx")]
    assert cmp.main(args) == 0 and cmp.main(args) == 0
    impressoes = [ln for ln in capsys.readouterr().out.splitlines() if "Impressão" in ln]
    assert len(impressoes) == 2 and impressoes[0] == impressoes[1]


def test_regra_aprovada_muda_a_classe_e_sem_aprovacao_nao(tmp_path, capsys):
    a = _planilha(tmp_path / "a.xlsx", [["Patrimônio", "Unidade"], ["1", "SG"], ["2", "X"]])
    b = _planilha(
        tmp_path / "b.xlsx", [["Patrimônio", "Unidade"], ["1", "Secretaria Geral"], ["2", "X"]]
    )
    args = [str(a), str(b), "-o", str(tmp_path / "s.xlsx"), "--campos", "unidade"]
    regra = {"id": "EQ1", "campo": "unidade", "valores": ["SG", "Secretaria Geral"]}

    def rodar(r: dict) -> str:
        arquivo = tmp_path / "eq.json"
        arquivo.write_text(json.dumps({"versao": "t1", "regras": [r]}), encoding="utf-8")
        assert cmp.main(args + ["--equivalencias", str(arquivo)]) == 0
        return capsys.readouterr().out

    sem = rodar(regra)
    assert "Sugestões: 1" in sem  # sem aprovação registrada: continua sugestão (sigla)
    com = rodar({**regra, "aprovadaPor": "Chefia", "aprovadaEm": "2026-12-19"})
    assert "Sugestões: 0" in com and "Iguais: 2" in com  # 1 equivalente + 1 igual
    impressao = [ln for ln in com.splitlines() if "Impressão" in ln]
    assert impressao and impressao[0] not in sem


def test_letra_isolada_nao_e_sigla():
    assert cmp.classificar_celula("localizacao", "A", "Almoxarifado", {}).classe == "diverge"
    assert cmp.classificar_celula("unidade", "SG", "Secretaria Geral", {}).classe == "sugestao"


def test_decisao_equivalente_nao_confirma_divergencia_e_nome_de_aba(planilhas, tmp_path):
    saida = tmp_path / "r.xlsx"
    assert (
        cmp.main([str(planilhas[0]), str(planilhas[1]), "-o", str(saida), "--nome-a", "CGPH'"]) == 0
    )
    livro = load_workbook(saida)
    assert "Só em CGPH" in livro.sheetnames
    formulas = [c.value for ln in livro["Painel"].iter_rows() for c in ln if c.data_type == "f"]
    assert any('"Corrigir*"' in f for f in formulas)
    assert cmp.nome_aba_valido("A" * 29 + "𐐀𐐀", set()) == "A" * 29 + "𐐀"


def test_booleano_e_data_texto_como_no_site(tmp_path):
    arquivo = _planilha(
        tmp_path / "b.xlsx",
        [["Patrimônio", "Situação", "Localização"], ["1", True, "2025-05-10 00:00:00"]],
    )
    item = cmp.ler_planilha(arquivo, "A").itens["1"]
    assert item.campos["situacao"] == "VERDADEIRO"
    assert item.campos["localizacao"] == "2025-05-10"


def test_erro_do_excel_e_vazio_como_no_site(tmp_path):
    caminho = _planilha(tmp_path / "e.xlsx", [["Patrimônio", "Unidade"], ["1", "x"], ["2", "#N/A"]])
    livro = load_workbook(caminho)
    livro.active["B2"].value = "#N/A"
    livro.active["B2"].data_type = "e"  # erro de fórmula gravado pelo Excel
    livro.active["B3"].data_type = "s"  # o mesmo texto guardado como texto
    livro.save(caminho)
    planilha = cmp.ler_planilha(caminho, "A")
    assert planilha.itens["1"].campos["unidade"] == ""
    # Texto igual a um código de erro também é vazio, como no leitor do site.
    assert planilha.itens["2"].campos["unidade"] == ""


def test_correcoes_da_revisao_na_linha_de_comando(planilhas, tmp_path, capsys):
    saida = str(tmp_path / "r.xlsx")
    base = [str(planilhas[0]), str(planilhas[1]), "-o", saida]
    assert cmp.main(base + ["--nome-a", "X", "--nome-b", "x"]) == 2
    assert "precisam ser diferentes" in capsys.readouterr().err
    # Campo repetido conta uma vez só (a reconciliação dos totais continua fechando).
    assert cmp.main(base + ["--campos", "localizacao,localizacao"]) == 0
    painel = list(load_workbook(saida)["Painel"].iter_rows(values_only=True))
    assert all(ln[1] == "OK" for ln in painel if ln[1] in ("OK", "FALHA"))
    listas = load_workbook(saida)["Amostra"].data_validations.dataValidation
    assert listas[0].showErrorMessage


def test_coluna_ausente_conta_como_falta_como_no_site(tmp_path, capsys):
    a = _planilha(tmp_path / "a.xlsx", [["Patrimônio", "Localização"], ["1", "Sala"]])
    b = _planilha(tmp_path / "b.xlsx", [["Patrimônio", "Unidade"], ["1", "CGPH"]])
    assert (
        cmp.main([str(a), str(b), "-o", str(tmp_path / "s.xlsx"), "--campos", "localizacao"]) == 0
    )
    saida = capsys.readouterr().out
    assert "Incompletos: 1" in saida and "contada como falta de informação" in saida


def test_csv_usa_a_linha_fisica_com_quebra_entre_aspas(tmp_path):
    arquivo = tmp_path / "q.csv"
    arquivo.write_text('Patrimônio;Descrição\n1;"duas\nlinhas"\n2;outra\n', encoding="utf-8")
    planilha = cmp.ler_planilha(arquivo, "A")
    assert [o.linha for o in planilha.ocorrencias] == [2, 4]
