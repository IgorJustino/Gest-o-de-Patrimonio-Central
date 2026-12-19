import { consolidar, montarRelatorioConsolidacao, type ResultadoConsolidacao } from "../../nucleo/consolidacao.js";
import { gerarXlsxAbas } from "../../nucleo/exportacao.js";
import { enderecoFavorito } from "../coleta-sharepoint.js";
import type { EntradaConsolidar, MensagemConsolidar } from "../consolidar-worker.js";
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
          "Ele lista as bibliotecas do site, baixa todas as planilhas e entrega um único zip, com uma pasta por posto. Nada é enviado a outro lugar.",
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
      zona,
      el("p", {}, btnPasta),
      inputArquivos,
      inputPasta,
      status,
      resultado,
    ),
  );

  let ocupado = false;
  async function processar(arquivos: File[]): Promise<void> {
    if (ocupado || arquivos.length === 0) return;
    ocupado = true;
    limparElemento(resultado);
    status.textContent = `Abrindo ${arquivos.length} arquivo(s)…`;
    const inicio = performance.now();
    try {
      const entradas: EntradaConsolidar[] = [];
      for (const a of arquivos) entradas.push({ caminho: caminhoDe(a), bytes: await a.arrayBuffer() });
      const lidos = await new Promise<Extract<MensagemConsolidar, { tipo: "fim" }>>((resolver, rejeitar) => {
        const worker = new Worker("/consolidar-worker.js", { type: "module" });
        worker.addEventListener("message", (e: MessageEvent<MensagemConsolidar>) => {
          const m = e.data;
          if (m.tipo === "progresso") {
            status.textContent = `Lendo planilhas: ${m.feitos} de ${m.total}${m.atual ? ` — ${m.atual}` : ""}`;
          } else if (m.tipo === "fim") {
            worker.terminate();
            resolver(m);
          } else {
            worker.terminate();
            rejeitar(new Error(m.mensagem));
          }
        });
        worker.addEventListener("error", () => {
          worker.terminate();
          rejeitar(new Error("Falha ao ler os arquivos no navegador."));
        });
        worker.postMessage(entradas, entradas.map((x) => x.bytes));
      });
      if (lidos.arquivos.length === 0) {
        status.textContent = "";
        resultado.appendChild(caixaAviso("Nenhuma planilha (.xlsx, .xlsm, .xls ou .csv) encontrada nos arquivos escolhidos."));
        return;
      }
      status.textContent = "Consolidando…";
      const r = consolidar(lidos.arquivos);
      mostrarResultado(r, lidos.ignorados, (performance.now() - inicio) / 1000);
      status.textContent = "";
    } catch (erro) {
      status.textContent = "";
      resultado.appendChild(caixaErro(erro instanceof Error ? erro.message : "Erro ao consolidar."));
    } finally {
      ocupado = false;
      inputArquivos.value = "";
      inputPasta.value = "";
    }
  }

  function mostrarResultado(r: ResultadoConsolidacao, ignorados: string[], segundos: number): void {
    const cont = (s: string) => r.arquivos.filter((a) => a.situacao === s).length;
    const falhas = r.verificacoes.filter((v) => !v.ok);
    const linhas: Array<[string, string]> = [
      ["Planilhas encontradas", formatarNumero(r.arquivos.length)],
      ["Lidas", formatarNumero(cont("lido"))],
      ["Idênticas a outra (não incluídas)", formatarNumero(cont("repetido"))],
      ["Com erro de leitura", formatarNumero(cont("erro"))],
      ["Postos", formatarNumero(new Set(r.arquivos.map((a) => a.posto)).size)],
      ...r.tabelas.map((t): [string, string] => [
        `Tabela "${t.nome}"`,
        `${formatarNumero(t.linhas.length)} linhas · ${t.colunas.length} colunas · ${t.abas} abas`,
      ]),
      ["Patrimônios repetidos (conflitantes)", formatarNumero(r.repeticoes.filter((x) => x.tipo === "conflitante").length)],
      ["Conferência dos totais", falhas.length === 0 ? "OK" : `FALHA (${falhas.map((f) => f.descricao).join("; ")})`],
      ["Tempo", `${segundos.toFixed(1)} s`],
    ];
    const tabela = el(
      "table",
      { classe: "tabela" },
      el("tbody", {}, ...linhas.map(([k, v]) => el("tr", {}, el("th", { texto: k }), el("td", { texto: v })))),
    );
    const btn = el("button", { texto: "Baixar tabela geral (Excel)", attrs: { type: "button" } });
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = "Gerando o Excel…";
      try {
        const geradoEm = new Date().toLocaleString("pt-BR");
        const blob = await gerarXlsxAbas(montarRelatorioConsolidacao(r, geradoEm));
        baixar(`consolidacao-postos-${new Date().toISOString().slice(0, 10)}.xlsx`, blob);
      } catch (erro) {
        resultado.appendChild(caixaErro(erro instanceof Error ? erro.message : "Erro ao gerar o Excel."));
      } finally {
        btn.disabled = false;
        btn.textContent = "Baixar tabela geral (Excel)";
      }
    });
    resultado.append(tabela, el("div", { classe: "acoes" }, btn));
    if (falhas.length > 0) resultado.appendChild(caixaErro("A conferência dos totais falhou: veja a aba Resumo do Excel."));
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
