import { agruparMudancas, filtrarMudancas, type Mudanca } from "../../nucleo/mudancas.js";
import type { Diferenca, Leitura, Retrato, TipoAlteracao } from "../../tipos.js";
import { criarPaginacao, el, envolverTabela, formatarNumero, limparElemento } from "../dom.js";
import { exportarXlsx } from "../exportacao-navegador.js";
import { linkPatrimonio } from "../rotas.js";

const POR_PAGINA = 50;
const ROTULO_TIPO: Record<TipoAlteracao, string> = {
  alterado: "Alterado",
  incluido: "Incluído",
  removido: "Retirado",
};

/** Painel "O que mudou" da prévia do envio: todos os itens, com filtros, paginação e exportação. */
export function painelMudancas(dados: {
  diferenca: Diferenca;
  leitura: Leitura;
  anterior: Retrato | null;
  nomeArquivo: string;
}): HTMLElement {
  const { diferenca, leitura, anterior } = dados;
  const painel = el("div", { classe: "painel-mudancas" });
  painel.appendChild(el("h3", { texto: "O que mudou em relação à coleta anterior" }));

  if (diferenca.inicial) {
    painel.appendChild(el("p", { classe: "suave", texto: "Primeira coleta desta planilha: não há com o que comparar." }));
    return painel;
  }
  const mudancas = agruparMudancas(diferenca.alteracoes, leitura.itens, anterior);
  if (mudancas.length === 0) {
    painel.appendChild(el("p", { classe: "suave", texto: "Nenhum item mudou em relação à coleta anterior." }));
    return painel;
  }

  let tipo: TipoAlteracao | "" = "";
  let coluna = "";
  let texto = "";
  let pagina = 1;

  const contagem: Record<TipoAlteracao | "", number> = {
    "": mudancas.length,
    alterado: diferenca.alterados,
    incluido: diferenca.incluidos,
    removido: diferenca.removidos,
  };
  const abas = el("div", { classe: "cmp-segmentado" });
  const botoes = new Map<string, HTMLButtonElement>();
  for (const [valor, rotulo] of [["", "Todos"], ["alterado", "Alterados"], ["incluido", "Incluídos"], ["removido", "Retirados"]] as const) {
    const b = el("button", {
      classe: valor === "" ? "cmp-seg-btn ativo" : "cmp-seg-btn",
      texto: `${rotulo} (${formatarNumero(contagem[valor])})`,
      attrs: { type: "button" },
    }) as HTMLButtonElement;
    b.disabled = contagem[valor] === 0;
    b.addEventListener("click", () => {
      tipo = valor;
      pagina = 1;
      for (const [v, btn] of botoes) btn.classList.toggle("ativo", v === valor);
      desenhar();
    });
    botoes.set(valor, b);
    abas.appendChild(b);
  }

  const colunas = [...new Set(mudancas.flatMap((m) => m.colunas.map((c) => c.campo)))].sort();
  const selColuna = el("select") as HTMLSelectElement;
  selColuna.appendChild(el("option", { texto: "Qualquer coluna", attrs: { value: "" } }));
  for (const c of colunas) selColuna.appendChild(el("option", { texto: c, attrs: { value: c } }));
  selColuna.addEventListener("change", () => {
    coluna = selColuna.value;
    pagina = 1;
    desenhar();
  });

  const inputTexto = el("input", {
    attrs: { type: "search", placeholder: "Filtrar por número, descrição ou valor" },
  }) as HTMLInputElement;
  let timer: number | null = null;
  inputTexto.addEventListener("input", () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      texto = inputTexto.value;
      pagina = 1;
      desenhar();
    }, 150);
  });

  painel.appendChild(el("div", { classe: "barra-mudancas" }, abas, inputTexto, selColuna));
  const area = el("div");
  painel.appendChild(area);

  async function exportar(lista: Mudanca[]): Promise<void> {
    const linhas: unknown[][] = [];
    for (const m of lista) {
      if (m.colunas.length === 0) {
        linhas.push([m.chave, ROTULO_TIPO[m.tipo], m.descricao, "", "", ""]);
      }
      for (const c of m.colunas) {
        linhas.push([m.chave, ROTULO_TIPO[m.tipo], m.descricao, c.campo, c.antes, c.depois]);
      }
    }
    const base = dados.nomeArquivo.replace(/\.[^.]+$/, "");
    await exportarXlsx(
      `mudancas-${base}.xlsx`,
      ["Patrimônio", "Tipo", "Descrição", "Coluna", "Antes", "Depois"],
      linhas,
    );
  }

  function desenhar(): void {
    limparElemento(area);
    const filtradas = filtrarMudancas(mudancas, { tipo, coluna, texto });
    const totalPaginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
    pagina = Math.min(pagina, totalPaginas);
    const fatia = filtradas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
    const paginacao = () =>
      criarPaginacao({
        pagina,
        totalPaginas,
        total: filtradas.length,
        aoMudarPagina: (p) => {
          pagina = p;
          desenhar();
        },
        aoExportar: () => void exportar(filtradas),
      });
    area.appendChild(paginacao());

    const tbody = el("tbody");
    if (fatia.length === 0) {
      tbody.appendChild(el("tr", {}, el("td", { classe: "suave", texto: "Nenhum item com esses filtros.", attrs: { colspan: "4" } })));
    }
    for (const m of fatia) {
      const celMudanca = el("td");
      if (m.tipo === "incluido") {
        celMudanca.appendChild(el("span", { classe: "suave", texto: "Item novo nesta planilha." }));
      } else if (m.tipo === "removido") {
        celMudanca.appendChild(el("span", { classe: "suave", texto: "Não consta mais nesta planilha." }));
      } else {
        const lista = el("div", { classe: "mudancas-colunas" });
        for (const c of m.colunas) {
          lista.appendChild(el("div", { classe: "mudanca-coluna" },
            el("span", { classe: "mudanca-campo", texto: c.campo }),
            el("del", { texto: c.antes || "(vazio)" }),
            el("span", { classe: "mudanca-seta", texto: "→" }),
            el("ins", { texto: c.depois || "(vazio)" }),
          ));
        }
        celMudanca.appendChild(lista);
      }
      tbody.appendChild(el("tr", {},
        el("td", {}, el("a", { classe: "mono", texto: m.chave, attrs: { href: linkPatrimonio(m.busca), target: "_blank" } })),
        el("td", {}, el("span", { classe: `etiqueta ${m.tipo}`, texto: ROTULO_TIPO[m.tipo] })),
        el("td", { classe: "cel-desc", texto: m.descricao || "—" }),
        celMudanca,
      ));
    }
    area.appendChild(envolverTabela(el("table", {},
      el("thead", {}, el("tr", {},
        el("th", { texto: "Patrimônio" }),
        el("th", { texto: "Tipo" }),
        el("th", { texto: "Descrição" }),
        el("th", { texto: "O que mudou" }),
      )),
      tbody,
    )));
    if (totalPaginas > 1) area.appendChild(paginacao());
  }

  desenhar();
  return painel;
}
