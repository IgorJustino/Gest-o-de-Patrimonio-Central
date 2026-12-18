import { porPatrimonio } from "../../nucleo/consulta.js";
import { chaveBusca } from "../../nucleo/normalizacao.js";
import { CAMPOS, type CampoComparavel } from "../../tipos.js";
import { listarAlteracoes } from "../api.js";
import {
  cabecalhoPagina,
  caixaAviso,
  criarPaginacao,
  el,
  envolverTabela,
  etiquetaSituacao,
  formatarData,
  limparElemento,
} from "../dom.js";
import { linkBem } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

const CAMPOS_COMPARAVEIS: readonly CampoComparavel[] = [
  "descricao",
  "localizacao",
  "unidade",
  "situacao",
];

export async function renderizarPatrimonio(
  container: HTMLElement,
  ctx: ContextoApp,
  buscaBruta: string,
): Promise<void> {
  const itens = porPatrimonio(ctx.retratos.indice, buscaBruta);

  const btnVoltar = el("a", {
    classe: "botao secundario compacto",
    texto: "← Voltar para busca",
    attrs: { href: "#/" },
  });

  container.appendChild(
    cabecalhoPagina(`Patrimônio ${buscaBruta}`, {
      subtitulo:
        itens.length > 0
          ? `Encontrado em ${itens.length} ${itens.length === 1 ? "registro" : "registros"} na coleta atual`
          : "Não localizado na coleta atual",
      acoes: [btnVoltar, el("a", {
        classe: "botao compacto",
        texto: "Ver no cadastro",
        attrs: { href: linkBem(buscaBruta) },
      })],
    }),
  );

  if (itens.length === 0) {
    container.appendChild(
      caixaAviso("Este patrimônio não consta de nenhuma planilha na coleta atual."),
    );
  } else {
    const presentes = new Set(itens.map((i) => i.fonte));
    const ausentesEm = ctx.estado.fontes
      .filter((f) => f.atual !== null && !presentes.has(f.id))
      .map((f) => f.nome);
    if (ausentesEm.length > 0) {
      container.appendChild(caixaAviso(`Não consta de: ${ausentesEm.join(", ")}.`));
    }

    const trCab = el("tr", {}, el("th", { texto: "Campo" }));
    for (const { fonte, item } of itens) {
      const nome = ctx.nomesFontes.get(fonte) ?? fonte;
      const rotulo =
        item.chave !== item.patrimonio ? `${nome} (chave ${item.chave})` : nome;
      trCab.appendChild(el("th", { texto: rotulo }));
    }

    const tbody = el("tbody");
    const trNum = el("tr", {}, el("th", { attrs: { scope: "row" }, texto: "Número na planilha" }));
    for (const { item } of itens) {
      trNum.appendChild(el("td", { classe: "mono", texto: item.patrimonio }));
    }
    tbody.appendChild(trNum);

    for (const campo of CAMPOS_COMPARAVEIS) {
      const tr = el("tr", {}, el("th", { attrs: { scope: "row" }, texto: CAMPOS[campo] }));
      for (const { item } of itens) {
        const val = item.campos[campo] ?? "";
        if (campo === "situacao" && val) {
          tr.appendChild(el("td", {}, etiquetaSituacao(val)));
        } else {
          tr.appendChild(el("td", { texto: val || "—" }));
        }
      }
      tbody.appendChild(tr);
    }

    const trLinha = el("tr", {}, el("th", { attrs: { scope: "row" }, texto: "Linha na planilha" }));
    for (const { item } of itens) {
      trLinha.appendChild(el("td", { classe: "mono", texto: String(item.linha) }));
    }
    tbody.appendChild(trLinha);

    container.appendChild(envolverTabela(el("table", {}, el("thead", {}, trCab), tbody)));

    container.appendChild(el("h2", { texto: "Todas as colunas" }));
    itens.forEach(({ fonte, item }, idx) => {
      const det = el("details");
      if (idx === 0 && itens.length === 1) {
        det.open = true;
      }
      det.appendChild(el("summary", { texto: ctx.nomesFontes.get(fonte) ?? fonte }));
      const tbDados = el("tbody");
      for (const [col, val] of Object.entries(item.dados)) {
        const th = el("th", { classe: "coluna-chave", texto: col });
        tbDados.appendChild(el("tr", {}, th, el("td", { texto: val })));
      }
      det.appendChild(envolverTabela(el("table", {}, tbDados)));
      container.appendChild(det);
    });
  }

  container.appendChild(el("h2", { texto: "Histórico de alterações" }));
  const areaHist = el("div", {}, el("p", { classe: "suave", texto: "Carregando histórico…" }));
  container.appendChild(areaHist);

  const chave = chaveBusca(buscaBruta) || buscaBruta;
  let paginaHist = 1;

  async function carregarHistorico(): Promise<void> {
    try {
      const resp = await listarAlteracoes({ busca: chave, pagina: paginaHist });
      limparElemento(areaHist);
      if (resp.alteracoes.length === 0) {
        areaHist.appendChild(
          el("p", {
            classe: "suave",
            texto: "Nenhuma alteração registrada desde a carga inicial.",
          }),
        );
        return;
      }

      if (resp.totalPaginas > 1) {
        areaHist.appendChild(
          criarPaginacao({
            pagina: resp.pagina,
            totalPaginas: resp.totalPaginas,
            total: resp.total,
            aoMudarPagina: (p) => {
              paginaHist = p;
              void carregarHistorico();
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
          el("th", { texto: "Coleta" }),
          el("th", { texto: "Planilha" }),
          el("th", { texto: "Tipo" }),
          el("th", { texto: "Coluna" }),
          el("th", { texto: "Antes → depois" }),
        ),
      );
      const tbody = el("tbody");
      for (const a of resp.alteracoes) {
        const celDiff = el("td");
        if (a.tipo === "alterado") {
          celDiff.appendChild(el("del", { texto: a.antes ?? "" }));
          celDiff.appendChild(document.createTextNode(" → "));
          celDiff.appendChild(el("ins", { texto: a.depois ?? "" }));
        }
        tbody.appendChild(
          el(
            "tr",
            {},
            el("td", { classe: "cel-data", texto: formatarData(a.concluidaEm ?? a.criadaEm) }),
            el(
              "td",
              {},
              el("span", {
                classe: "etiqueta-fonte",
                texto: ctx.nomesFontes.get(a.fonte) ?? a.fonte,
              }),
            ),
            el("td", {}, el("span", { classe: `etiqueta ${a.tipo}`, texto: a.tipo })),
            el("td", { texto: a.campo ?? "" }),
            celDiff,
          ),
        );
      }
      areaHist.appendChild(envolverTabela(el("table", {}, thead, tbody)));
    } catch (erro) {
      limparElemento(areaHist);
      ctx.tratarErro(erro, areaHist);
    }
  }

  await carregarHistorico();
}
