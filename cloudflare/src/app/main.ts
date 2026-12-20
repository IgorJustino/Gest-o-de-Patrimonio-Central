import { contarBens } from "../nucleo/consulta.js";
import { podeAlterar, type Estado } from "../tipos.js";
import { obterEstado, sair } from "./api.js";
import { caixaErro, formatarNumero, limparElemento } from "./dom.js";
import { GerenciadorRetratos } from "./retratos.js";
import { analisarHash, type NomeTela } from "./rotas.js";
import { renderizarAlteracoes } from "./telas/alteracoes.js";
import { renderizarBuscar } from "./telas/buscar.js";
import { renderizarCadastro } from "./telas/cadastro.js";
import { ABAS_CONTROLE, renderizarControle, type AbaControle } from "./telas/controle-cpat.js";
import { faixaAcervo, faixaFontes, faixaSharePoint } from "./telas/faixa-mudancas.js";
import { renderizarCarga } from "./telas/carga.js";
import { renderizarColetas } from "./telas/coletas.js";
import { renderizarComparar } from "./telas/comparar.js";
import {
  ehErroNaoAutorizado,
  extrairMensagemErro,
  type ContextoApp,
} from "./telas/comum.js";
import { renderizarEntrar } from "./telas/entrar.js";
import { renderizarEnviar } from "./telas/enviar.js";
import { renderizarFichaBem } from "./telas/ficha-bem.js";
import { renderizarOcorrencias } from "./telas/ocorrencias.js";
import { renderizarPatrimonio } from "./telas/patrimonio.js";
import { renderizarPlanilhas } from "./telas/planilhas.js";
import { renderizarConsolidar } from "./telas/consolidar.js";
import { renderizarFotos } from "./telas/fotos.js";
import { renderizarPostos } from "./telas/postos.js";
import { renderizarAcervo } from "./telas/acervo.js";
import { renderizarCgph, renderizarCpat, renderizarInicio } from "./telas/departamentos.js";
import { renderizarPainelAcervo } from "./telas/painel-acervo.js";
import { renderizarMudancasAcervo, renderizarVersoes } from "./telas/versoes.js";

const CHAVE_TEMA = "central-tema";

const barraTopo = document.getElementById("barra-topo") as HTMLElement;
const cabecalho = document.getElementById("cabecalho") as HTMLElement;
const fundoMenu = document.getElementById("fundo-menu") as HTMLElement;
const btnMenu = document.getElementById("btn-menu") as HTMLButtonElement;
const navegacao = document.getElementById("navegacao") as HTMLElement;
const resumoSidebar = document.getElementById("resumo-sidebar") as HTMLElement;
const conteudo = document.getElementById("conteudo") as HTMLElement;
const btnSair = document.getElementById("btn-sair") as HTMLButtonElement;
const btnTema = document.getElementById("btn-tema") as HTMLButtonElement;
const formBuscaGlobal = document.getElementById("form-busca-global") as HTMLFormElement;
const inputBuscaGlobal = document.getElementById("input-busca-global") as HTMLInputElement;

const retratos = new GerenciadorRetratos();
let estadoAtual: Estado | null = null;
let buscaPendente: string | undefined;
/** Para onde voltar depois de entrar com a senha. */
let voltaAposEntrar = "#/";
/** Telas que alteram dados e exigem senha; o resto é consulta aberta. */
const TELAS_RESTRITAS = new Set<NomeTela>(["enviar", "carga", "planilhas"]);

function pedirSenha(): void {
  const atual = window.location.hash;
  voltaAposEntrar = atual && !atual.startsWith("#/entrar") ? atual : "#/";
  irPara("#/entrar");
}

function atualizarAcesso(): void {
  const pode = podeAlterar(estadoAtual);
  btnSair.textContent = pode ? "Sair" : "Entrar";
  btnSair.title = pode ? "Sair do modo de edição" : "Entrar com a senha para enviar ou alterar dados";
  document.body.classList.toggle("somente-consulta", !pode);
}

function aplicarTema(tema: "claro" | "escuro"): void {
  document.documentElement.dataset.tema = tema;
  btnTema.textContent = tema === "escuro" ? "Claro" : "Escuro";
  try {
    window.localStorage.setItem(CHAVE_TEMA, tema);
  } catch {
    // Ignora caso localStorage esteja indisponível.
  }
}

function inicializarTema(): void {
  let salvo: string | null = null;
  try {
    salvo = window.localStorage.getItem(CHAVE_TEMA);
  } catch {
    salvo = null;
  }
  aplicarTema(salvo === "escuro" ? "escuro" : "claro");
}

function definirMenuAberto(aberto: boolean): void {
  cabecalho.classList.toggle("aberta", aberto);
  fundoMenu.hidden = !aberto;
  btnMenu.setAttribute("aria-expanded", String(aberto));
}

function atualizarResumoSidebar(estado: Estado | null): void {
  if (!estado) {
    resumoSidebar.textContent = "";
    return;
  }
  const totalFontes = estado.fontes.length;
  // O bem que está em mais de uma planilha (a da CGPH é parte da CPAT) conta uma vez.
  const totalItens = contarBens(retratos.indice);
  resumoSidebar.textContent = `${totalFontes} ${totalFontes === 1 ? "planilha" : "planilhas"} · ${formatarNumero(totalItens)} bens`;
}

function atualizarNavegacao(tela: NomeTela): void {
  let ativa = tela;
  if (tela === "patrimonio") ativa = "buscar";
  if (tela === "postos-painel" || tela === "postos-versoes" || tela === "postos-mudancas") ativa = "postos";
  if (tela === "bem") ativa = "cadastro";
  if (tela === "postos-fotos" || tela === "postos-consolidar" || tela === "postos-acervo") ativa = "postos";
  for (const link of navegacao.querySelectorAll("a[data-rota]")) {
    link.classList.toggle("ativo", link.getAttribute("data-rota") === ativa);
  }
}

function mostrarCasca(visivel: boolean): void {
  barraTopo.hidden = !visivel;
  cabecalho.hidden = !visivel;
  document.body.classList.toggle("modo-login", !visivel);
  if (!visivel) {
    definirMenuAberto(false);
  }
}

async function recarregarEstado(): Promise<void> {
  const estado = await obterEstado();
  await retratos.carregarParaEstado(estado);
  estadoAtual = estado;
  atualizarResumoSidebar(estado);
  atualizarAcesso();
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
    atualizarResumoSidebar(null);
    pedirSenha();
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

let geracao = 0;

async function renderizarRota(): Promise<void> {
  const minha = ++geracao;
  let pronto: Promise<unknown> | undefined;
  const rota = analisarHash(window.location.hash);
  definirMenuAberto(false);
  atualizarNavegacao(rota.tela);
  limparElemento(conteudo);

  if (rota.tela === "entrar") {
    mostrarCasca(false);
    renderizarEntrar(conteudo, async () => {
      await recarregarEstado();
      const destino = voltaAposEntrar;
      voltaAposEntrar = "#/";
      irPara(destino);
    });
    return;
  }

  if (!estadoAtual) {
    try {
      await recarregarEstado();
    } catch (erro) {
      if (ehErroNaoAutorizado(erro)) {
        pedirSenha();
        return;
      }
      mostrarCasca(true);
      conteudo.appendChild(caixaErro(extrairMensagemErro(erro)));
      return;
    }
  }

  if (TELAS_RESTRITAS.has(rota.tela) && !podeAlterar(estadoAtual)) {
    pedirSenha();
    return;
  }

  mostrarCasca(true);
  atualizarNavegacao(rota.tela);
  const ctx = criarContexto();

  switch (rota.tela) {
    case "inicio":
      renderizarInicio(conteudo, ctx);
      break;
    case "cgph":
      renderizarCgph(conteudo, ctx);
      break;
    case "cpat":
      renderizarCpat(conteudo, ctx);
      break;
    case "postos-painel":
      pronto = renderizarPainelAcervo(conteudo, ctx);
      break;
    case "postos-versoes":
      pronto = renderizarVersoes(conteudo, ctx);
      break;
    case "cpat-controle":
      pronto = renderizarControle(
        conteudo,
        ctx,
        ABAS_CONTROLE.some(([id]) => id === rota.aba) ? (rota.aba as AbaControle) : "exterior",
        rota.desde ?? "",
      );
      break;
    case "postos-mudancas":
      pronto = renderizarMudancasAcervo(conteudo, ctx, rota.posto);
      break;
    case "buscar": {
      const inicial = buscaPendente;
      buscaPendente = undefined;
      renderizarBuscar(conteudo, ctx, inicial);
      break;
    }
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
      renderizarEnviar(conteudo, ctx, rota);
      break;
    case "coletas":
      await renderizarColetas(conteudo, ctx);
      break;
    case "cadastro":
      await renderizarCadastro(conteudo, ctx, rota);
      break;
    case "bem":
      await renderizarFichaBem(conteudo, ctx, rota.numero);
      break;
    case "carga":
      renderizarCarga(conteudo, ctx);
      break;
    case "ocorrencias":
      await renderizarOcorrencias(conteudo, ctx, rota);
      break;
    case "planilhas":
      renderizarPlanilhas(conteudo, ctx);
      break;
    case "postos":
      renderizarPostos(conteudo, ctx);
      break;
    case "postos-consolidar":
      renderizarConsolidar(conteudo, ctx);
      break;
    case "postos-fotos":
      renderizarFotos(conteudo, ctx, rota.filtro);
      break;
    case "postos-acervo":
      pronto = renderizarAcervo(conteudo, ctx, { posto: rota.posto, q: rota.q, campo: rota.campo, pais: rota.pais, dep: rota.dep });
      break;
  }
  void colocarFaixaMudancas(rota, pronto, minha);
}

/** Telas que mostram no topo o que mudou desde a atualização anterior. */
const FAIXA_ACERVO = new Set<string>(["postos", "postos-painel", "postos-acervo", "cgph"]);
const FAIXA_FONTES = new Set<string>(["inicio", "cgph", "cpat", "buscar", "cadastro", "carga", "ocorrencias", "comparar"]);

async function colocarFaixaMudancas(rota: ReturnType<typeof analisarHash>, pronto: Promise<unknown> | undefined, minha: number): Promise<void> {
  try {
    await pronto;
    const faixas: HTMLElement[] = [];
    if (FAIXA_FONTES.has(rota.tela)) {
      const f = faixaFontes(estadoAtual);
      if (f) faixas.push(f);
    }
    if (FAIXA_ACERVO.has(rota.tela) || rota.tela === "inicio") {
      const a = await faixaAcervo(rota.tela === "postos-acervo" ? rota.posto : undefined);
      if (a) faixas.push(a);
    }
    if (FAIXA_ACERVO.has(rota.tela) || rota.tela === "cpat" || rota.tela === "inicio") {
      const s = await faixaSharePoint();
      if (s) faixas.push(s);
    }
    if (minha !== geracao || faixas.length === 0) return;
    const cab = conteudo.querySelector(".cabecalho-pagina");
    if (cab) cab.after(...faixas);
    else conteudo.prepend(...faixas);
  } catch {
    // A faixa é um extra: se falhar, a tela continua igual.
  }
}

formBuscaGlobal.addEventListener("submit", (e) => {
  e.preventDefault();
  buscaPendente = inputBuscaGlobal.value;
  irPara("#/buscar");
});

window.addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
  const alvo = e.target as HTMLElement | null;
  if (
    alvo &&
    (alvo.tagName === "INPUT" || alvo.tagName === "TEXTAREA" || alvo.tagName === "SELECT" || alvo.isContentEditable)
  ) {
    return;
  }
  if (!barraTopo.hidden) {
    e.preventDefault();
    inputBuscaGlobal.focus();
    inputBuscaGlobal.select();
  }
});

btnTema.addEventListener("click", () => {
  const atual = document.documentElement.dataset.tema === "escuro" ? "escuro" : "claro";
  aplicarTema(atual === "escuro" ? "claro" : "escuro");
});

btnMenu.addEventListener("click", () => {
  definirMenuAberto(!cabecalho.classList.contains("aberta"));
});

fundoMenu.addEventListener("click", () => definirMenuAberto(false));

btnSair.addEventListener("click", async () => {
  if (!podeAlterar(estadoAtual)) {
    pedirSenha();
    return;
  }
  try {
    await sair();
  } finally {
    // Volta para a consulta aberta, sem sessão.
    estadoAtual = null;
    inputBuscaGlobal.value = "";
    irPara("#/");
    if (window.location.hash === "#/") void renderizarRota();
  }
});

window.addEventListener("hashchange", () => {
  void renderizarRota();
});

inicializarTema();
void renderizarRota();
