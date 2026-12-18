import type { BemCadastro } from "../../tipos.js";
import { listarCadastro, obterResumoCadastro, type FiltroCadastro } from "../api.js";
import {
  cabecalhoPagina,
  caixaAviso,
  criarPaginacao,
  el,
  etiquetaSituacao,
  envolverTabela,
  formatarData,
  formatarNumero,
  tornarLinhaClicavel,
} from "../dom.js";
import { linkBem, linkCadastro } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

const FILTROS = {
  "": "Todos",
  acervo: "Acervo",
  acervo_sem_complemento: "Acervo sem complemento",
  ausentes: "Ausentes na última carga",
  vagos: "Números vagos",
};

export function faixaIndicadores(indicadores: ReadonlyArray<readonly [string, number | string]>): HTMLElement {
  return el("div", { classe: "faixa-kpis" }, ...indicadores.map(([rotulo, valor]) =>
    el("div", { classe: "kpi-item" },
      el("div", { classe: "kpi-rotulo", texto: rotulo }),
      el("div", {
        classe: typeof valor === "number" ? "kpi-valor" : "kpi-valor kpi-valor-texto",
        texto: typeof valor === "number" ? formatarNumero(valor) : valor,
      }),
    ),
  ));
}

export function selosBem(bem: BemCadastro): HTMLElement {
  return el(
    "div", { classe: "selos-bem" },
    bem.acervo && el("span", { classe: "etiqueta incluido", texto: "Acervo" }),
    !bem.presente && el("span", { classe: "etiqueta pendente", texto: "Ausente" }),
  );
}

function tabelaCadastro(bens: BemCadastro[], vagos: boolean): HTMLElement {
  const titulos = ["Número", "Descrição", "Localização", "Unidade", "Situação", "Conta", "Selos"];
  const thead = el("thead", {}, el("tr", {}, ...titulos.map((texto) => el("th", { texto }))));
  const tbody = el("tbody");
  for (const bem of bens) {
    const { descricao, localizacao, unidade, situacao } = bem.campos;
    const href = linkBem(bem.numero);
    tbody.appendChild(tornarLinhaClicavel(el("tr", {},
      el("th", { attrs: { scope: "row" } }, el("a", { classe: "mono", texto: bem.numero, attrs: { href } })),
      el("td", { classe: "cel-desc", texto: vagos ? "Número vago" : descricao || "—" }),
      el("td", { texto: localizacao || "—" }),
      el("td", { texto: unidade || "—" }),
      el("td", {}, situacao ? etiquetaSituacao(situacao) : "—"),
      el("td", { classe: "mono", texto: bem.conta || "—" }),
      el("td", {}, !vagos && selosBem(bem)),
    ), href));
  }
  return envolverTabela(el("table", {}, thead, tbody));
}

export async function renderizarCadastro(container: HTMLElement, ctx: ContextoApp, inicial: FiltroCadastro): Promise<void> {
  container.appendChild(cabecalhoPagina("Cadastro", {
    acoes: [el("a", { classe: "botao compacto", texto: "Simular carga", attrs: { href: "#/carga" } })],
  }));

  const resumo = el("div", {}, el("p", { classe: "suave", texto: "Carregando resumo…" }));
  const busca = el("input", { attrs: { type: "search", placeholder: "Número, descrição ou localização" } });
  busca.value = inicial.q ?? "";
  const select = el("select", {}, ...Object.entries(FILTROS).map(([value, texto]) =>
    el("option", { texto, attrs: { value } }),
  ));
  select.value = Object.hasOwn(FILTROS, inicial.filtro ?? "") ? inicial.filtro ?? "" : "";
  const aplicado = { q: busca.value, filtro: select.value, pagina: inicial.pagina };
  const form = el("form", { classe: "barra-filtros", attrs: { role: "search" } },
    el("label", { classe: "campo-crescer" }, "Busca", busca),
    el("label", {}, "Filtro", select),
    el("button", { texto: "Filtrar", attrs: { type: "submit" } }),
  );
  form.addEventListener("submit", (evento) => {
    evento.preventDefault();
    ctx.irPara(linkCadastro({ q: busca.value.trim(), filtro: select.value }));
  });

  const resultado = el("div", {}, el("p", { classe: "suave", texto: "Carregando cadastro…" }));
  container.appendChild(el("div", {}, resumo, form, resultado));

  await Promise.all([
    obterResumoCadastro().then((dados) => {
      resumo.replaceChildren(faixaIndicadores([
        ["Bens", dados.bens],
        ["Acervo", dados.acervo],
        ["Presentes", dados.presentes],
        ["Ausentes", dados.ausentes],
        ["Números vagos", dados.vagos],
        ["Ocorrências da última carga", dados.ocorrencias],
        ["Última carga", dados.ultimaCarga ? formatarData(dados.ultimaCarga.concluidaEm) : "Nenhuma carga"],
      ]));
    }).catch((erro: unknown) => {
      resumo.replaceChildren();
      if (resumo.isConnected) ctx.tratarErro(erro, resumo);
    }),
    listarCadastro(aplicado).then((dados) => {
      if (dados.bens.length === 0) {
        resultado.replaceChildren(caixaAviso("Nenhum registro encontrado."));
        return;
      }
      resultado.replaceChildren(
        criarPaginacao({
          ...dados,
          aoMudarPagina: (pagina) => ctx.irPara(linkCadastro({ ...aplicado, pagina })),
        }),
        tabelaCadastro(dados.bens, aplicado.filtro === "vagos"),
      );
    }).catch((erro: unknown) => {
      resultado.replaceChildren();
      if (resultado.isConnected) ctx.tratarErro(erro, resultado);
    }),
  ]);
}
