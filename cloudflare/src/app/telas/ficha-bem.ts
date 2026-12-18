import { CAMPOS, type BemCadastro, type EventoBem, type TipoEventoBem } from "../../tipos.js";
import { ErroApi, obterBem } from "../api.js";
import {
  cabecalhoPagina, caixaAviso, criarPaginacao, el, envolverTabela, etiquetaSituacao,
  formatarData, formatarNumero, type FilhoDom,
} from "../dom.js";
import { selosBem } from "./cadastro.js";
import type { ContextoApp } from "./comum.js";
import { tabelaOcorrencias } from "./ocorrencias.js";

const EVENTOS_POR_PAGINA = 50;
const ROTULOS_EVENTOS: Record<TipoEventoBem, string> = {
  incluido: "Inclusão",
  alterado: "Alteração",
  ausente: "Ausência",
  reaparecido: "Reaparecimento",
};
const ROTULOS_CAMPOS: Record<string, string> = { ...CAMPOS, conta: "Conta", acervo: "Acervo" };

function tabelaCampos(pares: ReadonlyArray<readonly [string, FilhoDom]>): HTMLElement {
  const tbody = el("tbody");
  for (const [campo, valor] of pares) {
    tbody.appendChild(el("tr", {},
      el("th", { classe: "coluna-chave", attrs: { scope: "row" }, texto: campo }),
      el("td", {}, valor ?? "—"),
    ));
  }
  return envolverTabela(el("table", {}, tbody));
}

function secaoColunas(titulo: string, dados: Record<string, string>, aberta = false): HTMLElement {
  const colunas = Object.entries(dados);
  const secao = el("details", {}, el("summary", { texto: titulo }),
    colunas.length ? tabelaCampos(colunas) : el("p", { classe: "painel suave", texto: "Nenhuma coluna preenchida." }),
  );
  secao.open = aberta;
  return secao;
}

function dadosBem(bem: BemCadastro, nomesFontes: ReadonlyMap<string, string>): HTMLElement {
  const { descricao, localizacao, unidade, situacao } = bem.campos;
  const secao = el("section", {},
    el("h2", { texto: "Dados do bem" }),
    tabelaCampos([
      ["Número na planilha", bem.patrimonio],
      ["Descrição", descricao],
      ["Localização", localizacao],
      ["Unidade", unidade],
      ["Situação", situacao ? etiquetaSituacao(situacao) : null],
      ["Conta", bem.conta],
      ["Incluído em", formatarData(bem.criadoEm)],
      ["Atualizado em", formatarData(bem.atualizadoEm)],
    ]),
    el("h2", { texto: "Colunas da fonte principal" }),
    secaoColunas("Fonte principal", bem.dados, true),
  );
  const complementos = Object.entries(bem.complementos);
  if (complementos.length) {
    secao.appendChild(el("h2", { texto: "Fontes complementares" }));
    for (const [fonte, dados] of complementos) {
      secao.appendChild(secaoColunas(nomesFontes.get(fonte) ?? fonte, dados));
    }
  }
  return secao;
}

function rotuloCampo(campo: string | null, nomesFontes: ReadonlyMap<string, string>): string {
  if (campo === null) return "—";
  if (Object.hasOwn(ROTULOS_CAMPOS, campo)) return ROTULOS_CAMPOS[campo]!;
  const separador = campo.indexOf(":");
  if (separador < 0) return campo;
  const fonte = campo.slice(0, separador);
  const nomeFonte = fonte === "dados" ? "Fonte principal" : nomesFontes.get(fonte) ?? fonte;
  return `${nomeFonte} · ${campo.slice(separador + 1)}`;
}

function historicoBem(eventos: EventoBem[], nomesFontes: ReadonlyMap<string, string>): HTMLElement {
  const area = el("div");
  if (!eventos.length) {
    area.appendChild(el("p", { classe: "suave", texto: "Nenhum evento registrado." }));
    return area;
  }

  const totalPaginas = Math.ceil(eventos.length / EVENTOS_POR_PAGINA);
  function desenharPagina(pagina: number): void {
    const inicio = (pagina - 1) * EVENTOS_POR_PAGINA;
    const titulos = ["Carga", "Data", "Tipo", "Campo", "Antes", "Depois"];
    const thead = el("thead", {}, el("tr", {}, ...titulos.map((texto) => el("th", { texto }))));
    const tbody = el("tbody");
    for (const evento of eventos.slice(inicio, inicio + EVENTOS_POR_PAGINA)) {
      tbody.appendChild(el("tr", {},
        el("td", { classe: "num mono", texto: formatarNumero(evento.carga) }),
        el("td", { classe: "cel-data", texto: formatarData(evento.momento) }),
        el("td", { texto: ROTULOS_EVENTOS[evento.tipo] }),
        el("td", { texto: rotuloCampo(evento.campo, nomesFontes) }),
        el("td", { texto: evento.antes ?? "—" }),
        el("td", { texto: evento.depois ?? "—" }),
      ));
    }
    area.replaceChildren(
      criarPaginacao({ pagina, totalPaginas, total: eventos.length, aoMudarPagina: desenharPagina }),
      envolverTabela(el("table", {}, thead, tbody)),
    );
  }

  desenharPagina(1);
  return area;
}

export async function renderizarFichaBem(container: HTMLElement, ctx: ContextoApp, numero: string): Promise<void> {
  const voltar = el("a", { classe: "botao compacto", texto: "Voltar ao cadastro", attrs: { href: "#/cadastro" } });
  const carregando = el("p", { classe: "suave", texto: "Carregando ficha…" });
  const area = el("div", {},
    cabecalhoPagina(`Bem ${numero}`, { acoes: [voltar] }),
    carregando,
  );
  container.appendChild(area);
  try {
    const { bem, vago, eventos, ocorrencias } = await obterBem(numero);
    if (!area.isConnected) return;
    const nomesFontes = ctx.nomesFontes;
    area.replaceChildren(cabecalhoPagina(`Bem ${bem?.numero ?? numero}`, {
      subtitulo: bem?.campos.descricao,
      acoes: bem ? [selosBem(bem), voltar] : [voltar],
    }),
      ...(bem && vago ? [caixaAviso("Número passou a constar como VAGO; o bem foi preservado como ausente.")] : []),
      bem ? dadosBem(bem, nomesFontes) : caixaAviso(vago ? "Número vago." : "Número registrado somente em ocorrências."),
      el("h2", { texto: "Histórico do bem" }),
      historicoBem(eventos, nomesFontes),
      el("h2", { texto: "Ocorrências do número" }),
      ocorrencias.length ? tabelaOcorrencias(ocorrencias, nomesFontes, { mostrarCarga: true })
        : el("p", { classe: "suave", texto: "Nenhuma ocorrência registrada para este número." }),
    );
  } catch (erro) {
    if (!area.isConnected) return;
    carregando.remove();
    if (erro instanceof ErroApi && erro.status === 404) {
      area.appendChild(caixaAviso("Número de patrimônio não encontrado."));
    } else {
      ctx.tratarErro(erro, area);
    }
  }
}
