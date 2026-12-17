import { ausentes, divergencias } from "../../nucleo/consulta.js";
import { CAMPOS, type CampoComparavel } from "../../tipos.js";
import {
  caixaAviso,
  criarPaginacao,
  el,
  limparElemento,
} from "../dom.js";
import { exportarXlsx } from "../exportacao-navegador.js";
import { linkPatrimonio } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

const POR_PAGINA = 50;
const CAMPOS_COMPARAVEIS: readonly CampoComparavel[] = [
  "descricao",
  "localizacao",
  "unidade",
  "situacao",
];

export function renderizarComparar(container: HTMLElement, ctx: ContextoApp): void {
  container.appendChild(el("h1", { texto: "Comparar planilhas" }));

  if (ctx.estado.fontes.length < 2) {
    container.appendChild(
      caixaAviso("Configure ao menos duas planilhas para comparar."),
    );
    return;
  }

  const selA = el("select") as HTMLSelectElement;
  const selB = el("select") as HTMLSelectElement;
  ctx.estado.fontes.forEach((f, idx) => {
    selA.appendChild(el("option", { texto: f.nome, attrs: { value: f.id } }));
    const optB = el("option", { texto: f.nome, attrs: { value: f.id } }) as HTMLOptionElement;
    if (idx === 1) optB.selected = true;
    selB.appendChild(optB);
  });

  const selModo = el(
    "select",
    {},
    el("option", {
      texto: "Itens de A que não constam de B",
      attrs: { value: "ausentes" },
    }),
    el("option", {
      texto: "Valores diferentes entre A e B",
      attrs: { value: "divergentes" },
    }),
  ) as HTMLSelectElement;

  const selCampo = el("select") as HTMLSelectElement;
  for (const c of CAMPOS_COMPARAVEIS) {
    selCampo.appendChild(el("option", { texto: CAMPOS[c], attrs: { value: c } }));
  }

  const chkVazios = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;

  const form = el(
    "form",
    { classe: "linha" },
    el("label", {}, "Planilha A", selA),
    el("label", {}, "Planilha B", selB),
    el("label", {}, "Comparação", selModo),
    el("label", {}, "Campo (para valores diferentes)", selCampo),
    el("label", { classe: "marcar" }, chkVazios, "incluir campo vazio em uma das planilhas"),
    el("button", { texto: "Comparar", attrs: { type: "submit" } }),
  );
  container.appendChild(form);

  container.appendChild(
    el("p", {
      classe: "suave",
      texto:
        'O cruzamento usa o número de patrimônio desconsiderando zeros à esquerda e o sufixo ".0". ' +
        "Valores são comparados sem distinção de acentos, maiúsculas e pontuação.",
    }),
  );

  const areaResultado = el("div");
  container.appendChild(areaResultado);

  let paginaAtual = 1;

  function executar(): void {
    limparElemento(areaResultado);
    const a = selA.value;
    const b = selB.value;
    const modo = selModo.value as "ausentes" | "divergentes";
    const campo = selCampo.value as CampoComparavel;
    const ignorarVazios = !chkVazios.checked;
    const nomeA = ctx.nomesFontes.get(a) ?? a;
    const nomeB = ctx.nomesFontes.get(b) ?? b;

    if (modo === "ausentes") {
      const res = ausentes(ctx.retratos.indice, a, b);
      if (res.aviso) {
        areaResultado.appendChild(caixaAviso(res.aviso));
        return;
      }
      const total = res.itens.length;
      const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
      paginaAtual = Math.min(Math.max(1, paginaAtual), totalPaginas);
      const fatia = res.itens.slice(
        (paginaAtual - 1) * POR_PAGINA,
        paginaAtual * POR_PAGINA,
      );

      areaResultado.appendChild(
        criarPaginacao({
          pagina: paginaAtual,
          totalPaginas,
          total,
          aoMudarPagina: (p) => {
            paginaAtual = p;
            executar();
          },
          aoExportar: () =>
            exportarXlsx(
              `ausentes-${a}-em-${b}.xlsx`,
              ["Patrimônio", "Descrição", "Localização", "Unidade", "Situação", "Linha"],
              res.itens.map((r) => [
                r.patrimonio,
                r.campos.descricao ?? "",
                r.campos.localizacao ?? "",
                r.campos.unidade ?? "",
                r.campos.situacao ?? "",
                String(r.linha),
              ]),
            ),
        }),
      );

      const tabela = el(
        "table",
        {},
        el(
          "tr",
          {},
          el("th", { texto: "Patrimônio" }),
          el("th", { texto: "Descrição" }),
          el("th", { texto: "Localização" }),
          el("th", { texto: "Unidade" }),
          el("th", { texto: "Situação" }),
          el("th", { classe: "num", texto: "Linha" }),
        ),
      );
      for (const r of fatia) {
        tabela.appendChild(
          el(
            "tr",
            {},
            el("td", {}, el("a", { texto: r.patrimonio, attrs: { href: linkPatrimonio(r.busca) } })),
            el("td", { texto: r.campos.descricao ?? "" }),
            el("td", { texto: r.campos.localizacao ?? "" }),
            el("td", { texto: r.campos.unidade ?? "" }),
            el("td", { texto: r.campos.situacao ?? "" }),
            el("td", { classe: "num", texto: String(r.linha) }),
          ),
        );
      }
      areaResultado.appendChild(tabela);
      return;
    }

    if (!ctx.retratos.indice.fontesPresentes.has(a)) {
      areaResultado.appendChild(caixaAviso(`Fonte '${a}' sem coleta.`));
      return;
    }
    if (!ctx.retratos.indice.fontesPresentes.has(b)) {
      areaResultado.appendChild(caixaAviso(`Fonte '${b}' sem coleta.`));
      return;
    }

    const lista = divergencias(ctx.retratos.indice, a, b, campo, { ignorarVazios });
    const total = lista.length;
    const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
    paginaAtual = Math.min(Math.max(1, paginaAtual), totalPaginas);
    const fatia = lista.slice(
      (paginaAtual - 1) * POR_PAGINA,
      paginaAtual * POR_PAGINA,
    );

    areaResultado.appendChild(
      criarPaginacao({
        pagina: paginaAtual,
        totalPaginas,
        total,
        aoMudarPagina: (p) => {
          paginaAtual = p;
          executar();
        },
        aoExportar: () =>
          exportarXlsx(
            `divergencias-${a}-${b}-${campo}.xlsx`,
            [
              "Patrimônio",
              `Descrição (${nomeA})`,
              `${CAMPOS[campo]} em ${nomeA}`,
              `${CAMPOS[campo]} em ${nomeB}`,
            ],
            lista.map((r) => [r.patrimonioA, r.descricaoA, r.valorA, r.valorB]),
          ),
      }),
    );

    const tabela = el(
      "table",
      {},
      el(
        "tr",
        {},
        el("th", { texto: "Patrimônio" }),
        el("th", { texto: `Descrição (${nomeA})` }),
        el("th", { texto: `${CAMPOS[campo]} em ${nomeA}` }),
        el("th", { texto: `${CAMPOS[campo]} em ${nomeB}` }),
      ),
    );
    for (const r of fatia) {
      tabela.appendChild(
        el(
          "tr",
          {},
          el("td", {}, el("a", { texto: r.patrimonioA, attrs: { href: linkPatrimonio(r.busca) } })),
          el("td", { texto: r.descricaoA }),
          el("td", { texto: r.valorA }),
          el("td", { texto: r.valorB }),
        ),
      );
    }
    areaResultado.appendChild(tabela);
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    paginaAtual = 1;
    executar();
  });

  executar();
}
