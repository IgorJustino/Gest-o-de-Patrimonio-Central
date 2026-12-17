import { buscar } from "../../nucleo/consulta.js";
import {
  caixaAviso,
  criarPaginacao,
  el,
  etiquetaSituacao,
  formatarData,
  formatarNumero,
  limparElemento,
} from "../dom.js";
import { exportarXlsx } from "../exportacao-navegador.js";
import { linkPatrimonio } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

const POR_PAGINA = 50;

export function renderizarBuscar(container: HTMLElement, ctx: ContextoApp): void {
  const cartoes = el("div", { classe: "cartoes" });
  for (const fonte of ctx.estado.fontes) {
    const cartao = el("div", { classe: "cartao" });
    cartao.appendChild(el("div", { classe: "suave", texto: fonte.nome }));
    cartao.appendChild(
      el("div", {
        classe: "valor",
        texto: fonte.atual ? formatarNumero(fonte.atual.linhas) : "0",
      }),
    );
    const rodape = el("div", { classe: "suave" });
    if (fonte.atual) {
      rodape.appendChild(el("span", { classe: "etiqueta ok", texto: "ok" }));
      rodape.appendChild(
        document.createTextNode(
          ` ${formatarData(fonte.atual.concluidaEm ?? fonte.atual.criadaEm)}`,
        ),
      );
    } else {
      rodape.textContent = "nunca coletada";
    }
    cartao.appendChild(rodape);
    cartoes.appendChild(cartao);
  }
  container.appendChild(cartoes);

  if (ctx.estado.fontes.length === 0) {
    container.appendChild(
      caixaAviso("Nenhuma planilha configurada. Acesse Planilhas para cadastrar uma fonte."),
    );
  }

  let textoAtual = "";
  let fonteAtual = "";
  let paginaAtual = 1;

  const inputBusca = el("input", {
    attrs: {
      type: "search",
      placeholder: 'ex.: 123456 · cadeira anexo · "sala 301"',
      autofocus: "autofocus",
    },
  }) as HTMLInputElement;

  const selectFonte = el("select") as HTMLSelectElement;
  selectFonte.appendChild(el("option", { texto: "Todas", attrs: { value: "" } }));
  for (const f of ctx.estado.fontes) {
    selectFonte.appendChild(el("option", { texto: f.nome, attrs: { value: f.id } }));
  }

  const form = el(
    "form",
    { classe: "linha" },
    el("label", {}, "Buscar (número, descrição, local, unidade…)", inputBusca),
    el("label", {}, "Planilha", selectFonte),
    el("button", { texto: "Buscar", attrs: { type: "submit" } }),
  );

  container.appendChild(form);
  container.appendChild(
    el("p", {
      classe: "suave",
      texto:
        "A busca desconsidera acentos e maiúsculas e procura em todas as colunas. " +
        "Vários termos são combinados (todos devem aparecer); use aspas para expressões exatas.",
    }),
  );

  const areaResultado = el("div");
  container.appendChild(areaResultado);

  function atualizarResultados(): void {
    limparElemento(areaResultado);
    const resultado = buscar(ctx.retratos.indice, textoAtual, {
      fonte: fonteAtual || undefined,
      pagina: paginaAtual,
      porPagina: POR_PAGINA,
    });
    paginaAtual = resultado.pagina;

    const exportar = async () => {
      const todos = buscar(ctx.retratos.indice, textoAtual, {
        fonte: fonteAtual || undefined,
        pagina: 1,
        porPagina: Math.max(1, resultado.total),
      });
      await exportarXlsx(
        "busca.xlsx",
        ["Patrimônio", "Planilha", "Descrição", "Localização", "Unidade", "Situação"],
        todos.itens.map(({ fonte, item }) => [
          item.patrimonio,
          ctx.nomesFontes.get(fonte) ?? fonte,
          item.campos.descricao ?? "",
          item.campos.localizacao ?? "",
          item.campos.unidade ?? "",
          item.campos.situacao ?? "",
        ]),
      );
    };

    areaResultado.appendChild(
      criarPaginacao({
        pagina: resultado.pagina,
        totalPaginas: resultado.totalPaginas,
        total: resultado.total,
        aoMudarPagina: (p) => {
          paginaAtual = p;
          atualizarResultados();
        },
        aoExportar: exportar,
      }),
    );

    const tabela = el("table");
    const cabecalho = el(
      "tr",
      {},
      el("th", { texto: "Patrimônio" }),
      el("th", { texto: "Planilha" }),
      el("th", { texto: "Descrição" }),
      el("th", { texto: "Localização" }),
      el("th", { texto: "Unidade" }),
      el("th", { texto: "Situação" }),
    );
    tabela.appendChild(cabecalho);

    if (resultado.itens.length === 0) {
      tabela.appendChild(
        el(
          "tr",
          {},
          el("td", {
            classe: "suave",
            texto: "Nenhum item encontrado.",
            attrs: { colspan: "6" },
          }),
        ),
      );
    } else {
      for (const { fonte, item } of resultado.itens) {
        const link = el("a", {
          texto: item.patrimonio,
          attrs: { href: linkPatrimonio(item.busca) },
        });
        tabela.appendChild(
          el(
            "tr",
            {},
            el("td", {}, link),
            el("td", { texto: ctx.nomesFontes.get(fonte) ?? fonte }),
            el("td", { texto: item.campos.descricao ?? "" }),
            el("td", { texto: item.campos.localizacao ?? "" }),
            el("td", { texto: item.campos.unidade ?? "" }),
            el("td", {}, item.campos.situacao ? etiquetaSituacao(item.campos.situacao) : ""),
          ),
        );
      }
    }

    areaResultado.appendChild(tabela);

    if (resultado.totalPaginas > 1) {
      areaResultado.appendChild(
        criarPaginacao({
          pagina: resultado.pagina,
          totalPaginas: resultado.totalPaginas,
          total: resultado.total,
          aoMudarPagina: (p) => {
            paginaAtual = p;
            atualizarResultados();
          },
          aoExportar: exportar,
        }),
      );
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    textoAtual = inputBusca.value;
    fonteAtual = selectFonte.value;
    paginaAtual = 1;
    atualizarResultados();
  });

  atualizarResultados();
}
