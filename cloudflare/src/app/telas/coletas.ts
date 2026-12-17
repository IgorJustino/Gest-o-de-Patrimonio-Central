import { listarColetas } from "../api.js";
import {
  criarPaginacao,
  el,
  formatarData,
  formatarNumero,
  limparElemento,
} from "../dom.js";
import { linkAlteracoes } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

const POR_PAGINA = 50;

export async function renderizarColetas(container: HTMLElement, ctx: ContextoApp): Promise<void> {
  container.appendChild(el("h1", { texto: "Coletas" }));

  container.appendChild(el("h2", { texto: "Planilhas configuradas" }));
  const tabFontes = el(
    "table",
    {},
    el(
      "tr",
      {},
      el("th", { texto: "Planilha" }),
      el("th", { classe: "num", texto: "Itens" }),
      el("th", { texto: "Última coleta com dados" }),
    ),
  );
  for (const f of ctx.estado.fontes) {
    tabFontes.appendChild(
      el(
        "tr",
        {},
        el("td", {}, `${f.nome} `, el("span", { classe: "suave", texto: `(${f.id})` })),
        el("td", { classe: "num", texto: f.atual ? formatarNumero(f.atual.linhas) : "0" }),
        el("td", {
          texto: f.atual ? formatarData(f.atual.concluidaEm ?? f.atual.criadaEm) : "—",
        }),
      ),
    );
  }
  container.appendChild(tabFontes);

  container.appendChild(el("h2", { texto: "Histórico" }));

  const selFonte = el("select") as HTMLSelectElement;
  selFonte.appendChild(el("option", { texto: "Todas", attrs: { value: "" } }));
  for (const f of ctx.estado.fontes) {
    selFonte.appendChild(el("option", { texto: f.nome, attrs: { value: f.id } }));
  }

  const form = el(
    "form",
    { classe: "linha" },
    el("label", {}, "Planilha", selFonte),
    el("button", { texto: "Filtrar", attrs: { type: "submit" } }),
  );
  container.appendChild(form);

  const areaHist = el("div");
  container.appendChild(areaHist);

  let paginaAtual = 1;

  async function carregar(): Promise<void> {
    limparElemento(areaHist);
    areaHist.appendChild(el("p", { classe: "suave", texto: "Carregando coletas…" }));
    try {
      const { coletas } = await listarColetas(selFonte.value, 200);

      function desenharPagina(): void {
        limparElemento(areaHist);
        const total = coletas.length;
        const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
        paginaAtual = Math.min(Math.max(1, paginaAtual), totalPaginas);
        const fatia = coletas.slice(
          (paginaAtual - 1) * POR_PAGINA,
          paginaAtual * POR_PAGINA,
        );

        if (total > 0) {
          areaHist.appendChild(
            criarPaginacao({
              pagina: paginaAtual,
              totalPaginas,
              total,
              aoMudarPagina: (p) => {
                paginaAtual = p;
                desenharPagina();
              },
            }),
          );
        }

        const tab = el(
          "table",
          {},
          el(
            "tr",
            {},
            el("th", { texto: "Data" }),
            el("th", { texto: "Planilha" }),
            el("th", { texto: "Arquivo" }),
            el("th", { texto: "Situação" }),
            el("th", { classe: "num", texto: "Itens" }),
            el("th", { classe: "num", texto: "Incluídos" }),
            el("th", { classe: "num", texto: "Retirados" }),
            el("th", { classe: "num", texto: "Alterados" }),
            el("th", { texto: "Observações" }),
          ),
        );

        if (fatia.length === 0) {
          tab.appendChild(
            el(
              "tr",
              {},
              el("td", {
                classe: "suave",
                texto: "Nenhuma coleta realizada.",
                attrs: { colspan: "9" },
              }),
            ),
          );
        } else {
          for (const c of fatia) {
            const temLinks =
              c.situacao === "ok" && (c.incluidos > 0 || c.removidos > 0 || c.alterados > 0);
            const celInc = temLinks
              ? el(
                  "td",
                  { classe: "num" },
                  el("a", {
                    texto: String(c.incluidos),
                    attrs: { href: linkAlteracoes({ coleta: c.id, tipo: "incluido" }) },
                  }),
                )
              : el("td", { classe: "num", texto: String(c.incluidos) });

            const celRem = temLinks
              ? el(
                  "td",
                  { classe: "num" },
                  el("a", {
                    texto: String(c.removidos),
                    attrs: { href: linkAlteracoes({ coleta: c.id, tipo: "removido" }) },
                  }),
                )
              : el("td", { classe: "num", texto: String(c.removidos) });

            const celAlt = temLinks
              ? el(
                  "td",
                  { classe: "num" },
                  el("a", {
                    texto: String(c.alterados),
                    attrs: { href: linkAlteracoes({ coleta: c.id, tipo: "alterado" }) },
                  }),
                )
              : el("td", { classe: "num", texto: String(c.alterados) });

            tab.appendChild(
              el(
                "tr",
                {},
                el("td", { texto: formatarData(c.concluidaEm ?? c.criadaEm) }),
                el("td", { texto: ctx.nomesFontes.get(c.fonte) ?? c.fonte }),
                el("td", { classe: "suave", texto: c.arquivoNome }),
                el("td", {}, el("span", { classe: `etiqueta ${c.situacao}`, texto: c.situacao })),
                el("td", { classe: "num", texto: formatarNumero(c.linhas) }),
                celInc,
                celRem,
                celAlt,
                el("td", {}, el("pre", { classe: "mensagem", texto: c.avisos })),
              ),
            );
          }
        }
        areaHist.appendChild(tab);
      }

      desenharPagina();
    } catch (erro) {
      limparElemento(areaHist);
      ctx.tratarErro(erro, areaHist);
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    paginaAtual = 1;
    void carregar();
  });

  await carregar();
}
