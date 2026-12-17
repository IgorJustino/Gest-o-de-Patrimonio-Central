import type { TipoAlteracao } from "../../tipos.js";
import { listarAlteracoes, type AlteracaoConsulta } from "../api.js";
import {
  criarPaginacao,
  el,
  formatarData,
  limparElemento,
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
  container.appendChild(el("h1", { texto: "Alterações entre coletas" }));

  const selFonte = el("select") as HTMLSelectElement;
  selFonte.appendChild(el("option", { texto: "Todas", attrs: { value: "" } }));
  for (const f of ctx.estado.fontes) {
    const opt = el("option", { texto: f.nome, attrs: { value: f.id } }) as HTMLOptionElement;
    if (f.id === inicial.fonte) opt.selected = true;
    selFonte.appendChild(opt);
  }

  const selTipo = el(
    "select",
    {},
    el("option", { texto: "Todos", attrs: { value: "" } }),
    el("option", { texto: "Incluídos", attrs: { value: "incluido" } }),
    el("option", { texto: "Retirados", attrs: { value: "removido" } }),
    el("option", { texto: "Alterados", attrs: { value: "alterado" } }),
  ) as HTMLSelectElement;
  if (inicial.tipo) selTipo.value = inicial.tipo;

  let coletaId: number | null = inicial.coleta ?? null;
  let paginaAtual = inicial.pagina ?? 1;

  const badgeColeta = el("span", { classe: "suave" });
  function atualizarBadgeColeta(): void {
    limparElemento(badgeColeta);
    if (coletaId) {
      badgeColeta.appendChild(document.createTextNode(`Coleta nº ${coletaId} · `));
      const linkTodas = el("a", {
        texto: "ver todas",
        attrs: { href: linkAlteracoes({ fonte: selFonte.value, tipo: selTipo.value }) },
      });
      linkTodas.addEventListener("click", (e) => {
        e.preventDefault();
        coletaId = null;
        paginaAtual = 1;
        atualizarBadgeColeta();
        void carregar();
      });
      badgeColeta.appendChild(linkTodas);
    }
  }
  atualizarBadgeColeta();

  const form = el(
    "form",
    { classe: "linha" },
    el("label", {}, "Planilha", selFonte),
    el("label", {}, "Tipo", selTipo),
    badgeColeta,
    el("button", { texto: "Filtrar", attrs: { type: "submit" } }),
  );
  container.appendChild(form);

  const areaResultado = el("div");
  container.appendChild(areaResultado);

  async function exportarTodas(): Promise<void> {
    const todas: AlteracaoConsulta[] = [];
    const primeira = await listarAlteracoes({
      fonte: selFonte.value || undefined,
      tipo: (selTipo.value as TipoAlteracao | "") || undefined,
      coleta: coletaId,
      pagina: 1,
    });
    todas.push(...primeira.alteracoes);
    for (let p = 2; p <= primeira.totalPaginas; p++) {
      const resp = await listarAlteracoes({
        fonte: selFonte.value || undefined,
        tipo: (selTipo.value as TipoAlteracao | "") || undefined,
        coleta: coletaId,
        pagina: p,
      });
      todas.push(...resp.alteracoes);
    }
    await exportarXlsx(
      "alteracoes.xlsx",
      ["Coleta", "Planilha", "Patrimônio", "Tipo", "Coluna", "Antes", "Depois"],
      todas.map((r) => [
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

      const tabela = el(
        "table",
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

      if (resp.alteracoes.length === 0) {
        tabela.appendChild(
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
          tabela.appendChild(
            el(
              "tr",
              {},
              el("td", { texto: formatarData(r.concluidaEm ?? r.criadaEm) }),
              el("td", { texto: ctx.nomesFontes.get(r.fonte) ?? r.fonte }),
              el(
                "td",
                {},
                el("a", { texto: r.chave, attrs: { href: linkPatrimonio(r.busca) } }),
              ),
              el("td", { classe: r.tipo, texto: r.tipo }),
              el("td", { texto: r.campo ?? "" }),
              celDiff,
            ),
          );
        }
      }

      areaResultado.appendChild(tabela);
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
