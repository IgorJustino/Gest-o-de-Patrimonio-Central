import { listarColetas } from "../api.js";
import {
  cabecalhoPagina,
  criarPaginacao,
  el,
  envolverTabela,
  formatarData,
  formatarNumero,
  limparElemento,
} from "../dom.js";
import { linkAlteracoes } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

const POR_PAGINA = 50;

export async function renderizarColetas(container: HTMLElement, ctx: ContextoApp): Promise<void> {
  const btnEnviar = el("a", {
    classe: "botao compacto",
    texto: "Enviar planilha",
    attrs: { href: "#/enviar" },
  });

  container.appendChild(
    cabecalhoPagina("Coletas", {
      subtitulo: "Situação atual das fontes e histórico de publicações",
      acoes: [btnEnviar],
    }),
  );

  const tbFontes = el("tbody");
  for (const f of ctx.estado.fontes) {
    tbFontes.appendChild(
      el(
        "tr",
        {},
        el("td", {}, `${f.nome} `, el("span", { classe: "mono suave", texto: `(${f.id})` })),
        el("td", { classe: "num mono", texto: f.atual ? formatarNumero(f.atual.linhas) : "0" }),
        el("td", {
          classe: "cel-data",
          texto: f.atual ? formatarData(f.atual.concluidaEm ?? f.atual.criadaEm) : "—",
        }),
      ),
    );
  }
  container.appendChild(
    envolverTabela(
      el(
        "table",
        {},
        el(
          "thead",
          {},
          el(
            "tr",
            {},
            el("th", { texto: "Planilha" }),
            el("th", { classe: "num", texto: "Itens" }),
            el("th", { texto: "Última coleta com dados" }),
          ),
        ),
        tbFontes,
      ),
    ),
  );

  container.appendChild(el("h2", { texto: "Histórico" }));

  const selFonte = el("select") as HTMLSelectElement;
  selFonte.appendChild(el("option", { texto: "Todas as planilhas", attrs: { value: "" } }));
  for (const f of ctx.estado.fontes) {
    selFonte.appendChild(el("option", { texto: f.nome, attrs: { value: f.id } }));
  }

  const form = el(
    "form",
    { classe: "barra-filtros" },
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

        const thead = el(
          "thead",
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
        const tbody = el("tbody");

        if (fatia.length === 0) {
          tbody.appendChild(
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
                  { classe: "num mono" },
                  el("a", {
                    texto: String(c.incluidos),
                    attrs: { href: linkAlteracoes({ coleta: c.id, tipo: "incluido" }) },
                  }),
                )
              : el("td", { classe: "num mono", texto: String(c.incluidos) });

            const celRem = temLinks
              ? el(
                  "td",
                  { classe: "num mono" },
                  el("a", {
                    texto: String(c.removidos),
                    attrs: { href: linkAlteracoes({ coleta: c.id, tipo: "removido" }) },
                  }),
                )
              : el("td", { classe: "num mono", texto: String(c.removidos) });

            const celAlt = temLinks
              ? el(
                  "td",
                  { classe: "num mono" },
                  el("a", {
                    texto: String(c.alterados),
                    attrs: { href: linkAlteracoes({ coleta: c.id, tipo: "alterado" }) },
                  }),
                )
              : el("td", { classe: "num mono", texto: String(c.alterados) });

            tbody.appendChild(
              el(
                "tr",
                {},
                el("td", { classe: "cel-data", texto: formatarData(c.concluidaEm ?? c.criadaEm) }),
                el(
                  "td",
                  {},
                  el("span", {
                    classe: "etiqueta-fonte",
                    texto: ctx.nomesFontes.get(c.fonte) ?? c.fonte,
                  }),
                ),
                el("td", { classe: "suave", texto: c.arquivoNome }),
                el("td", {}, el("span", { classe: `etiqueta ${c.situacao}`, texto: c.situacao })),
                el("td", { classe: "num mono", texto: formatarNumero(c.linhas) }),
                celInc,
                celRem,
                celAlt,
                el("td", {}, el("pre", { classe: "mensagem", texto: c.avisos })),
              ),
            );
          }
        }
        areaHist.appendChild(envolverTabela(el("table", {}, thead, tbody)));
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
