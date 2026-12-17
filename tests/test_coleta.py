import json
import os
import subprocess
import sys
import time
from dataclasses import replace
from datetime import datetime
from hashlib import sha256
from pathlib import Path

import pytest

from central_planilhas import coleta
from central_planilhas.cli import main
from central_planilhas.coleta import coletar_fonte, coletar_tudo, trava_coleta


@pytest.fixture
def fonte(cfg):
    return cfg.fontes[0]


def test_carga_inicial_sem_alteracoes_preserva_planilha_original(
    cfg, conn, fonte, cabecalho, gravar_xlsx
):
    fonte = replace(fonte, caminho=fonte.caminho.with_suffix(".xlsx"))
    original = gravar_xlsx(fonte.caminho, {"Bens": [cabecalho, ["0010", "Mesa", "Sala 1"]]})
    hash_original = sha256(original.read_bytes()).hexdigest()

    resultado = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 1, 9))

    assert resultado.situacao == "ok", resultado.mensagem
    assert resultado.linhas == 1
    assert (resultado.incluidos, resultado.removidos, resultado.alterados) == (0, 0, 0)
    assert conn.execute("SELECT COUNT(*) FROM alteracao").fetchone()[0] == 0
    item = conn.execute("SELECT fonte, patrimonio, descricao FROM item").fetchone()
    assert tuple(item) == ("a", "0010", "Mesa")
    coleta = conn.execute("SELECT situacao, hash, arquivo FROM coleta").fetchone()
    assert coleta["situacao"] == "ok"
    config_hash = sha256(json.dumps(
        {"aba": None, "linha_cabecalho": None, "colunas": fonte.colunas}, sort_keys=True
    ).encode()).hexdigest()[:16]
    assert coleta["hash"] == f"{hash_original}:{config_hash}"
    copia = cfg.pasta_dados / coleta["arquivo"]
    assert sha256(copia.read_bytes()).hexdigest() == hash_original
    assert sha256(original.read_bytes()).hexdigest() == hash_original


def test_segunda_coleta_do_mesmo_arquivo_fica_sem_mudanca(
    cfg, conn, fonte, cabecalho, gravar_csv
):
    gravar_csv(fonte.caminho, [cabecalho, ["10", "Mesa", "Sala 1"]])
    primeira = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 1, 9))
    assert primeira.situacao == "ok", primeira.mensagem

    segunda = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 2, 9))

    assert segunda.situacao == "sem_mudanca"
    coletas = conn.execute("SELECT situacao, arquivo FROM coleta ORDER BY id").fetchall()
    assert [coleta["situacao"] for coleta in coletas] == ["ok", "sem_mudanca"]
    assert coletas[0]["arquivo"]
    assert coletas[1]["arquivo"] is None
    pasta = cfg.pasta_dados / "coletas" / fonte.id
    assert {copia.name for copia in pasta.iterdir()} == {"2026-01-01_090000.csv"}
    assert conn.execute("SELECT COUNT(*) FROM alteracao").fetchone()[0] == 0


def test_coleta_registra_inclusao_remocao_e_alteracoes_por_coluna(
    cfg, conn, fonte, cabecalho, gravar_csv
):
    gravar_csv(
        fonte.caminho,
        [cabecalho, ["10", "Mesa", "Sala 1"], ["20", "Cadeira", "Sala 2"]],
    )
    primeira = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 1, 9))
    assert primeira.situacao == "ok", primeira.mensagem
    gravar_csv(
        fonte.caminho,
        [cabecalho, ["10", "Mesa redonda", "Sala 3"], ["30", "Estante", "Sala 4"]],
    )

    segunda = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 2, 9))

    assert segunda.situacao == "ok", segunda.mensagem
    assert segunda.linhas == 2
    assert (segunda.incluidos, segunda.removidos, segunda.alterados) == (1, 1, 1)
    coleta = conn.execute(
        "SELECT id, incluidos, removidos, alterados FROM coleta ORDER BY id DESC LIMIT 1"
    ).fetchone()
    assert tuple(coleta)[1:] == (1, 1, 1)
    alteracoes = conn.execute(
        "SELECT coleta_id, fonte, chave, tipo, campo, antes, depois "
        "FROM alteracao ORDER BY chave, campo"
    ).fetchall()
    assert [tuple(linha) for linha in alteracoes] == [
        (coleta["id"], "a", "10", "alterado", "Descrição", "Mesa", "Mesa redonda"),
        (coleta["id"], "a", "10", "alterado", "Local", "Sala 1", "Sala 3"),
        (coleta["id"], "a", "20", "removido", None, None, None),
        (coleta["id"], "a", "30", "incluido", None, None, None),
    ]
    itens = conn.execute("SELECT patrimonio, descricao, localizacao FROM item ORDER BY chave")
    assert [tuple(item) for item in itens] == [
        ("10", "Mesa redonda", "Sala 3"),
        ("30", "Estante", "Sala 4"),
    ]


def test_colunas_nova_e_retirada_geram_avisos_sem_alterar_itens_em_massa(
    cfg, conn, fonte, cabecalho, gravar_csv
):
    linhas = [["10", "Mesa", "Sala 1"], ["20", "Cadeira", "Sala 2"]]
    gravar_csv(
        fonte.caminho,
        [[*cabecalho, "Observação"], [*linhas[0], "Antiga A"], [*linhas[1], "Antiga B"]],
    )
    primeira = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 1, 9))
    assert primeira.situacao == "ok", primeira.mensagem
    gravar_csv(
        fonte.caminho,
        [[*cabecalho, "Conservação"], [*linhas[0], "Boa"], [*linhas[1], "Regular"]],
    )

    segunda = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 2, 9))

    assert segunda.situacao == "ok", segunda.mensagem
    assert segunda.linhas == 2
    assert (segunda.incluidos, segunda.removidos, segunda.alterados) == (0, 0, 0)
    assert "Colunas novas na planilha: ['Conservação']" in segunda.mensagem
    assert "Colunas retiradas da planilha: ['Observação']" in segunda.mensagem
    assert conn.execute("SELECT COUNT(*) FROM alteracao").fetchone()[0] == 0
    itens = conn.execute("SELECT dados FROM item ORDER BY chave")
    dados = [json.loads(item["dados"]) for item in itens]
    assert [item["Conservação"] for item in dados] == ["Boa", "Regular"]
    assert all("Observação" not in item for item in dados)


def test_sufixa_numeros_repetidos_e_ignora_linhas_sem_patrimonio(
    cfg, conn, fonte, cabecalho, gravar_csv
):
    gravar_csv(
        fonte.caminho,
        [
            cabecalho,
            ["0010", "Mesa", "Sala 1"],
            ["", "Sem etiqueta", ""],
            ["0010", "Cadeira", "Sala 2"],
        ],
    )

    resultado = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 1, 9))

    assert resultado.situacao == "ok", resultado.mensagem
    assert resultado.linhas == 2
    assert "1 linha(s) sem número" in resultado.mensagem
    assert "1 repetição(ões)" in resultado.mensagem
    itens = conn.execute(
        "SELECT chave, patrimonio, patrimonio_busca, descricao, linha_origem "
        "FROM item ORDER BY linha_origem"
    )
    assert [tuple(item) for item in itens] == [
        ("0010", "0010", "10", "Mesa", 2),
        ("0010#2", "0010", "10", "Cadeira", 4),
    ]


def test_erro_de_leitura_preserva_itens_e_historico(
    cfg, conn, fonte, cabecalho, gravar_csv
):
    gravar_csv(fonte.caminho, [cabecalho, ["10", "Mesa", "Sala 1"]])
    primeira = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 1, 9))
    assert primeira.situacao == "ok", primeira.mensagem
    itens_anteriores = conn.execute("SELECT * FROM item").fetchall()
    gravar_csv(fonte.caminho, [["Descrição", "Local"], ["Sem número", "Sala 2"]])

    segunda = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, 2, 9))

    assert segunda.situacao == "erro"
    assert "Coluna-chave 'Número' não encontrada" in segunda.mensagem
    assert conn.execute("SELECT * FROM item").fetchall() == itens_anteriores
    assert conn.execute("SELECT COUNT(*) FROM alteracao").fetchone()[0] == 0
    coletas = conn.execute("SELECT situacao, mensagem FROM coleta ORDER BY id").fetchall()
    assert [coleta["situacao"] for coleta in coletas] == ["ok", "erro"]
    assert coletas[1]["mensagem"] == segunda.mensagem


def test_manter_coletas_remove_copias_mais_antigas(cfg, conn, fonte, cabecalho, gravar_csv):
    cfg = replace(cfg, manter_coletas=2)
    pasta = cfg.pasta_dados / "coletas" / fonte.id
    for dia in range(1, 4):
        gravar_csv(fonte.caminho, [cabecalho, ["10", "Mesa", f"Sala {dia}"]])
        resultado = coletar_fonte(conn, cfg, fonte, agora=datetime(2026, 1, dia, 9))
        assert resultado.situacao == "ok", resultado.mensagem
        assert (pasta / f"2026-01-{dia:02d}_090000.csv").is_file()

    assert {copia.name for copia in pasta.iterdir()} == {
        "2026-01-02_090000.csv",
        "2026-01-03_090000.csv",
    }


def test_retencao_preserva_origem_e_arquivos_que_nao_sao_copias(
    cfg, conn, fonte, cabecalho, gravar_csv
):
    cfg = replace(cfg, manter_coletas=1)
    pasta = cfg.pasta_dados / "coletas" / fonte.id
    pasta.mkdir(parents=True)
    fonte = replace(fonte, caminho=pasta / "2025-12-30_090000.csv")
    gravar_csv(fonte.caminho, [cabecalho, ["10", "Mesa"]])
    (pasta / "2025-12-31_090000_2.csv").touch()
    (pasta / "anotacoes.csv").touch()
    (pasta / "2025-12-31_090000.csv.tmp").touch()
    (pasta / "2025-13-31_090000.csv").touch()
    (pasta / "2025-12-31_090000_1.csv").touch()

    resultado = coletar_fonte(conn, cfg, fonte, datetime(2026, 1, 1, 9))

    assert resultado.situacao == "ok"
    assert {arquivo.name for arquivo in pasta.iterdir()} == {
        fonte.caminho.name, "anotacoes.csv", "2025-12-31_090000.csv.tmp", "2026-01-01_090000.csv",
        "2025-13-31_090000.csv", "2025-12-31_090000_1.csv",
    }


@pytest.mark.parametrize("mudar_tamanho", [True, False], ids=["tamanho", "mtime"])
def test_origem_em_gravacao_preserva_base(
    cfg, conn, fonte, cabecalho, gravar_csv, monkeypatch, mudar_tamanho
):
    gravar_csv(fonte.caminho, [cabecalho, ["10", "Mesa"]])
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    gravar_csv(fonte.caminho, [cabecalho, ["20", "Banco"]])
    copiar = coleta.shutil.copy2

    def copiar_durante_gravacao(origem, destino):
        copiar(origem, destino)
        stat = origem.stat()
        if mudar_tamanho:
            with origem.open("ab") as arquivo:
                arquivo.write(b"\n")
        os.utime(origem, ns=(stat.st_atime_ns, stat.st_mtime_ns + (0 if mudar_tamanho else 10**9)))

    monkeypatch.setattr(coleta.shutil, "copy2", copiar_durante_gravacao)
    resultado = coletar_fonte(conn, cfg, fonte)

    assert resultado.situacao == "erro"
    assert resultado.mensagem == (
        "A planilha estava sendo gravada durante a coleta; nova tentativa na próxima execução."
    )
    assert conn.execute("SELECT patrimonio FROM item").fetchone()[0] == "10"
    assert conn.execute("SELECT count(*) FROM alteracao").fetchone()[0] == 0


def test_trava_remocoes_mesmo_com_reposicao_e_cli_pode_forcar(
    cfg, conn, cabecalho, gravar_csv, capsys
):
    fonte_a, fonte_b = cfg.fontes
    gravar_csv(fonte_a.caminho, [cabecalho, *([str(i), "Mesa"] for i in range(40))])
    gravar_csv(fonte_b.caminho, [cabecalho, ["1", "Banco"]])
    comando = ["-c", str(cfg.arquivo), "coletar"]
    assert main(comando) == 0
    gravar_csv(fonte_a.caminho, [cabecalho, *([str(i), "Mesa"] for i in range(21, 61))])

    assert main(comando) == 1
    registro = conn.execute(
        "SELECT situacao, mensagem FROM coleta WHERE fonte='a' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    assert registro["situacao"] == "erro"
    assert "21 dos 40" in registro["mensagem"]
    assert "coletar --forcar" in capsys.readouterr().out
    assert conn.execute("SELECT count(*) FROM alteracao").fetchone()[0] == 0
    assert conn.execute("SELECT 1 FROM item WHERE fonte='a' AND chave='0'").fetchone()

    assert main([*comando, "--forcar"]) == 0
    assert conn.execute("SELECT count(*) FROM alteracao WHERE tipo='removido'").fetchone()[0] == 21


@pytest.mark.parametrize(("total", "removidos"), [(40, 20), (70, 21)])
def test_trava_exige_ultrapassar_os_dois_limites(
    cfg, conn, fonte, cabecalho, gravar_csv, total, removidos
):
    gravar_csv(fonte.caminho, [cabecalho, *([str(i), "Mesa"] for i in range(total))])
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    gravar_csv(fonte.caminho, [cabecalho, *([str(i), "Mesa"] for i in range(removidos, total))])
    assert coletar_fonte(conn, cfg, fonte).removidos == removidos


def test_falha_de_retencao_avisa_depois_de_commit(
    cfg, conn, fonte, cabecalho, gravar_csv, monkeypatch
):
    gravar_csv(fonte.caminho, [cabecalho, ["10", "Mesa"]])

    def falhar(*args):
        assert not conn.in_transaction
        assert conn.execute("SELECT situacao FROM coleta").fetchone()[0] == "ok"
        raise PermissionError("cópia em uso")

    monkeypatch.setattr(coleta, "_remover_antigas", falhar)
    resultado = coletar_fonte(conn, cfg, fonte)

    assert resultado.situacao == "ok"
    assert "Falha na retenção" in resultado.mensagem
    assert tuple(conn.execute("SELECT situacao, mensagem FROM coleta").fetchone()) == (
        "ok", resultado.mensagem,
    )


def test_trava_recusa_outra_cli_e_substitui_trava_abandonada(cfg, cabecalho, gravar_csv):
    for fonte in cfg.fontes:
        gravar_csv(fonte.caminho, [cabecalho, ["10", "Mesa"]])
    caminho = cfg.pasta_dados / ".coleta.lock"
    with trava_coleta(cfg):
        dados = json.loads(caminho.read_text(encoding="utf-8"))
        assert dados["pid"] == os.getpid()
        assert datetime.fromisoformat(dados["inicio"])
        cli = subprocess.run(
            [sys.executable, "-m", "central_planilhas", "-c", str(cfg.arquivo), "coletar"],
            capture_output=True, text=True, timeout=15, check=False,
        )
        assert cli.returncode == 1
        assert "Outra coleta em andamento" in cli.stdout
        assert json.loads(caminho.read_text(encoding="utf-8")) == dados
        assert not cfg.banco.exists()
    assert not caminho.exists()

    caminho.write_text('{"pid": 0}', encoding="utf-8")
    antigo = time.time() - 7201
    os.utime(caminho, (antigo, antigo))
    assert [r.situacao for r in coletar_tudo(cfg)] == ["ok", "ok"]
    assert not caminho.exists()


def test_trava_liberada_mesmo_com_excecao(cfg):
    with pytest.raises(RuntimeError, match="falha"):
        with trava_coleta(cfg):
            raise RuntimeError("falha")
    assert not (cfg.pasta_dados / ".coleta.lock").exists()


def test_mkdir_falha_sem_deixar_coleta_em_andamento(cfg, conn, fonte):
    (cfg.pasta_dados / "coletas").touch()

    assert coletar_fonte(conn, cfg, fonte).situacao == "erro"
    assert conn.execute("SELECT situacao FROM coleta").fetchone()[0] == "erro"
    assert not (cfg.pasta_dados / ".coleta.lock").exists()


def test_insert_inicial_falha_sem_interromper_proxima_fonte(cfg, conn, cabecalho, gravar_csv):
    conn.executescript("""
        CREATE TRIGGER bloquear_a BEFORE INSERT ON coleta WHEN NEW.fonte='a'
        BEGIN SELECT RAISE(ABORT, 'INSERT recusado'); END;
    """)
    gravar_csv(cfg.fontes[1].caminho, [cabecalho, ["20", "Mesa"]])

    resultados = coletar_tudo(cfg)

    assert [r.situacao for r in resultados] == ["erro", "ok"]
    assert [tuple(r) for r in conn.execute("SELECT fonte, situacao FROM coleta")] == [("b", "ok")]


def test_falha_ao_limpar_temporario_preserva_erro_original(
    cfg, conn, fonte, gravar_csv, monkeypatch
):
    gravar_csv(fonte.caminho, [["Cabeçalho inválido"], ["Mesa"]])
    remover = Path.unlink

    def falhar(caminho, *args, **kwargs):
        if caminho.name.startswith(".coleta-"):
            raise PermissionError("ainda em uso")
        return remover(caminho, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", falhar)
    resultado = coletar_fonte(conn, cfg, fonte)

    assert resultado.situacao == "erro"
    assert "Coluna-chave" in resultado.mensagem
    assert conn.execute("SELECT situacao FROM coleta").fetchone()[0] == "erro"


def test_chaves_repetidas_e_literais_com_sufixo(cfg, conn, fonte, cabecalho, gravar_csv):
    numeros = ["001", "001#2", "001", "001#3", "001"]
    gravar_csv(fonte.caminho, [cabecalho, *([n, "Mesa"] for n in numeros)])
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    assert [tuple(r) for r in conn.execute(
        "SELECT chave, patrimonio_busca FROM item ORDER BY linha_origem"
    )] == [("001", "1"), ("001#2", "001#2"), ("001#3", "1"), ("001#3#2", "001#3"), ("001#4", "1")]

    gravar_csv(fonte.caminho, [cabecalho, ["001", "Mesa"]])
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    assert conn.execute(
        "SELECT patrimonio_busca FROM alteracao WHERE tipo='removido' AND chave='001#2'"
    ).fetchone()[0] == "001#2"


def test_mesmo_arquivo_reprocessa_ao_trocar_aba_ou_mapeamento(
    cfg, conn, fonte, cabecalho, gravar_xlsx
):
    fonte = replace(fonte, caminho=fonte.caminho.with_suffix(".xlsx"), aba="A")
    gravar_xlsx(fonte.caminho, {
        "A": [cabecalho, ["10", "Mesa", "Sala A"]],
        "B": [cabecalho, ["10", "Banco", "Sala B"]],
    })
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    fonte = replace(fonte, aba="B")
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    assert conn.execute("SELECT descricao FROM item").fetchone()[0] == "Banco"
    fonte = replace(fonte, colunas={"Número": "patrimonio", "Local": "descricao"})
    assert coletar_fonte(conn, cfg, fonte).situacao == "ok"
    assert conn.execute("SELECT descricao FROM item").fetchone()[0] == "Sala B"


def test_copias_no_mesmo_segundo_recebem_sufixos_em_ordem(
    cfg, conn, fonte, cabecalho, gravar_csv
):
    agora = datetime(2026, 1, 1, 9)
    for i in range(1, 11):
        gravar_csv(fonte.caminho, [cabecalho, ["10", str(i)]])
        assert coletar_fonte(conn, cfg, fonte, agora).situacao == "ok"
    pasta = cfg.pasta_dados / "coletas" / fonte.id
    assert len(list(pasta.iterdir())) == 10
    assert "10" in (pasta / "2026-01-01_090000_10.csv").read_text(encoding="utf-8")
    assert ";1" in (pasta / "2026-01-01_090000.csv").read_text(encoding="utf-8")
    coleta._remover_antigas(pasta, 2, fonte)
    assert {copia.name for copia in pasta.iterdir()} == {
        "2026-01-01_090000_9.csv", "2026-01-01_090000_10.csv",
    }


def test_trava_com_data_no_futuro_nao_bloqueia(cfg):
    import os
    import time

    from central_planilhas.coleta import trava_ativa

    cfg.pasta_dados.mkdir(parents=True, exist_ok=True)
    trava = cfg.pasta_dados / ".coleta.lock"
    trava.write_text("999999")
    futuro = time.time() + 86_400
    os.utime(trava, (futuro, futuro))
    assert trava_ativa(cfg) is False


def test_falha_no_banco_nao_deixa_copia_orfa(cfg, conn, cabecalho, gravar_csv, monkeypatch):
    import sqlite3

    from central_planilhas import coleta as modulo

    fonte = cfg.fonte("a")
    gravar_csv(fonte.caminho, [cabecalho, ["1", "Mesa", "Sala 1"]])

    original = modulo._finalizar

    def finalizar(conexao, coleta_id, **valores):
        if valores.get("situacao") == "ok":
            raise sqlite3.OperationalError("disco cheio")
        return original(conexao, coleta_id, **valores)

    monkeypatch.setattr(modulo, "_finalizar", finalizar)
    resultado = modulo.coletar_fonte(conn, cfg, fonte)
    assert resultado.situacao == "erro"
    assert "disco cheio" in resultado.mensagem
    pasta = cfg.pasta_dados / "coletas" / "a"
    assert list(pasta.iterdir()) == []
    assert conn.execute("SELECT COUNT(*) FROM item").fetchone()[0] == 0
