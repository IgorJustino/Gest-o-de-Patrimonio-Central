import type { Estado } from "../tipos.js";
import { obterEstado, sair } from "./api.js";
import { caixaErro, limparElemento } from "./dom.js";
import { GerenciadorRetratos } from "./retratos.js";
import { analisarHash, type NomeTela } from "./rotas.js";
import { renderizarAlteracoes } from "./telas/alteracoes.js";
import { renderizarBuscar } from "./telas/buscar.js";
import { renderizarColetas } from "./telas/coletas.js";
import { renderizarComparar } from "./telas/comparar.js";
import {
  ehErroNaoAutorizado,
  extrairMensagemErro,
  type ContextoApp,
} from "./telas/comum.js";
import { renderizarEntrar } from "./telas/entrar.js";
import { renderizarEnviar } from "./telas/enviar.js";
import { renderizarPatrimonio } from "./telas/patrimonio.js";
import { renderizarPlanilhas } from "./telas/planilhas.js";

const cabecalho = document.getElementById("cabecalho") as HTMLElement;
const navegacao = document.getElementById("navegacao") as HTMLElement;
const conteudo = document.getElementById("conteudo") as HTMLElement;
const btnSair = document.getElementById("btn-sair") as HTMLButtonElement;

const retratos = new GerenciadorRetratos();
let estadoAtual: Estado | null = null;

function atualizarNavegacao(tela: NomeTela): void {
  const ativa = tela === "patrimonio" ? "buscar" : tela;
  for (const link of navegacao.querySelectorAll("a[data-rota]")) {
    link.classList.toggle("ativo", link.getAttribute("data-rota") === ativa);
  }
}

async function recarregarEstado(): Promise<void> {
  const estado = await obterEstado();
  await retratos.carregarParaEstado(estado);
  estadoAtual = estado;
}

function irPara(hash: string): void {
  if (window.location.hash === hash) {
    void renderizarRota();
  } else {
    window.location.hash = hash;
  }
}

function tratarErro(erro: unknown, container: HTMLElement): void {
  if (ehErroNaoAutorizado(erro)) {
    estadoAtual = null;
    retratos.limpar();
    irPara("#/entrar");
    return;
  }
  container.appendChild(caixaErro(extrairMensagemErro(erro)));
}

function criarContexto(): ContextoApp {
  return {
    get estado() {
      return estadoAtual!;
    },
    retratos,
    get nomesFontes() {
      const nomesFontes = new Map<string, string>();
      for (const f of estadoAtual?.fontes ?? []) {
        nomesFontes.set(f.id, f.nome);
      }
      return nomesFontes;
    },
    recarregarEstado,
    irPara,
    tratarErro,
  };
}

async function renderizarRota(): Promise<void> {
  const rota = analisarHash(window.location.hash);
  limparElemento(conteudo);

  if (rota.tela === "entrar") {
    cabecalho.hidden = true;
    renderizarEntrar(conteudo, async () => {
      await recarregarEstado();
      irPara("#/");
    });
    return;
  }

  if (!estadoAtual) {
    try {
      await recarregarEstado();
    } catch (erro) {
      if (ehErroNaoAutorizado(erro)) {
        irPara("#/entrar");
        return;
      }
      cabecalho.hidden = false;
      conteudo.appendChild(caixaErro(extrairMensagemErro(erro)));
      return;
    }
  }

  cabecalho.hidden = false;
  atualizarNavegacao(rota.tela);
  const ctx = criarContexto();

  switch (rota.tela) {
    case "buscar":
      renderizarBuscar(conteudo, ctx);
      break;
    case "patrimonio":
      await renderizarPatrimonio(conteudo, ctx, rota.busca);
      break;
    case "comparar":
      renderizarComparar(conteudo, ctx);
      break;
    case "alteracoes":
      await renderizarAlteracoes(conteudo, ctx, rota);
      break;
    case "enviar":
      renderizarEnviar(conteudo, ctx);
      break;
    case "coletas":
      await renderizarColetas(conteudo, ctx);
      break;
    case "planilhas":
      renderizarPlanilhas(conteudo, ctx);
      break;
  }
}

btnSair.addEventListener("click", async () => {
  try {
    await sair();
  } finally {
    estadoAtual = null;
    retratos.limpar();
    irPara("#/entrar");
  }
});

window.addEventListener("hashchange", () => {
  void renderizarRota();
});

void renderizarRota();
