import { porPatrimonio } from "../../nucleo/consulta.js";
import { chaveBusca } from "../../nucleo/normalizacao.js";
import { CAMPOS, type CampoComparavel } from "../../tipos.js";
import { listarAlteracoes } from "../api.js";
import {
  caixaAviso,
  criarPaginacao,
  el,
  etiquetaSituacao,
  formatarData,
  limparElemento,
} from "../dom.js";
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
  container.appendChild(el("h1", { texto: `Patrimônio ${buscaBruta}` }));

  const itens = porPatrimonio(ctx.retratos.indice, buscaBruta);

  if (itens.length === 0) {
    container.appendChild(
      el("p", { texto: "Este patrimônio não consta de nenhuma planilha na coleta atual." }),
    );
  } else {
    const presentes = new Set(itens.map((i) => i.fonte));
    const ausentesEm = ctx.estado.fontes
      .filter((f) => f.atual !== null && !presentes.has(f.id))
      .map((f) => f.nome);
    if (ausentesEm.length > 0) {
      container.appendChild(caixaAviso(`Não consta de: ${ausentesEm.join(", ")}.`));
    }

    const tabela = el("table");
    const trCab = el("tr", {}, el("th"));
    for (const { fonte, item } of itens) {
      const nome = ctx.nomesFontes.get(fonte) ?? fonte;
      const rotulo =
        item.chave !== item.patrimonio ? `${nome} (chave ${item.chave})` : nome;
      trCab.appendChild(el("th", { texto: rotulo }));
    }
    tabela.appendChild(trCab);

    const trNum = el("tr", {}, el("th", { texto: "Número na planilha" }));
    for (const { item } of itens) {
      trNum.appendChild(el("td", { texto: item.patrimonio }));
    }
    tabela.appendChild(trNum);

    for (const campo of CAMPOS_COMPARAVEIS) {
      const tr = el("tr", {}, el("th", { texto: CAMPOS[campo] }));
      for (const { item } of itens) {
        const val = item.campos[campo] ?? "";
        if (campo === "situacao" && val) {
          tr.appendChild(el("td", {}, etiquetaSituacao(val)));
        } else {
          tr.appendChild(el("td", { texto: val }));
        }
      }
      tabela.appendChild(tr);
    }

    const trLinha = el("tr", {}, el("th", { texto: "Linha na planilha" }));
    for (const { item } of itens) {
      trLinha.appendChild(el("td", { texto: String(item.linha) }));
    }
    tabela.appendChild(trLinha);
    container.appendChild(tabela);

    container.appendChild(el("h2", { texto: "Todas as colunas" }));
    itens.forEach(({ fonte, item }, idx) => {
      const det = el("details");
      if (idx === 0 && itens.length === 1) {
        det.open = true;
      }
      det.appendChild(el("summary", { texto: ctx.nomesFontes.get(fonte) ?? fonte }));
      const tabDados = el("table");
      for (const [col, val] of Object.entries(item.dados)) {
        const th = el("th", { classe: "coluna-chave", texto: col });
        tabDados.appendChild(el("tr", {}, th, el("td", { texto: val })));
      }
      det.appendChild(tabDados);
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

      const tab = el(
        "table",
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
      for (const h of resp.alteracoes) {
        const celDiff = el("td");
        if (h.tipo === "alterado") {
          celDiff.appendChild(el("del", { texto: h.antes ?? "" }));
          celDiff.appendChild(document.createTextNode(" → "));
          celDiff.appendChild(el("ins", { texto: h.depois ?? "" }));
        }
        tab.appendChild(
          el(
            "tr",
            {},
            el("td", { texto: formatarData(h.concluidaEm ?? h.criadaEm) }),
            el("td", { texto: ctx.nomesFontes.get(h.fonte) ?? h.fonte }),
            el("td", { classe: h.tipo, texto: h.tipo }),
            el("td", { texto: h.campo ?? "" }),
            celDiff,
          ),
        );
      }
      areaHist.appendChild(tab);
    } catch (erro) {
      limparElemento(areaHist);
      ctx.tratarErro(erro, areaHist);
    }
  }

  await carregarHistorico();
}
