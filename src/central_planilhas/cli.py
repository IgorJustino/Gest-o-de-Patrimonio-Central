"""Linha de comando: coletar, verificar, servir e gerar exemplo."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from central_planilhas.comparar import configurar_parser as configurar_comparacao
from central_planilhas.comparar import executar as executar_comparacao
from central_planilhas.config import ErroConfig, carregar_config


def _cfg(args: argparse.Namespace):
    return carregar_config(Path(args.config))


def cmd_coletar(args: argparse.Namespace) -> int:
    from central_planilhas.coleta import coletar_tudo

    resultados = coletar_tudo(_cfg(args), forcar=args.forcar)
    for r in resultados:
        print(f"[{r.situacao}] {r.fonte}", end="")
        if r.situacao == "ok":
            print(f": {r.linhas} itens; {r.incluidos} incluídos, {r.removidos} retirados, "
                  f"{r.alterados} alterados")
        else:
            print()
        for linha in filter(None, r.mensagem.splitlines()):
            if r.situacao != "sem_mudanca":
                print(f"    {linha}")
    return 1 if any(r.situacao == "erro" for r in resultados) else 0


def cmd_verificar(args: argparse.Namespace) -> int:
    """Lê cada planilha sem gravar nada e mostra o que foi reconhecido."""
    from central_planilhas.coleta import montar_itens
    from central_planilhas.leitura import ler_planilha

    falhas = 0
    for fonte in _cfg(args).fontes:
        print(f"\n== {fonte.nome} ({fonte.id})\n   {fonte.caminho}")
        try:
            leitura = ler_planilha(fonte.caminho, fonte)
        except Exception as erro:  # noqa: BLE001
            print(f"   ERRO: {erro}")
            falhas += 1
            continue
        itens, sem_numero, repetidos = montar_itens(leitura)
        print(f"   Cabeçalho na linha {leitura.linha_cabecalho}; {len(leitura.colunas)} colunas: "
              f"{leitura.colunas}")
        for campo, coluna in leitura.mapa.items():
            print(f"   {campo:<12} <- {coluna}")
        print(f"   {len(itens)} itens; {sem_numero} linhas sem número; {repetidos} repetições")
        for aviso in leitura.avisos:
            print(f"   AVISO: {aviso}")
        for item in itens[:3]:
            print(f"   ex.: {item.patrimonio} | {item.campos.get('descricao', '')} | "
                  f"{item.campos.get('localizacao', '')}")
    return 1 if falhas else 0


def cmd_servir(args: argparse.Namespace) -> int:
    from central_planilhas.web import criar_app

    cfg = _cfg(args)
    app = criar_app(cfg, agendador=not args.sem_agendador)
    host = args.host or cfg.host
    porta = args.porta or cfg.porta
    print(f"Central de Planilhas em http://{host}:{porta}  (Ctrl+C para encerrar)")
    app.run(host=host, port=porta, threaded=True, debug=False, use_reloader=False)
    return 0


def cmd_exemplo(args: argparse.Namespace) -> int:
    from central_planilhas.exemplo import gerar

    configuracao = gerar(Path(args.pasta), args.linhas, args.dia)
    print(f"Planilhas fictícias geradas em {Path(args.pasta).resolve()} (dia {args.dia}).")
    print(f"Configuração: {configuracao.resolve()}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="central-planilhas",
        description="Coleta periódica, centralização e consulta de planilhas.",
    )
    parser.add_argument(
        "-c", "--config", default=os.environ.get("CENTRAL_CONFIG", "config.toml"),
        help="arquivo de configuração (padrão: config.toml ou $CENTRAL_CONFIG)",
    )
    sub = parser.add_subparsers(dest="comando", required=True)

    coletar = sub.add_parser("coletar", help="coleta todas as planilhas uma vez (para agendamento)")
    coletar.add_argument("--forcar", action="store_true", help="permite remoções acima do limite")
    coletar.set_defaults(funcao=cmd_coletar)
    sub.add_parser("verificar", help="lê as planilhas sem gravar e mostra o reconhecimento"
                   ).set_defaults(funcao=cmd_verificar)

    servir = sub.add_parser("servir", help="abre a interface web com coleta automática")
    servir.add_argument("--host")
    servir.add_argument("--porta", type=int)
    servir.add_argument("--sem-agendador", action="store_true",
                        help="não coletar automaticamente")
    servir.set_defaults(funcao=cmd_servir)

    exemplo = sub.add_parser("exemplo", help="gera planilhas fictícias para teste")
    exemplo.add_argument("--pasta", default="exemplo")
    exemplo.add_argument("--linhas", type=int, default=57_000)
    exemplo.add_argument("--dia", type=int, default=0,
                         help="simula N dias de alterações na planilha da CPAT")
    exemplo.set_defaults(funcao=cmd_exemplo)

    comparar = sub.add_parser(
        "comparar",
        help="concilia duas planilhas e gera o relatório de conciliação em Excel (sem banco)",
    )
    configurar_comparacao(comparar)
    comparar.set_defaults(funcao=executar_comparacao)

    args = parser.parse_args(argv)
    try:
        return args.funcao(args)
    except ErroConfig as erro:
        print(f"Erro de configuração: {erro}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
