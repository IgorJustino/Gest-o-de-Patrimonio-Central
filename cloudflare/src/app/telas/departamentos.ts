// Portal por departamento: o início escolhe CGPH ou CPAT, e cada departamento tem a sua página
// de cards com os trabalhos do setor. Novos departamentos entram como mais uma entrada aqui.
import { contarBens } from "../../nucleo/consulta.js";
import { anoAtual, postosDoControle, tomSituacao } from "../../nucleo/controle-cpat.js";
import { cabecalhoPagina, el, formatarNumero } from "../dom.js";
import { lerLocal } from "../armazem-local.js";
import type { ContextoApp } from "./comum.js";
import { lerControleSalvo } from "./controle-cpat.js";
import { CHAVE_LISTA, dataCurta, pendentesFotos, trilha, type ListaSalva } from "./postos-comum.js";

interface Cartao {
  sigla: string;
  titulo: string;
  descricao: string;
  itens?: string[];
  href: string;
  acoes?: Array<[string, string]>;
  /** Linha de resumo preenchida depois (ex.: números guardados no navegador). */
  resumo?: HTMLElement;
}

function cartao(c: Cartao): HTMLElement {
  const principal = !c.acoes?.length;
  const corpo: Array<HTMLElement | null> = [
    el("div", { classe: "depto-cartao-topo" }, el("span", { classe: "depto-sigla", texto: c.sigla }), el("div", {}, el("h2", { texto: c.titulo }), el("p", { classe: "suave", texto: c.descricao }))),
    c.resumo ?? null,
    c.itens?.length ? el("ul", { classe: "depto-lista" }, ...c.itens.map((t) => el("li", { texto: t }))) : null,
  ];
  if (principal) return el("a", { classe: "painel depto-cartao", attrs: { href: c.href } }, ...corpo);
  return el(
    "article",
    { classe: "painel depto-cartao" },
    ...corpo,
    el("div", { classe: "depto-acoes" }, ...c.acoes!.map(([t, h], i) => el("a", { classe: i === 0 ? "botao" : "botao secundario", texto: t, attrs: { href: h } }))),
  );
}

function resumoPlanilhas(ctx: ContextoApp): HTMLElement {
  const fontes = ctx.estado?.fontes ?? [];
  // A planilha da CGPH é parte da CPAT: o bem que está nas duas conta uma vez.
  const itens = contarBens(ctx.retratos.indice);
  return el("p", { classe: "postos-cartao-meta", texto: `${fontes.length} ${fontes.length === 1 ? "planilha acompanhada" : "planilhas acompanhadas"} · ${formatarNumero(itens)} bens` });
}

function resumoPostos(): HTMLElement {
  const p = el("p", { classe: "postos-cartao-meta", texto: "Acervo e fotos das embaixadas e consulados" });
  void lerLocal<ListaSalva>(CHAVE_LISTA).then((salvo) => {
    const partes: string[] = [];
    if (salvo?.lista) {
      const com = salvo.lista.postos.filter((x) => x.itens > 0).length;
      partes.push(`${formatarNumero(salvo.lista.itens.length || salvo.lista.itensOmitidos)} itens de acervo em ${com} postos (${dataCurta(salvo.geradoEm)})`);
    }
    const pend = pendentesFotos();
    if (pend !== null) partes.push(`${pend} postos pendentes nas fotos`);
    if (partes.length) p.textContent = partes.join(" · ");
  });
  return p;
}

export function renderizarInicio(container: HTMLElement, ctx: ContextoApp): void {
  container.append(
    cabecalhoPagina("Central de Planilhas", { subtitulo: "Escolha o departamento" }),
    el(
      "div",
      { classe: "depto-grade" },
      cartao({
        sigla: "CGPH",
        titulo: "CGPH",
        descricao: "Acervo histórico e artístico: Tainacan, uso interno e postos no exterior",
        itens: ["Acervo no Tainacan: cadastro, carga e ocorrências", "Postos no exterior: painel, lista do acervo e fotos do AHAR"],
        href: "#/cgph",
        resumo: resumoPostos(),
      }),
      cartao({
        sigla: "CPAT",
        titulo: "CPAT",
        descricao: "Patrimônio: inventários do exterior e da SERE, planilhas acompanhadas e conciliação",
        itens: ["Inventário anual dos postos e histórico de alterações", "Inventário SERE e escritórios regionais", "Buscar, comparar e enviar planilhas"],
        href: "#/cpat",
        resumo: resumoPlanilhas(ctx),
      }),
    ),
  );
}

export function renderizarCgph(container: HTMLElement, _ctx: ContextoApp): void {
  container.append(
    trilha([["Início", "#/"], ["CGPH", null]]),
    cabecalhoPagina("CGPH", { subtitulo: "Coordenação-Geral de Patrimônio Histórico" }),
    el(
      "div",
      { classe: "depto-grade" },
      cartao({
        sigla: "📚",
        titulo: "Lista de acervos (Tainacan)",
        descricao: "O cadastro do acervo da CGPH, as cargas para o Tainacan e as ocorrências",
        href: "#/cadastro",
        acoes: [
          ["Cadastro de bens", "#/cadastro"],
          ["Carga", "#/carga"],
          ["Ocorrências", "#/ocorrencias"],
        ],
      }),
      cartao({
        sigla: "🌐",
        titulo: "Postos e acervos",
        descricao: "Acervo nas embaixadas e consulados e o relatório fotográfico do AHAR",
        href: "#/postos",
        resumo: resumoPostos(),
        acoes: [
          ["Painel", "#/postos/painel"],
          ["Lista do acervo", "#/postos/acervo"],
          ["Fotos AHAR", "#/postos/fotos"],
          ["Versões salvas", "#/postos/versoes"],
        ],
      }),
    ),
  );
}

export function renderizarCpat(container: HTMLElement, ctx: ContextoApp): void {
  const secao = (titulo: string, descricao: string | HTMLElement, ...cartoes: HTMLElement[]) =>
    el(
      "section",
      { classe: "depto-secao", attrs: { style: "margin: 24px 0 8px" } },
      el("h2", { texto: titulo, attrs: { style: "margin: 0 0 4px; font-size: 18px" } }),
      typeof descricao === "string" ? el("p", { classe: "suave", texto: descricao, attrs: { style: "margin: 0 0 12px" } }) : descricao,
      el("div", { classe: "depto-grade" }, ...cartoes),
    );
  container.append(
    trilha([["Início", "#/"], ["CPAT", null]]),
    cabecalhoPagina("CPAT", { subtitulo: "Coordenação de Patrimônio, Arquitetura e Engenharia" }),
    secao(
      "Inventário Exterior",
      "Postos no exterior: situação do inventário anual, planilhas gravadas no SharePoint e o acervo consolidado",
      cartao({
        sigla: "🌐",
        titulo: "Inventário anual dos postos",
        descricao: "Quem entregou, quem falta, e quais planilhas foram gravadas depois da última consolidação",
        href: "#/cpat/controle",
        resumo: resumoControle(),
        acoes: [
          ["Situação por posto", "#/cpat/controle"],
          ["Histórico de alterações", "#/cpat/controle?aba=historico"],
        ],
      }),
      cartao({
        sigla: "📦",
        titulo: "Planilhas dos postos",
        descricao: "Consolidar as planilhas do SharePoint e ver o acervo por posto",
        href: "#/postos",
        resumo: resumoPostos(),
        acoes: [
          ["Consolidar", "#/postos/consolidar"],
          ["Painel", "#/postos/painel"],
          ["Lista do acervo", "#/postos/acervo"],
        ],
      }),
    ),
    secao(
      "Inventário SERE",
      "Unidades da Secretaria de Estado em Brasília e escritórios regionais",
      cartao({
        sigla: "🏛",
        titulo: "Inventário SERE",
        descricao: "Entrega do inventário anual por unidade, prédio e andar",
        href: "#/cpat/controle?aba=sere",
        acoes: [
          ["Unidades da SERE", "#/cpat/controle?aba=sere"],
          ["Escritórios regionais", "#/cpat/controle?aba=regionais"],
        ],
      }),
    ),
    secao(
      "Planilhas acompanhadas",
      el(
        "div",
        { attrs: { style: "margin: 0 0 12px" } },
        el("p", { classe: "suave", texto: "Inventário da CPAT e acervo da CGPH guardados no servidor: busca, comparação e versões", attrs: { style: "margin: 0" } }),
        resumoPlanilhas(ctx),
      ),
      cartao({ sigla: "🔎", titulo: "Buscar", descricao: "Procure um patrimônio em todas as planilhas acompanhadas", href: "#/buscar" }),
      cartao({ sigla: "⇄", titulo: "Comparar", descricao: "Compare a planilha da CPAT com a da CGPH, campo a campo", href: "#/comparar" }),
      cartao({
        sigla: "🕘",
        titulo: "Alterações e coletas",
        descricao: "O que mudou entre uma versão e outra das planilhas, e o histórico de envios",
        href: "#/alteracoes",
        acoes: [
          ["Alterações", "#/alteracoes"],
          ["Coletas", "#/coletas"],
        ],
      }),
      cartao({ sigla: "⬆", titulo: "Enviar planilha", descricao: "Carregue uma nova versão de uma planilha acompanhada", href: "#/enviar" }),
    ),
    secao(
      "Conciliação contábil",
      "Planilhas de conciliação por posto e mês",
      cartao({ sigla: "🧾", titulo: "Conciliação contábil", descricao: "Lista das planilhas da biblioteca CONCILIAÇÃO CONTÁBIL", href: "#/cpat/controle?aba=conciliacao" }),
    ),
  );
}

function resumoControle(): HTMLElement {
  const p = el("p", { classe: "postos-cartao-meta", texto: 'Carregue o controle com o favorito "Ler controle da CPAT"' });
  void lerControleSalvo().then((c) => {
    if (!c) return;
    const postos = postosDoControle(c);
    const ano = anoAtual(c.postos);
    if (!ano) return;
    const recebidos = postos.filter((x) => tomSituacao(x.anos[ano] ?? "") === "ok").length;
    const ativos = postos.filter((x) => tomSituacao(x.anos[ano] ?? "") !== "fora").length;
    p.textContent = `Inventário ${ano}: ${formatarNumero(recebidos)} de ${formatarNumero(ativos)} postos entregaram · lido em ${dataCurta(c.geradoEm)}`;
  });
  return p;
}
