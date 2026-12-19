import {
  CONTA_ACERVO,
  OPCOES_CONSOLIDACAO_PADRAO,
  type OpcoesConsolidacao,
  type ResumoConsolidacao,
} from "../../nucleo/consolidacao.js";
import { CONFIG_COLETA_PADRAO, enderecoFavorito } from "../coleta-sharepoint.js";
import type { EntradaConsolidar, MensagemConsolidar, PedidoConsolidar } from "../consolidar-worker.js";
import { cabecalhoPagina, caixaAviso, caixaErro, el, formatarNumero, limparElemento } from "../dom.js";
import type { ContextoApp } from "./comum.js";

function baixar(nome: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = el("a", { attrs: { href: url, download: nome } });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function caminhoDe(arquivo: File): string {
  const relativo = (arquivo as File & { webkitRelativePath?: string }).webkitRelativePath;
  return relativo && relativo.length > 0 ? relativo : arquivo.name;
}

export function renderizarConsolidar(container: HTMLElement, _ctx: ContextoApp): void {
  container.appendChild(
    cabecalhoPagina("Consolidar planilhas", {
      subtitulo: "Reúne as planilhas de todos os postos numa tabela geral, sem perder linha nem coluna",
    }),
  );

  // --- 1. Coleta ---------------------------------------------------------------------------
  const favorito = el("a", {
    classe: "botao-favorito",
    texto: "Coletar do SharePoint",
    attrs: { href: enderecoFavorito(), title: "Arraste para a barra de favoritos" },
  });
  favorito.addEventListener("click", (e) => {
    e.preventDefault();
    avisoFavorito.hidden = false;
  });
  const avisoFavorito = el("p", {
    classe: "aviso",
    texto: "Este botão não funciona aqui: arraste-o para a barra de favoritos e clique nele quando estiver no site do SharePoint.",
  });
  avisoFavorito.hidden = true;

  container.appendChild(
    el(
      "section",
      { classe: "painel" },
      el("h2", { texto: "1. Coletar as planilhas do SharePoint" }),
      el(
        "ol",
        {},
        el("li", {}, "Arraste o botão abaixo para a barra de favoritos do navegador (uma vez só)."),
        el("li", {}, "Abra o site do SharePoint dos postos, já logado, e clique no favorito."),
        el(
          "li",
          {},
          `Ele baixa as planilhas da pasta "${CONFIG_COLETA_PADRAO.pasta}" da biblioteca "${CONFIG_COLETA_PADRAO.biblioteca}", pulando as pastas de histórico, ` +
            `guarda só as abas ${CONFIG_COLETA_PADRAO.abas.map((a) => `"${a}"`).join(" e ")} sem as linhas de fórmula vazias, e entrega um único zip, ` +
            "com uma pasta por posto. Nada é enviado a outro lugar.",
        ),
      ),
      el("p", {}, favorito),
      avisoFavorito,
      el("p", {
        classe: "suave",
        texto:
          "Se o SharePoint bloquear o favorito: na biblioteca de documentos, selecione as pastas dos postos e use \"Baixar\"; o SharePoint entrega o mesmo zip.",
      }),
    ),
  );

  // --- 2. Consolidação -----------------------------------------------------------------------
  const inputArquivos = el("input", {
    attrs: { type: "file", accept: ".zip,.xlsx,.xlsm,.xls,.csv", multiple: "multiple", hidden: "hidden" },
  }) as HTMLInputElement;
  const inputPasta = el("input", { attrs: { type: "file", hidden: "hidden" } }) as HTMLInputElement;
  inputPasta.setAttribute("webkitdirectory", "");
  const btnPasta = el("button", { classe: "secundario compacto", texto: "Escolher uma pasta", attrs: { type: "button" } });
  const zona = el(
    "div",
    { classe: "zona-soltar" },
    el("p", { texto: "Arraste o zip da coleta (ou várias planilhas) para esta área, ou clique para selecionar." }),
    el("button", { classe: "secundario compacto", texto: "Selecionar arquivos", attrs: { type: "button" } }),
  );
  const caixaAtivos = el("input", { attrs: { type: "checkbox", checked: "checked" } }) as HTMLInputElement;
  const caixaAcervo = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
  const status = el("div", { classe: "status-consolidacao" });
  const resultado = el("div");

  container.appendChild(
    el(
      "section",
      { classe: "painel" },
      el("h2", { texto: "2. Consolidar" }),
      el("p", {
        classe: "suave",
        texto: "A leitura e a consolidação acontecem neste navegador: os arquivos não são enviados ao servidor.",
      }),
      el("p", {}, el("label", {}, caixaAtivos, " Só bens ativos (deixa de fora os que têm data de baixa, contando quantos)")),
      el(
        "p",
        {},
        el("label", {}, caixaAcervo, ` Só acervo — conta SIAFI ${CONTA_ACERVO} (obras de arte e peças de exposição, antigo grupo 44)`),
      ),
      zona,
      el("p", {}, btnPasta),
      inputArquivos,
      inputPasta,
      status,
      resultado,
    ),
  );

  let ocupado = false;
  let worker: Worker | null = null;

  /** Manda um pedido ao Worker e espera a resposta final (fim ou xlsx), mostrando o progresso. */
  function pedir(pedido: PedidoConsolidar, transferir: Transferable[] = []): Promise<MensagemConsolidar> {
    if (!worker) worker = new Worker("/consolidar-worker.js", { type: "module" });
    const w = worker;
    return new Promise((resolver, rejeitar) => {
      const aoMensagem = (e: MessageEvent<MensagemConsolidar>) => {
        const m = e.data;
        if (m.tipo === "progresso") {
          status.textContent = m.texto;
          return;
        }
        w.removeEventListener("message", aoMensagem);
        w.removeEventListener("error", aoErro);
        if (m.tipo === "erro") rejeitar(new Error(m.mensagem));
        else resolver(m);
      };
      const aoErro = () => {
        w.removeEventListener("message", aoMensagem);
        w.removeEventListener("error", aoErro);
        w.terminate();
        worker = null;
        rejeitar(new Error("Falha ao processar os arquivos no navegador (memória insuficiente?)."));
      };
      w.addEventListener("message", aoMensagem);
      w.addEventListener("error", aoErro);
      w.postMessage(pedido, transferir);
    });
  }

  async function processar(arquivos: File[]): Promise<void> {
    if (ocupado || arquivos.length === 0) return;
    ocupado = true;
    limparElemento(resultado);
    status.textContent = `Abrindo ${arquivos.length} arquivo(s)…`;
    const inicio = performance.now();
    try {
      const entradas: EntradaConsolidar[] = [];
      for (const a of arquivos) entradas.push({ caminho: caminhoDe(a), bytes: await a.arrayBuffer() });
      const opcoes: OpcoesConsolidacao = {
        ...OPCOES_CONSOLIDACAO_PADRAO,
        soAtivos: caixaAtivos.checked,
        contas: caixaAcervo.checked ? [CONTA_ACERVO] : [],
      };
      const m = await pedir({ tipo: "consolidar", entradas, opcoes }, entradas.map((x) => x.bytes));
      status.textContent = "";
      if (m.tipo !== "fim") return;
      if (m.resumo.arquivos === 0) {
        resultado.appendChild(caixaAviso("Nenhuma planilha (.xlsx, .xlsm, .xls ou .csv) encontrada nos arquivos escolhidos."));
        return;
      }
      mostrarResultado(m.resumo, m.ignorados, opcoes, (performance.now() - inicio) / 1000);
    } catch (erro) {
      status.textContent = "";
      resultado.appendChild(caixaErro(erro instanceof Error ? erro.message : "Erro ao consolidar."));
    } finally {
      ocupado = false;
      inputArquivos.value = "";
      inputPasta.value = "";
    }
  }

  function mostrarResultado(r: ResumoConsolidacao, ignorados: string[], opcoes: OpcoesConsolidacao, segundos: number): void {
    const linhas: Array<[string, string]> = [
      ["Planilhas encontradas", formatarNumero(r.arquivos)],
      ["Lidas", formatarNumero(r.lidos)],
      ["Idênticas a outra (não incluídas)", formatarNumero(r.repetidos)],
      ["Com erro de leitura", formatarNumero(r.erros)],
      ["Postos", formatarNumero(r.postos)],
      ...r.tabelas.map((t): [string, string] => [
        `Tabela "${t.nome}"`,
        `${formatarNumero(t.linhas)} linhas · ${t.colunas} colunas · ${t.abas} abas`,
      ]),
      ...(opcoes.soAtivos ? [["Bens baixados (não incluídos)", formatarNumero(r.baixadas)] as [string, string]] : []),
      ...(opcoes.contas.length > 0
        ? [["Bens de outras contas (não incluídos)", formatarNumero(r.outrasContas)] as [string, string]]
        : []),
      ["Patrimônios repetidos (conflitantes)", formatarNumero(r.conflitantes)],
      ["Conferência dos totais", r.falhas.length === 0 ? "OK" : `FALHA (${r.falhas.join("; ")})`],
      ["Tempo", `${segundos.toFixed(1)} s`],
    ];
    const tabela = el(
      "table",
      { classe: "tabela" },
      el("tbody", {}, ...linhas.map(([k, v]) => el("tr", {}, el("th", { texto: k }), el("td", { texto: v })))),
    );
    const btn = el("button", { texto: "Baixar tabela geral (Excel)", attrs: { type: "button" } });
    btn.addEventListener("click", async () => {
      if (ocupado) return;
      ocupado = true;
      btn.disabled = true;
      btn.textContent = "Gerando o Excel…";
      try {
        const m = await pedir({ tipo: "gerar", geradoEm: new Date().toLocaleString("pt-BR") });
        if (m.tipo === "xlsx") baixar(`consolidacao-${opcoes.contas.length > 0 ? "acervo" : "postos"}-${new Date().toISOString().slice(0, 10)}.xlsx`, m.blob);
      } catch (erro) {
        resultado.appendChild(caixaErro(erro instanceof Error ? erro.message : "Erro ao gerar o Excel."));
      } finally {
        status.textContent = "";
        ocupado = false;
        btn.disabled = false;
        btn.textContent = "Baixar tabela geral (Excel)";
      }
    });
    resultado.append(tabela, el("div", { classe: "acoes" }, btn));
    if (r.falhas.length > 0) resultado.appendChild(caixaErro("A conferência dos totais falhou: veja a aba Resumo do Excel."));
    if (ignorados.length > 0) {
      resultado.appendChild(
        caixaAviso(`${ignorados.length} arquivo(s) que não são planilhas foram ignorados (ex.: ${ignorados.slice(0, 3).join(", ")}).`),
      );
    }
  }

  zona.addEventListener("click", () => inputArquivos.click());
  btnPasta.addEventListener("click", () => inputPasta.click());
  zona.addEventListener("dragover", (e) => {
    e.preventDefault();
    zona.classList.add("arrastando");
  });
  zona.addEventListener("dragleave", () => zona.classList.remove("arrastando"));
  zona.addEventListener("drop", (e) => {
    e.preventDefault();
    zona.classList.remove("arrastando");
    void processar([...(e.dataTransfer?.files ?? [])]);
  });
  inputArquivos.addEventListener("change", () => void processar([...(inputArquivos.files ?? [])]));
  inputPasta.addEventListener("change", () => void processar([...(inputPasta.files ?? [])]));
}
