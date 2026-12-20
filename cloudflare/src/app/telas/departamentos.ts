// Portal por departamento: o início escolhe CGPH ou CPAT, e cada departamento tem a sua página
// de cards com os trabalhos do setor. Novos departamentos entram como mais uma entrada aqui.
import { contarBens } from "../../nucleo/consulta.js";
import { cabecalhoPagina, el, formatarNumero } from "../dom.js";
import { lerLocal } from "../armazem-local.js";
import type { ContextoApp } from "./comum.js";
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
        descricao: "Patrimônio: listagem das planilhas e comparação com a CGPH",
        itens: ["Buscar patrimônio", "Comparar as planilhas da CPAT e da CGPH", "Alterações, coletas e envio de planilha"],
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
  container.append(
    trilha([["Início", "#/"], ["CPAT", null]]),
    cabecalhoPagina("CPAT", { subtitulo: "Coordenação de Patrimônio" }),
    resumoPlanilhas(ctx),
    el(
      "div",
      { classe: "depto-grade" },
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
  );
}
