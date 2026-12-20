import { buscar, contarBens, valoresDistintos, type CampoFiltro } from "../../nucleo/consulta.js";
import {
  cabecalhoPagina,
  caixaAviso,
  criarPaginacao,
  el,
  envolverTabela,
  etiquetaSituacao,
  formatarData,
  formatarNumero,
  limparElemento,
  tornarLinhaClicavel,
} from "../dom.js";
import { exportarXlsx } from "../exportacao-navegador.js";
import { linkPatrimonio } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

const POR_PAGINA = 50;

export function renderizarBuscar(
  container: HTMLElement,
  ctx: ContextoApp,
  textoInicial?: string,
): void {
  // O mesmo bem pode estar em mais de uma planilha (a da CGPH é parte da CPAT): conta uma vez.
  const totalGeral = contarBens(ctx.retratos.indice);

  container.appendChild(
    cabecalhoPagina("Buscar patrimônio", {
      subtitulo:
        ctx.estado.fontes.length > 0
          ? `${formatarNumero(totalGeral)} bens em ${ctx.estado.fontes.length} ${ctx.estado.fontes.length === 1 ? "planilha" : "planilhas"} (o bem que está em mais de uma conta uma vez) · desconsidera acentos, usa aspas para busca exata`
          : "Pesquisa unificada em todas as colunas das planilhas coletadas",
    }),
  );

  if (ctx.estado.fontes.length === 0) {
    container.appendChild(
      caixaAviso("Nenhuma planilha configurada. Acesse Planilhas para cadastrar uma fonte."),
    );
  }

  let textoAtual = textoInicial ?? "";
  let fonteAtual = "";
  let paginaAtual = 1;

  const chipsPorFonte = new Map<string, HTMLButtonElement>();
  const faixaFontes = el("div", { classe: "faixa-fontes" });

  function sincronizarChips(): void {
    for (const [id, btn] of chipsPorFonte) {
      btn.classList.toggle("ativo", id === fonteAtual);
    }
  }

  if (ctx.estado.fontes.length > 0) {
    const chipTodas = el(
      "button",
      {
        classe: "chip-fonte ativo",
        attrs: { type: "button" },
      },
      el("span", { texto: "Todas" }),
      el("span", { classe: "chip-contagem", texto: formatarNumero(totalGeral) }),
    ) as HTMLButtonElement;
    chipTodas.addEventListener("click", () => {
      fonteAtual = "";
      selectFonte.value = "";
      paginaAtual = 1;
      sincronizarChips();
      atualizarResultados();
    });
    chipsPorFonte.set("", chipTodas);
    faixaFontes.appendChild(chipTodas);

    for (const fonte of ctx.estado.fontes) {
      const temColeta = fonte.atual !== null;
      const chip = el(
        "button",
        {
          classe: "chip-fonte",
          attrs: {
            type: "button",
            title: temColeta
              ? `Última coleta: ${formatarData(fonte.atual!.concluidaEm ?? fonte.atual!.criadaEm)}`
              : "Nunca coletada",
          },
        },
        el("span", { classe: temColeta ? "chip-ponto" : "chip-ponto sem-coleta" }),
        el("span", { texto: fonte.nome }),
        el("span", {
          classe: "chip-contagem",
          texto: temColeta ? formatarNumero(fonte.atual!.linhas) : "0",
        }),
        temColeta
          ? el("span", {
              classe: "chip-data",
              texto: formatarData(fonte.atual!.concluidaEm ?? fonte.atual!.criadaEm),
            })
          : el("span", { classe: "chip-data", texto: "sem coleta" }),
      ) as HTMLButtonElement;
      chip.addEventListener("click", () => {
        fonteAtual = fonte.id;
        selectFonte.value = fonte.id;
        paginaAtual = 1;
        sincronizarChips();
        atualizarResultados();
      });
      chipsPorFonte.set(fonte.id, chip);
      faixaFontes.appendChild(chip);
    }
    container.appendChild(faixaFontes);
  }

  const inputBusca = el("input", {
    attrs: {
      type: "search",
      placeholder: 'Número, descrição, local, unidade… ex.: 123456 · cadeira anexo · "sala 301"',
      autofocus: "autofocus",
    },
  }) as HTMLInputElement;
  inputBusca.value = textoAtual;

  const selectFonte = el("select") as HTMLSelectElement;
  selectFonte.appendChild(el("option", { texto: "Todas as planilhas", attrs: { value: "" } }));
  for (const f of ctx.estado.fontes) {
    selectFonte.appendChild(el("option", { texto: f.nome, attrs: { value: f.id } }));
  }

  // Filtros por campo: localização e unidade por trecho (com sugestões), situação por valor.
  const idx = ctx.retratos.indice;
  function campoTexto(campo: CampoFiltro, placeholder: string): HTMLInputElement {
    const lista = el("datalist", { attrs: { id: `sugestoes-${campo}` } });
    for (const valor of valoresDistintos(idx, campo).slice(0, 500)) {
      lista.appendChild(el("option", { attrs: { value: valor } }));
    }
    container.appendChild(lista);
    return el("input", {
      attrs: { type: "search", placeholder, list: `sugestoes-${campo}` },
    }) as HTMLInputElement;
  }
  const inputLocal = campoTexto("localizacao", "ex.: AN1-804, anexo");
  const inputUnidade = campoTexto("unidade", "ex.: CGPH, CONJUR");
  const selectSituacao = el("select") as HTMLSelectElement;
  selectSituacao.appendChild(el("option", { texto: "Todas", attrs: { value: "" } }));
  for (const valor of valoresDistintos(idx, "situacao")) {
    selectSituacao.appendChild(el("option", { texto: valor, attrs: { value: valor } }));
  }
  const btnLimpar = el("button", {
    classe: "secundario",
    texto: "Limpar filtros",
    attrs: { type: "button" },
  }) as HTMLButtonElement;

  function filtrosCampos(): Partial<Record<CampoFiltro, string>> {
    return {
      localizacao: inputLocal.value,
      unidade: inputUnidade.value,
      situacao: selectSituacao.value,
    };
  }

  const form = el(
    "form",
    { classe: "barra-filtros" },
    el("label", { classe: "campo-crescer" }, "Pesquisar", inputBusca),
    el("label", {}, "Planilha", selectFonte),
    el("button", { texto: "Buscar", attrs: { type: "submit" } }),
  );
  container.appendChild(form);
  const formCampos = el(
    "form",
    { classe: "barra-filtros barra-filtros-campos" },
    el("label", {}, "Localização", inputLocal),
    el("label", {}, "Unidade", inputUnidade),
    el("label", {}, "Situação", selectSituacao),
    btnLimpar,
  );
  container.appendChild(formCampos);

  const areaResultado = el("div");
  container.appendChild(areaResultado);

  function atualizarResultados(): void {
    limparElemento(areaResultado);
    const resultado = buscar(ctx.retratos.indice, textoAtual, {
      fonte: fonteAtual || undefined,
      campos: filtrosCampos(),
      pagina: paginaAtual,
      porPagina: POR_PAGINA,
    });
    paginaAtual = resultado.pagina;

    const exportar = async () => {
      const todos = buscar(ctx.retratos.indice, textoAtual, {
        fonte: fonteAtual || undefined,
        campos: filtrosCampos(),
        pagina: 1,
        porPagina: Math.max(1, resultado.total),
      });
      await exportarXlsx(
        "busca.xlsx",
        ["Patrimônio", "Planilha", "Descrição", "Localização", "Unidade", "Situação"],
        todos.itens.map(({ fonte, item, tambemEm }) => [
          item.patrimonio,
          [fonte, ...(tambemEm ?? [])].map((f) => ctx.nomesFontes.get(f) ?? f).join(" · "),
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

    const thead = el(
      "thead",
      {},
      el(
        "tr",
        {},
        el("th", { texto: "Patrimônio" }),
        el("th", { texto: "Planilha" }),
        el("th", { texto: "Descrição" }),
        el("th", { texto: "Localização" }),
        el("th", { texto: "Unidade" }),
        el("th", { texto: "Situação" }),
      ),
    );

    const tbody = el("tbody");
    if (resultado.itens.length === 0) {
      tbody.appendChild(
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
      for (const { fonte, item, tambemEm } of resultado.itens) {
        const href = linkPatrimonio(item.busca);
        const link = el("a", {
          classe: "mono",
          texto: item.patrimonio,
          attrs: { href },
        });
        tbody.appendChild(
          tornarLinhaClicavel(
            el(
              "tr",
              {},
              el("td", {}, link),
              el(
                "td",
                {},
                ...[fonte, ...(tambemEm ?? [])].map((f) =>
                  el("span", {
                    classe: "etiqueta-fonte",
                    texto: ctx.nomesFontes.get(f) ?? f,
                    attrs: f === fonte && tambemEm ? { title: "Os dados mostrados são desta planilha" } : {},
                  }),
                ),
              ),
              el("td", { classe: "cel-desc", texto: item.campos.descricao ?? "" }),
              el("td", { texto: item.campos.localizacao ?? "" }),
              el("td", { texto: item.campos.unidade ?? "" }),
              el("td", {}, item.campos.situacao ? etiquetaSituacao(item.campos.situacao) : ""),
            ),
            href,
          ),
        );
      }
    }

    areaResultado.appendChild(envolverTabela(el("table", {}, thead, tbody)));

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

  selectFonte.addEventListener("change", () => {
    fonteAtual = selectFonte.value;
    paginaAtual = 1;
    sincronizarChips();
    atualizarResultados();
  });

  let timerCampos: number | null = null;
  function aplicarCampos(): void {
    if (timerCampos !== null) window.clearTimeout(timerCampos);
    timerCampos = window.setTimeout(() => {
      timerCampos = null;
      paginaAtual = 1;
      atualizarResultados();
    }, 200);
  }
  inputLocal.addEventListener("input", aplicarCampos);
  inputUnidade.addEventListener("input", aplicarCampos);
  selectSituacao.addEventListener("change", aplicarCampos);
  formCampos.addEventListener("submit", (e) => {
    e.preventDefault();
    aplicarCampos();
  });
  btnLimpar.addEventListener("click", () => {
    inputLocal.value = "";
    inputUnidade.value = "";
    selectSituacao.value = "";
    aplicarCampos();
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    textoAtual = inputBusca.value;
    fonteAtual = selectFonte.value;
    paginaAtual = 1;
    sincronizarChips();
    atualizarResultados();
  });

  atualizarResultados();
}
