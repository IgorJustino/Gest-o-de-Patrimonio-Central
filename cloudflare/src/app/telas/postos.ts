// Tela de entrada da área "Postos no exterior": os trabalhos sobre as embaixadas e os
// consulados, cada um com o resumo do último uso guardado neste navegador.
import type { SituacaoFotos } from "../../nucleo/fotos-ahar.js";
import { enderecoFavorito } from "../coleta-sharepoint.js";
import { enderecoFavoritoFotos } from "../coleta-fotos.js";
import { cabecalhoPagina, el, formatarNumero } from "../dom.js";
import type { ContextoApp } from "./comum.js";
import {
  CHAVE_CONSOLIDAR,
  CHAVE_FOTOS,
  abasPostos,
  avisoLocal,
  dataHora,
  favoritoInstalado,
  lerSalvo,
  type ConsolidacaoSalva,
  type FotosSalvas,
} from "./postos-comum.js";

const ICONE_CAMERA =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const ICONE_GRADE =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h7m-3.5-3.5v7"/></svg>';

function icone(svg: string): HTMLElement {
  const span = el("span", { classe: "postos-cartao-icone", attrs: { "aria-hidden": "true" } });
  span.innerHTML = svg;
  return span;
}

function topo(svg: string, titulo: string, sub: string, etiqueta: HTMLElement): HTMLElement {
  return el(
    "div",
    { classe: "postos-cartao-topo" },
    el("div", { classe: "postos-cartao-titulo" }, icone(svg), el("div", {}, el("h2", { texto: titulo }), el("p", { classe: "suave", texto: sub }))),
    etiqueta,
  );
}

function estat(itens: Array<[string, string, string?]>): HTMLElement {
  return el(
    "dl",
    { classe: "postos-mini-stats" },
    ...itens.map(([rotulo, valor, classe]) => el("div", {}, el("dt", { texto: rotulo }), el("dd", { classe: classe ?? "", texto: valor }))),
  );
}

function cartaoFotos(): HTMLElement {
  const salvo = lerSalvo<FotosSalvas>(CHAVE_FOTOS);
  const cartao = el("article", { classe: "painel postos-cartao" });
  if (!salvo) {
    cartao.append(
      topo(ICONE_CAMERA, "Fotos do AHAR", "Relatório fotográfico do acervo nos postos", el("span", { classe: "etiqueta", texto: "Nenhuma lista carregada" })),
      el("p", {
        classe: "postos-cartao-meta",
        texto: "Mostra quais postos enviaram as fotos do acervo e quais não enviaram, com o link da pasta de cada um no SharePoint.",
      }),
      el("div", { classe: "postos-cartao-acoes" }, el("a", { classe: "botao", texto: "Verificar fotos do AHAR", attrs: { href: "#/postos/fotos" } })),
    );
    return cartao;
  }
  const postos = salvo.resultado.postos;
  const conta = (s: SituacaoFotos) => postos.filter((p) => p.situacao === s).length;
  const conferir = conta("so_antigas") + conta("so_outros");
  const pendentes = postos.length - conta("enviou");
  const seg = (n: number, classe: string) => el("div", { classe: `fotos-seg ${classe}`, attrs: { style: `flex: ${n} 1 0` } });
  cartao.append(
    topo(ICONE_CAMERA, "Fotos do AHAR", "Relatório fotográfico do acervo nos postos", el("span", { classe: "etiqueta ok", texto: "Lista salva" })),
    el("p", { classe: "postos-cartao-meta" }, "Última lista: ", el("strong", { texto: salvo.arquivo }), ` · carregada em ${dataHora(salvo.carregadoEm)}`),
    el(
      "div",
      {
        classe: "fotos-barra-prop",
        attrs: { role: "img", "aria-label": `${conta("enviou")} enviaram, ${conferir} para conferir, ${conta("nao_enviou")} não enviaram` },
      },
      seg(conta("enviou"), "fotos-seg-ok"),
      seg(conta("so_antigas"), "fotos-seg-aviso"),
      seg(conta("so_outros"), "fotos-seg-ruim"),
      seg(conta("nao_enviou"), "fotos-seg-erro"),
    ),
    estat([
      ["Enviaram", formatarNumero(conta("enviou")), "postos-num-ok"],
      ["Conferir", formatarNumero(conferir), "postos-num-aviso"],
      ["Não enviaram", formatarNumero(conta("nao_enviou")), "postos-num-erro"],
      ["Total", formatarNumero(postos.length)],
    ]),
    el(
      "div",
      { classe: "postos-cartao-acoes" },
      el("a", { classe: "botao", texto: "Abrir lista de postos", attrs: { href: "#/postos/fotos?filtro=todos" } }),
      pendentes > 0
        ? el("a", { classe: "botao secundario", texto: `Ver pendentes (${formatarNumero(pendentes)})`, attrs: { href: "#/postos/fotos?filtro=pendentes" } })
        : null,
    ),
  );
  return cartao;
}

function cartaoConsolidar(): HTMLElement {
  const salvo = lerSalvo<ConsolidacaoSalva>(CHAVE_CONSOLIDAR);
  const cartao = el("article", { classe: "painel postos-cartao" });
  const titulo = "Consolidar inventários";
  const sub = "Reúne as planilhas dos postos num único Excel";
  if (!salvo) {
    cartao.append(
      topo(ICONE_GRADE, titulo, sub, el("span", { classe: "etiqueta", texto: "Ainda não utilizado" })),
      el("p", {
        classe: "postos-cartao-meta",
        texto: "Coleta as planilhas de inventário de todos os postos no SharePoint e gera uma tabela geral conferida, com opção de só ativos ou só acervo.",
      }),
      el("div", { classe: "postos-cartao-acoes" }, el("a", { classe: "botao", texto: "Iniciar consolidação", attrs: { href: "#/postos/consolidar" } })),
    );
    return cartao;
  }
  const r = salvo.resumo;
  const ok = r.falhas.length === 0;
  cartao.append(
    topo(ICONE_GRADE, titulo, sub, el("span", { classe: `etiqueta ${ok ? "ok" : "erro"}`, texto: ok ? "Conferência OK" : "Atenção na conferência" })),
    el("p", { classe: "postos-cartao-meta", texto: `Última consolidação em ${dataHora(salvo.geradoEm)} · ${salvo.arquivo}` }),
    el(
      "div",
      { classe: "postos-cartao-tags" },
      el("span", { classe: "etiqueta-fonte", texto: salvo.soAtivos ? "Só bens ativos" : "Ativos e baixados" }),
      el("span", { classe: "etiqueta-fonte", texto: salvo.soAcervo ? "Só acervo (123110406)" : "Todas as contas" }),
    ),
    estat([
      ["Postos", formatarNumero(r.postos)],
      ["Planilhas", formatarNumero(r.lidos)],
      ["Linhas", formatarNumero(r.tabelas.reduce((s, t) => s + t.linhas, 0))],
      ["Com erro", formatarNumero(r.erros), r.erros ? "postos-num-erro" : undefined],
    ]),
    el(
      "div",
      { classe: "postos-cartao-acoes" },
      el("a", { classe: "botao", texto: "Ver a lista do acervo", attrs: { href: "#/postos/acervo" } }),
      el("a", { classe: "botao secundario", texto: "Nova consolidação", attrs: { href: "#/postos/consolidar" } }),
    ),
  );
  return cartao;
}

export function renderizarPostos(container: HTMLElement, _ctx: ContextoApp): void {
  const prontos =
    Number(favoritoInstalado("fotos", enderecoFavoritoFotos())) + Number(favoritoInstalado("consolidar", enderecoFavorito()));
  container.append(
    cabecalhoPagina("Postos no exterior", {
      subtitulo: "Acompanhamento das embaixadas, consulados e escritórios: tudo processado neste navegador",
    }),
    abasPostos("visao"),
    avisoLocal(),
    el("div", { classe: "postos-grade" }, cartaoFotos(), cartaoConsolidar()),
    el(
      "p",
      { classe: "suave postos-rodape-fav" },
      `Favoritos do SharePoint: ${prontos} de 2 instalados neste navegador.`,
      prontos < 2 ? " As instruções aparecem dentro de cada tela." : "",
    ),
  );
}
