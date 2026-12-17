import type { TipoAlteracao } from "../../tipos.js";
import { exportarAlteracoes, listarAlteracoes } from "../api.js";
import {
  cabecalhoPagina,
  caixaAviso,
  criarPaginacao,
  el,
  envolverTabela,
  formatarData,
  limparElemento,
  tornarLinhaClicavel,
} from "../dom.js";
import { exportarXlsx } from "../exportacao-navegador.js";
import { linkAlteracoes, linkPatrimonio } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

export interface FiltroInicialAlteracoes {
  fonte?: string;
  tipo?: string;
  coleta?: number;
  pagina?: number;
}

export async function renderizarAlteracoes(
  container: HTMLElement,
  ctx: ContextoApp,
  inicial: FiltroInicialAlteracoes = {},
): Promise<void> {
  container.appendChild(
    cabecalhoPagina("Alterações entre coletas", {
      subtitulo: "Registro de inclusões, retiradas e mudanças de campos entre publicações",
    }),
  );

  const selFonte = el("select") as HTMLSelectElement;
  selFonte.appendChild(el("option", { texto: "Todas as planilhas", attrs: { value: "" } }));
  for (const f of ctx.estado.fontes) {
    const opt = el("option", { texto: f.nome, attrs: { value: f.id } }) as HTMLOptionElement;
    if (f.id === inicial.fonte) opt.selected = true;
    selFonte.appendChild(opt);
  }

  const selTipo = el(
    "select",
    {},
    el("option", { texto: "Todos os tipos", attrs: { value: "" } }),
    el("option", { texto: "Incluídos", attrs: { value: "incluido" } }),
    el("option", { texto: "Retirados", attrs: { value: "removido" } }),
    el("option", { texto: "Alterados", attrs: { value: "alterado" } }),
  ) as HTMLSelectElement;
  if (inicial.tipo) selTipo.value = inicial.tipo;

  let coletaId: number | null = inicial.coleta ?? null;
  let paginaAtual = inicial.pagina ?? 1;

  const badgeColeta = el("span");
  function atualizarBadgeColeta(): void {
    limparElemento(badgeColeta);
    if (coletaId) {
      const pilula = el("span", { classe: "pilula-filtro" });
      pilula.appendChild(document.createTextNode(`Coleta #${coletaId}`));
      const linkTodas = el("a", {
        texto: "× limpar",
        attrs: { href: linkAlteracoes({ fonte: selFonte.value, tipo: selTipo.value }) },
      });
      linkTodas.addEventListener("click", (e) => {
        e.preventDefault();
        coletaId = null;
        paginaAtual = 1;
        atualizarBadgeColeta();
        void carregar();
      });
      pilula.appendChild(linkTodas);
      badgeColeta.appendChild(pilula);
    }
  }
  atualizarBadgeColeta();

  const form = el(
    "form",
    { classe: "barra-filtros" },
    el("label", {}, "Planilha", selFonte),
    el("label", {}, "Tipo", selTipo),
    badgeColeta,
    el("button", { texto: "Filtrar", attrs: { type: "submit" } }),
  );
  container.appendChild(form);

  const areaResultado = el("div");
  container.appendChild(areaResultado);

  async function exportarTodas(): Promise<void> {
    const resp = await exportarAlteracoes({
      fonte: selFonte.value || undefined,
      tipo: (selTipo.value as TipoAlteracao | "") || undefined,
      coleta: coletaId,
    });
    if (resp.truncado) {
      areaResultado.insertBefore(
        caixaAviso("A exportação foi limitada aos 20.000 registros mais recentes; use os filtros para restringir."),
        areaResultado.firstChild,
      );
    }
    await exportarXlsx(
      "alteracoes.xlsx",
      ["Coleta", "Planilha", "Patrimônio", "Tipo", "Coluna", "Antes", "Depois"],
      resp.alteracoes.map((r) => [
        formatarData(r.concluidaEm ?? r.criadaEm),
        ctx.nomesFontes.get(r.fonte) ?? r.fonte,
        r.chave,
        r.tipo,
        r.campo ?? "",
        r.antes ?? "",
        r.depois ?? "",
      ]),
    );
  }

  async function carregar(): Promise<void> {
    limparElemento(areaResultado);
    areaResultado.appendChild(el("p", { classe: "suave", texto: "Carregando alterações…" }));
    try {
      const resp = await listarAlteracoes({
        fonte: selFonte.value || undefined,
        tipo: (selTipo.value as TipoAlteracao | "") || undefined,
        coleta: coletaId,
        pagina: paginaAtual,
      });
      limparElemento(areaResultado);
      paginaAtual = resp.pagina;

      areaResultado.appendChild(
        criarPaginacao({
          pagina: resp.pagina,
          totalPaginas: resp.totalPaginas,
          total: resp.total,
          aoMudarPagina: (p) => {
            paginaAtual = p;
            void carregar();
          },
          aoExportar: () => void exportarTodas(),
        }),
      );

      const thead = el(
        "thead",
        {},
        el(
          "tr",
          {},
          el("th", { texto: "Coleta" }),
          el("th", { texto: "Planilha" }),
          el("th", { texto: "Patrimônio" }),
          el("th", { texto: "Tipo" }),
          el("th", { texto: "Coluna" }),
          el("th", { texto: "Antes → depois" }),
        ),
      );
      const tbody = el("tbody");

      if (resp.alteracoes.length === 0) {
        tbody.appendChild(
          el(
            "tr",
            {},
            el("td", {
              classe: "suave",
              texto: "Nenhuma alteração registrada.",
              attrs: { colspan: "6" },
            }),
          ),
        );
      } else {
        for (const r of resp.alteracoes) {
          const celDiff = el("td");
          if (r.tipo === "alterado") {
            celDiff.appendChild(el("del", { texto: r.antes ?? "" }));
            celDiff.appendChild(document.createTextNode(" → "));
            celDiff.appendChild(el("ins", { texto: r.depois ?? "" }));
          }
          const href = linkPatrimonio(r.busca);
          tbody.appendChild(
            tornarLinhaClicavel(
              el(
                "tr",
                {},
                el("td", { classe: "cel-data", texto: formatarData(r.concluidaEm ?? r.criadaEm) }),
                el(
                  "td",
                  {},
                  el("span", {
                    classe: "etiqueta-fonte",
                    texto: ctx.nomesFontes.get(r.fonte) ?? r.fonte,
                  }),
                ),
                el(
                  "td",
                  {},
                  el("a", {
                    classe: "mono",
                    texto: r.chave,
                    attrs: { href },
                  }),
                ),
                el("td", {}, el("span", { classe: `etiqueta ${r.tipo}`, texto: r.tipo })),
                el("td", { texto: r.campo ?? "" }),
                celDiff,
              ),
              href,
            ),
          );
        }
      }

      areaResultado.appendChild(envolverTabela(el("table", {}, thead, tbody)));
    } catch (erro) {
      limparElemento(areaResultado);
      ctx.tratarErro(erro, areaResultado);
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    paginaAtual = 1;
    void carregar();
  });

  await carregar();
}
