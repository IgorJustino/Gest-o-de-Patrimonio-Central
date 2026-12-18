import type { OcorrenciaCarga, TipoOcorrencia } from "../../tipos.js";
import { exportarOcorrencias, listarOcorrencias, obterResumoCadastro, type FiltroOcorrencias } from "../api.js";
import {
  cabecalhoPagina, caixaAviso, criarPaginacao, el, envolverTabela, formatarData, formatarNumero,
} from "../dom.js";
import { exportarXlsx } from "../exportacao-navegador.js";
import { linkBem, linkOcorrencias } from "../rotas.js";
import type { ContextoApp } from "./comum.js";

export const ROTULOS_OCORRENCIAS: Record<TipoOcorrencia, string> = {
  repetido: "Número repetido",
  ausente_principal: "Ausente na fonte principal",
  rejeitado_principal: "Rejeitado na fonte principal",
  sem_numero: "Sem número",
  vago_cadastrado: "Bem cadastrado virou VAGO",
  repetido_cadastrado: "Bem cadastrado com número repetido",
};

export function tabelaOcorrencias(
  ocorrencias: readonly (OcorrenciaCarga & { carga?: number })[],
  nomesFontes: ReadonlyMap<string, string>,
  opcoes: { vincularNumeros?: boolean; mostrarCarga?: boolean } = {},
): HTMLElement {
  const titulos = ["Tipo", "Fonte", "Número", "Linha", "Descrição"];
  if (opcoes.mostrarCarga) titulos.unshift("Carga");
  const thead = el("thead", {}, el("tr", {}, ...titulos.map((texto) => el("th", { texto }))));
  const tbody = el("tbody");
  for (const ocorrencia of ocorrencias) {
    const { carga, tipo, fonte, numero, linha, descricao } = ocorrencia;
    const tr = el("tr", {},
      el("td", { texto: ROTULOS_OCORRENCIAS[tipo] }),
      el("td", {}, el("span", { classe: "etiqueta-fonte", texto: nomesFontes.get(fonte) ?? fonte })),
      el("td", { classe: "mono" }, numero && opcoes.vincularNumeros
        ? el("a", { classe: "mono", texto: numero, attrs: { href: linkBem(numero) } })
        : numero ?? "—"),
      el("td", { classe: "num mono", texto: formatarNumero(linha) }),
      el("td", { classe: "cel-desc", texto: descricao }),
    );
    if (opcoes.mostrarCarga) {
      const celula = el("td", { classe: "num mono", texto: carga === undefined ? "—" : formatarNumero(carga) });
      tr.insertBefore(celula, tr.firstChild);
    }
    tbody.appendChild(tr);
  }
  return envolverTabela(el("table", {}, thead, tbody));
}

export async function exportarOcorrenciasXlsx(
  nomeArquivo: string,
  ocorrencias: readonly OcorrenciaCarga[],
  nomesFontes: ReadonlyMap<string, string>,
): Promise<void> {
  await exportarXlsx(nomeArquivo,
    ["Tipo", "Fonte", "Número", "Número na planilha", "Linha", "Descrição"],
    ocorrencias.map((ocorrencia) => [
      ROTULOS_OCORRENCIAS[ocorrencia.tipo],
      nomesFontes.get(ocorrencia.fonte) ?? ocorrencia.fonte,
      ocorrencia.numero,
      ocorrencia.patrimonio,
      formatarNumero(ocorrencia.linha),
      ocorrencia.descricao,
    ]),
  );
}

export async function renderizarOcorrencias(
  container: HTMLElement,
  ctx: ContextoApp,
  inicial: FiltroOcorrencias,
): Promise<void> {
  const area = el("div", {}, el("p", { classe: "suave", texto: "Carregando ocorrências…" }));
  container.appendChild(el("div", {}, cabecalhoPagina("Ocorrências"), area));
  let areaErro = area;

  try {
    const { ultimaCarga } = await obterResumoCadastro();
    if (!area.isConnected) return;
    if (!ultimaCarga) {
      area.replaceChildren(caixaAviso("Nenhuma carga foi concluída."));
      return;
    }

    const nomesFontes = ctx.nomesFontes;
    const fontes = [ultimaCarga.fontePrincipal, ...ultimaCarga.complementares.map(({ fonte }) => fonte)];
    const selFonte = el("select", {},
      el("option", { texto: "Todas as fontes", attrs: { value: "" } }),
      ...fontes.map((fonte) => el("option", { texto: nomesFontes.get(fonte) ?? fonte, attrs: { value: fonte } })),
    );
    const selTipo = el("select", {},
      el("option", { texto: "Todos os tipos", attrs: { value: "" } }),
      ...Object.entries(ROTULOS_OCORRENCIAS).map(([value, texto]) => el("option", { texto, attrs: { value } })),
    );
    if (inicial.fonte) {
      if (!fontes.includes(inicial.fonte)) {
        selFonte.appendChild(el("option", {
          texto: nomesFontes.get(inicial.fonte) ?? inicial.fonte,
          attrs: { value: inicial.fonte },
        }));
      }
      selFonte.value = inicial.fonte;
    }
    if (inicial.tipo && Object.hasOwn(ROTULOS_OCORRENCIAS, inicial.tipo)) selTipo.value = inicial.tipo;
    const aplicado = { tipo: selTipo.value, fonte: selFonte.value };
    const filtro = { ...aplicado, carga: ultimaCarga.id, pagina: inicial.pagina };

    const form = el("form", { classe: "barra-filtros" },
      el("label", {}, "Tipo", selTipo),
      el("label", {}, "Fonte", selFonte),
      el("button", { texto: "Filtrar", attrs: { type: "submit" } }),
    );
    form.addEventListener("submit", (evento) => {
      evento.preventDefault();
      ctx.irPara(linkOcorrencias({ tipo: selTipo.value, fonte: selFonte.value }));
    });

    const feedback = el("div");
    const resultado = el("div", {}, el("p", { classe: "suave", texto: "Carregando ocorrências…" }));
    areaErro = resultado;
    area.replaceChildren(
      el("p", { classe: "suave", texto: `Carga ${formatarNumero(ultimaCarga.id)} · ${formatarData(ultimaCarga.concluidaEm)}` }),
      form, feedback, resultado,
    );

    const dados = await listarOcorrencias(filtro);
    if (dados.ocorrencias.length === 0) {
      resultado.replaceChildren(caixaAviso("Nenhuma ocorrência para os filtros selecionados."));
      return;
    }

    const exportar = el("button", { classe: "secundario compacto", texto: "Exportar Excel", attrs: { type: "button" } });
    exportar.addEventListener("click", async () => {
      exportar.disabled = true;
      feedback.replaceChildren();
      try {
        const { ocorrencias, truncado } = await exportarOcorrencias(filtro);
        if (truncado) {
          feedback.appendChild(
            caixaAviso("A exportação foi limitada aos primeiros 20.000 registros. Use os filtros para restringir."),
          );
        }
        await exportarOcorrenciasXlsx(`ocorrencias-carga-${ultimaCarga.id}.xlsx`, ocorrencias, nomesFontes);
      } catch (erro) {
        if (feedback.isConnected) ctx.tratarErro(erro, feedback);
      } finally {
        exportar.disabled = false;
      }
    });

    resultado.replaceChildren(
      el("div", { classe: "acoes" }, exportar),
      criarPaginacao({
        ...dados,
        aoMudarPagina: (pagina) => ctx.irPara(linkOcorrencias({ ...aplicado, pagina })),
      }),
      tabelaOcorrencias(dados.ocorrencias, nomesFontes, { vincularNumeros: true }),
    );
  } catch (erro) {
    areaErro.replaceChildren();
    if (areaErro.isConnected) ctx.tratarErro(erro, areaErro);
  }
}
