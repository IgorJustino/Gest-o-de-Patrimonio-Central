import {
  CONTA_ACERVO,
  OPCOES_CONSOLIDACAO_PADRAO,
  type OpcoesConsolidacao,
  type ResumoConsolidacao,
} from "../../nucleo/consolidacao.js";
import { CONFIG_COLETA_PADRAO, enderecoFavorito } from "../coleta-sharepoint.js";
import type { EntradaConsolidar, MensagemConsolidar, PedidoConsolidar } from "../consolidar-worker.js";
import { cabecalhoPagina, caixaAviso, caixaErro, el, formatarNumero, limparElemento } from "../dom.js";
import { gravarLocal, lerLocal } from "../armazem-local.js";
import { botaoSalvarAcervo } from "./versoes.js";
import type { ContextoApp } from "./comum.js";
import {
  CHAVE_CONSOLIDAR,
  CHAVE_LISTA,
  CHAVE_LISTA_ANTERIOR,
  abasPostos,
  avisoLocal,
  caixaFavorito,
  favoritoInstalado,
  gravar,
  type ConsolidacaoSalva,
  type ListaSalva,
} from "./postos-comum.js";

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

function tamanho(bytes: number): string {
  return bytes >= 1e6 ? `${(bytes / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB` : `${Math.ceil(bytes / 1e3)} KB`;
}

type Etapa = 1 | 2 | 3 | 4;

// Só um worker por vez: ele guarda a consolidação inteira na memória, então é encerrado ao
// abrir a tela de novo ou ao sair dela (o resultado já ficou salvo no navegador).
let workerAtivo: Worker | null = null;
function encerrarWorker(): void {
  workerAtivo?.terminate();
  workerAtivo = null;
}
window.addEventListener("hashchange", () => {
  if (!/^#\/(postos\/)?consolidar\b/.test(location.hash)) encerrarWorker();
});

export function renderizarConsolidar(container: HTMLElement, _ctx: ContextoApp): void {
  const href = enderecoFavorito();
  let arquivos: File[] = [];
  let ocupado = false;
  encerrarWorker();
  let worker: Worker | null = null;
  let consolidadoCom: string | null = null;

  const passos = el("ol", { classe: "passos", attrs: { "aria-label": "Etapas da consolidação" } });
  function marcarEtapa(atual: Etapa): void {
    limparElemento(passos);
    ["Coletar", "Carregar", "Opções", "Resultado"].forEach((nome, i) => {
      const n = (i + 1) as Etapa;
      const feito = n < atual && (n !== 1 || favoritoInstalado("consolidar", href) || arquivos.length > 0);
      const li = el(
        "li",
        { classe: `passo${n === atual ? " ativo" : feito ? " concluido" : ""}` },
        el("span", { classe: "passo-num", texto: feito ? "✓" : String(n) }),
        ` ${nome}`,
      );
      if (n === atual) li.setAttribute("aria-current", "step");
      passos.appendChild(li);
    });
  }

  container.append(
    cabecalhoPagina("Consolidar inventários", {
      subtitulo: "Reúne as planilhas de inventário de todos os postos numa tabela geral em Excel, sem perder linha nem coluna",
    }),
    abasPostos("consolidar"),
    avisoLocal(),
    passos,
    caixaFavorito({
      id: "consolidar",
      rotulo: "Coletar planilhas dos postos",
      href,
      usar:
        `Abra o site dos postos no SharePoint, já conectado, e clique no favorito. Ele junta num único .zip as planilhas da pasta "${CONFIG_COLETA_PADRAO.pasta}" ` +
        `(biblioteca "${CONFIG_COLETA_PADRAO.biblioteca}"), pulando as pastas de histórico. Leva uns 10 minutos.`,
      pronto: "Abra o SharePoint dos postos, clique no favorito e carregue o .zip na etapa 2.",
      extra: el(
        "details",
        { classe: "fav-ajuda" },
        el("summary", { texto: "Alternativa sem favorito: baixar pelo próprio SharePoint" }),
        el("p", {
          classe: "fav-ajuda-lista",
          texto: `Na biblioteca "${CONFIG_COLETA_PADRAO.biblioteca}", abra a pasta "${CONFIG_COLETA_PADRAO.pasta}", selecione as pastas dos postos e clique em "Baixar". O SharePoint gera um .zip que esta tela também lê (deixe de fora as pastas de histórico).`,
        }),
      ),
      aoMudar: () => marcarEtapa(etapaAtual()),
    }),
  );

  // --- Etapa 2: carregar ---------------------------------------------------------------------
  const inputArquivos = el("input", {
    attrs: { type: "file", accept: ".zip,.xlsx,.xlsm,.xls,.csv", multiple: "multiple", hidden: "hidden" },
  }) as HTMLInputElement;
  const inputPasta = el("input", { attrs: { type: "file", hidden: "hidden" } }) as HTMLInputElement;
  inputPasta.setAttribute("webkitdirectory", "");
  const zona = el(
    "div",
    { classe: "zona-soltar", attrs: { tabindex: "0", role: "button", "aria-label": "Escolher o zip da coleta ou as planilhas" } },
    el("p", { texto: "Arraste aqui o .zip da coleta (ou várias planilhas), ou clique para escolher." }),
    el("span", { classe: "botao secundario compacto", texto: "Selecionar arquivos" }),
  );
  const btnPasta = el("button", { classe: "secundario compacto", texto: "Escolher uma pasta inteira", attrs: { type: "button" } });
  const selecionados = el("div");
  const painelCarregar = el(
    "section",
    { classe: "painel" },
    el("h2", { texto: "2. Carregar os arquivos da coleta" }),
    el("p", { classe: "suave", texto: "Os arquivos são lidos só neste navegador." }),
    zona,
    el("p", {}, btnPasta),
    selecionados,
    inputArquivos,
    inputPasta,
  );

  // --- Etapa 3: opções ------------------------------------------------------------------------
  const caixaAtivos = el("input", { attrs: { type: "checkbox", checked: "checked" } }) as HTMLInputElement;
  const caixaAcervo = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
  const btnConsolidar = el("button", { texto: "Consolidar planilhas", attrs: { type: "button" } });
  const opcao = (caixa: HTMLInputElement, titulo: string, descricao: string) =>
    el(
      "div",
      { classe: "cons-opcao" },
      el("label", { classe: "marcar" }, caixa, " ", el("strong", { texto: titulo })),
      el("p", { texto: descricao }),
    );
  const painelOpcoes = el(
    "section",
    { classe: "painel" },
    el("h2", { texto: "3. O que incluir na tabela geral" }),
    el(
      "div",
      { classe: "cons-opcoes-lista" },
      opcao(caixaAtivos, "Só bens ativos", "Deixa de fora os bens que já têm data de baixa. Quantos ficaram de fora aparece no resultado."),
      opcao(caixaAcervo, `Só acervo (conta SIAFI ${CONTA_ACERVO})`, "Inclui apenas obras de arte e peças de exposição (antigo grupo 44)."),
    ),
    btnConsolidar,
  );

  // --- Progresso e resultado --------------------------------------------------------------------
  const barra = el("progress", { classe: "progresso-carga" }) as HTMLProgressElement;
  const linhaProgresso = el("div", { classe: "cons-progresso-linha" });
  const arquivoProgresso = el("div", { classe: "mono suave cons-progresso-arquivo" });
  const painelProgresso = el(
    "section",
    { classe: "painel cons-progresso", attrs: { role: "status", "aria-live": "polite" } },
    linhaProgresso,
    barra,
    arquivoProgresso,
  );
  painelProgresso.hidden = true;
  const painelResultado = el("section", { classe: "painel cons-resultado" });
  painelResultado.hidden = true;
  container.append(painelCarregar, painelOpcoes, painelProgresso, painelResultado);

  function opcoesAtuais(): OpcoesConsolidacao {
    return { ...OPCOES_CONSOLIDACAO_PADRAO, soAtivos: caixaAtivos.checked, contas: caixaAcervo.checked ? [CONTA_ACERVO] : [] };
  }
  const assinatura = () =>
    `${arquivos.map((a) => `${caminhoDe(a)}:${a.size}`).join("|")}#${caixaAtivos.checked}#${caixaAcervo.checked}`;

  function etapaAtual(): Etapa {
    if (!painelResultado.hidden) return 4;
    if (arquivos.length > 0) return 3;
    return favoritoInstalado("consolidar", href) ? 2 : 1;
  }

  function atualizar(): void {
    limparElemento(selecionados);
    if (arquivos.length > 0) {
      const trocar = el("button", { classe: "secundario compacto", texto: "Trocar arquivos", attrs: { type: "button" } });
      trocar.disabled = ocupado;
      trocar.addEventListener("click", () => inputArquivos.click());
      const total = arquivos.reduce((s, a) => s + a.size, 0);
      selecionados.appendChild(
        el(
          "div",
          { classe: "cons-arquivos-selecionados" },
          el(
            "span",
            {},
            "📦 ",
            el("strong", { texto: arquivos.length === 1 ? caminhoDe(arquivos[0]!) : `${arquivos.length} arquivos selecionados` }),
            ` · ${tamanho(total)}`,
          ),
          trocar,
        ),
      );
    }
    btnConsolidar.disabled = ocupado || arquivos.length === 0;
    btnConsolidar.textContent =
      consolidadoCom && consolidadoCom !== assinatura() ? "Consolidar novamente" : "Consolidar planilhas";
    for (const c of [caixaAtivos, caixaAcervo, btnPasta]) c.disabled = ocupado;
    zona.setAttribute("aria-disabled", String(ocupado));
    marcarEtapa(etapaAtual());
  }

  function escolher(lista: File[]): void {
    if (ocupado || lista.length === 0) return;
    arquivos = lista;
    painelResultado.hidden = true;
    consolidadoCom = null;
    atualizar();
  }

  function pedir(pedido: PedidoConsolidar, transferir: Transferable[] = []): Promise<MensagemConsolidar> {
    if (!worker || worker !== workerAtivo) {
      encerrarWorker();
      worker = new Worker("/consolidar-worker.js", { type: "module" });
      workerAtivo = worker;
    }
    const w = worker;
    return new Promise((resolver, rejeitar) => {
      const aoMensagem = (e: MessageEvent<MensagemConsolidar>) => {
        const m = e.data;
        if (m.tipo === "progresso") {
          linhaProgresso.textContent = m.texto;
          arquivoProgresso.textContent = m.atual ?? "";
          if (m.total) {
            barra.max = m.total;
            barra.value = m.feitos ?? 0;
          } else {
            barra.removeAttribute("value");
          }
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
        rejeitar(new Error("Não foi possível ler os arquivos neste navegador (feche outras abas e tente de novo)."));
      };
      w.addEventListener("message", aoMensagem);
      w.addEventListener("error", aoErro);
      w.postMessage(pedido, transferir);
    });
  }

  async function consolidar(): Promise<void> {
    if (ocupado || arquivos.length === 0) return;
    ocupado = true;
    painelResultado.hidden = true;
    painelProgresso.hidden = false;
    linhaProgresso.textContent = `Abrindo ${arquivos.length} arquivo(s)…`;
    arquivoProgresso.textContent = "";
    barra.removeAttribute("value");
    atualizar();
    const inicio = performance.now();
    const opcoes = opcoesAtuais();
    // Mantém a tela ligada (e o computador acordado) enquanto lê; avisa antes de fechar a página.
    let trava: { release(): Promise<void> } | null = null;
    try {
      trava = await (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen") ?? null;
    } catch {
      trava = null;
    }
    const avisarSaida = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avisarSaida);
    try {
      const entradas: EntradaConsolidar[] = [];
      for (const a of arquivos) entradas.push({ caminho: caminhoDe(a), bytes: await a.arrayBuffer() });
      const m = await pedir({ tipo: "consolidar", entradas, opcoes }, entradas.map((x) => x.bytes));
      if (m.tipo !== "fim") return;
      consolidadoCom = assinatura();
      if (m.resumo.arquivos === 0) {
        mostrarResultado(m.resumo, m.ignorados, opcoes, (performance.now() - inicio) / 1000, null);
        return;
      }
      const salvo: ConsolidacaoSalva = {
        geradoEm: new Date().toISOString(),
        arquivo: arquivos.length === 1 ? caminhoDe(arquivos[0]!) : `${arquivos.length} arquivos`,
        soAtivos: opcoes.soAtivos,
        soAcervo: opcoes.contas.length > 0,
        resumo: m.resumo,
      };
      gravar(CHAVE_CONSOLIDAR, salvo);
      const lista: ListaSalva = { geradoEm: salvo.geradoEm, arquivo: salvo.arquivo, soAtivos: salvo.soAtivos, soAcervo: salvo.soAcervo, lista: m.lista };
      const velha = await lerLocal<ListaSalva>(CHAVE_LISTA).catch(() => null);
      if (velha?.lista && velha.geradoEm !== lista.geradoEm) await gravarLocal(CHAVE_LISTA_ANTERIOR, velha);
      const guardada = await gravarLocal(CHAVE_LISTA, lista);
      mostrarResultado(m.resumo, m.ignorados, opcoes, (performance.now() - inicio) / 1000, guardada ? lista : null);
    } catch (erro) {
      limparElemento(painelResultado);
      painelResultado.hidden = false;
      painelResultado.appendChild(caixaErro(erro instanceof Error ? erro.message : "Erro ao consolidar."));
    } finally {
      ocupado = false;
      painelProgresso.hidden = true;
      window.removeEventListener("beforeunload", avisarSaida);
      void trava?.release().catch(() => undefined);
      atualizar();
    }
  }

  function mostrarResultado(
    r: ResumoConsolidacao,
    ignorados: string[],
    opcoes: OpcoesConsolidacao,
    segundos: number,
    listaGuardada: ListaSalva | null,
  ): void {
    limparElemento(painelResultado);
    painelResultado.hidden = false;
    if (r.arquivos === 0) {
      painelResultado.appendChild(caixaAviso("Nenhuma planilha (.xlsx, .xlsm, .xls ou .csv) encontrada nos arquivos escolhidos."));
      return;
    }
    const btnExcel = el("button", { classe: "secundario", texto: "Baixar tabela geral (Excel)", attrs: { type: "button" } });
    btnExcel.addEventListener("click", async () => {
      if (ocupado) return;
      ocupado = true;
      btnExcel.disabled = true;
      btnExcel.setAttribute("aria-busy", "true");
      btnExcel.textContent = "Gerando o Excel…";
      painelProgresso.hidden = false;
      barra.removeAttribute("value");
      arquivoProgresso.textContent = "";
      atualizar();
      try {
        const m = await pedir({ tipo: "gerar", geradoEm: new Date().toLocaleString("pt-BR") });
        if (m.tipo === "xlsx") {
          baixar(`consolidacao-${opcoes.contas.length > 0 ? "acervo" : "postos"}-${new Date().toISOString().slice(0, 10)}.xlsx`, m.blob);
        }
      } catch (erro) {
        painelResultado.appendChild(caixaErro(erro instanceof Error ? erro.message : "Erro ao gerar o Excel."));
      } finally {
        ocupado = false;
        painelProgresso.hidden = true;
        btnExcel.disabled = false;
        btnExcel.removeAttribute("aria-busy");
        btnExcel.textContent = "Baixar tabela geral (Excel)";
        atualizar();
      }
    });
    const nova = el("button", { classe: "secundario", texto: "Nova consolidação", attrs: { type: "button" } });
    nova.addEventListener("click", () => {
      arquivos = [];
      consolidadoCom = null;
      painelResultado.hidden = true;
      worker?.terminate();
      worker = null;
      atualizar();
    });
    const linhasTotal = r.tabelas.reduce((s, t) => s + t.linhas, 0);
    const kpi = (rotulo: string, valor: string) =>
      el("div", { classe: "kpi-item" }, el("div", { classe: "kpi-rotulo", texto: rotulo }), el("div", { classe: "kpi-valor", texto: valor }));
    const detalhes: Array<[string, string]> = [
      ...r.tabelas.map((t): [string, string] => [
        `Tabela "${t.nome}"`,
        `${formatarNumero(t.linhas)} linhas · ${t.colunas} colunas · ${t.abas} abas`,
      ]),
      ["Planilhas repetidas (cópias ou versões antigas, contadas uma vez)", formatarNumero(r.repetidos)],
      ["Planilhas com erro de leitura", formatarNumero(r.erros)],
      ...(opcoes.soAtivos ? [["Bens baixados (deixados de fora)", formatarNumero(r.baixadas)] as [string, string]] : []),
      ...(opcoes.contas.length > 0
        ? [["Bens de outras contas (deixados de fora)", formatarNumero(r.outrasContas)] as [string, string]]
        : []),
      ...(r.contaPeloGrupo
        ? [["Incluídos pelo Grupo antigo 44 (Conta SIAFI com #N/A: revisar)", formatarNumero(r.contaPeloGrupo)] as [string, string]]
        : []),
      ["Patrimônios repetidos com dados diferentes", formatarNumero(r.conflitantes)],
    ];
    painelResultado.append(
      el("h2", { texto: "4. Resultado" }),
      el(
        "div",
        { classe: "cons-resultado-topo" },
        r.falhas.length === 0
          ? el("span", { classe: "cons-selo-ok", texto: "✓ Conferência dos totais OK: todas as linhas conferem" })
          : caixaErro(`Atenção: a conferência dos totais encontrou falhas (${r.falhas.join("; ")}). Veja a aba Resumo do Excel.`),
        el(
          "div",
          { classe: "acoes" },
          listaGuardada ? el("a", { classe: "botao", texto: "Ver o painel do acervo", attrs: { href: "#/postos/painel" } }) : "",
          listaGuardada ? botaoSalvarAcervo(listaGuardada) : "",
          btnExcel,
          nova,
        ),
      ),
      el(
        "div",
        { classe: "faixa-kpis" },
        kpi("Postos", formatarNumero(r.postos)),
        kpi("Planilhas lidas", formatarNumero(r.lidos)),
        kpi("Total de linhas", formatarNumero(linhasTotal)),
        kpi("Tempo", `${segundos.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`),
      ),
      el("table", { classe: "tabela" }, el("tbody", {}, ...detalhes.map(([k, v]) => el("tr", {}, el("th", { texto: k }), el("td", { texto: v }))))),
      linhasTotal > 100_000 ? el("p", { classe: "suave", texto: "Com muitas linhas, gerar o Excel pode levar alguns minutos." }) : "",
      ignorados.length > 0
        ? el(
            "details",
            { classe: "fav-ajuda" },
            el("summary", { texto: `${ignorados.length} arquivo(s) que não são planilhas foram ignorados` }),
            el("ul", { classe: "fav-ajuda-lista" }, ...ignorados.slice(0, 200).map((n) => el("li", { texto: n }))),
          )
        : "",
    );
    painelResultado.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  btnConsolidar.addEventListener("click", () => void consolidar());
  caixaAtivos.addEventListener("change", atualizar);
  caixaAcervo.addEventListener("change", atualizar);
  zona.addEventListener("click", () => {
    if (!ocupado) inputArquivos.click();
  });
  zona.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && !ocupado) {
      e.preventDefault();
      inputArquivos.click();
    }
  });
  btnPasta.addEventListener("click", () => inputPasta.click());
  zona.addEventListener("dragover", (e) => {
    e.preventDefault();
    zona.classList.add("arrastando");
  });
  zona.addEventListener("dragleave", () => zona.classList.remove("arrastando"));
  zona.addEventListener("drop", (e) => {
    e.preventDefault();
    zona.classList.remove("arrastando");
    escolher([...(e.dataTransfer?.files ?? [])]);
  });
  inputArquivos.addEventListener("change", () => {
    escolher([...(inputArquivos.files ?? [])]);
    inputArquivos.value = "";
  });
  inputPasta.addEventListener("change", () => {
    escolher([...(inputPasta.files ?? [])]);
    inputPasta.value = "";
  });
  atualizar();
}
