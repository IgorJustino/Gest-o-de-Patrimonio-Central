import { compararRetrato } from "../../nucleo/diferenca.js";
import { impressaoFonte, sha256Hex } from "../../nucleo/impressao.js";
import {
  CAMPOS,
  type Campo,
  type Coleta,
  type Diferenca,
  type Estado,
  type Fonte,
  type Leitura,
  type Retrato,
} from "../../tipos.js";
import { baixarRetratoBytes, ErroApi } from "../api.js";
import {
  cabecalhoPagina,
  caixaAviso,
  caixaErro,
  el,
  envolverTabela,
  formatarData,
  formatarNumero,
  limparElemento,
} from "../dom.js";
import { descompactar } from "../../nucleo/impressao.js";
import { publicarColeta } from "../publicacao.js";
import { extrairMensagemErro, type ContextoApp } from "./comum.js";

const MAX_AMOSTRA = 20;
export const MENSAGEM_ERRO_CARREGAR_ATUAL =
  "Não foi possível carregar a coleta atual desta planilha; tente novamente.";

export interface LeitorRetratoAnterior {
  obterRetrato(fonte: string, coletaId: number): Retrato | null;
  carregarParaEstado(estado: Estado): Promise<unknown>;
}

export async function resolverRetratoAnterior(
  fonte: Fonte & { atual: Coleta | null },
  retratos: LeitorRetratoAnterior,
): Promise<Retrato | null> {
  if (!fonte.atual) {
    return null;
  }
  const emCache = retratos.obterRetrato(fonte.id, fonte.atual.id);
  if (emCache) {
    return emCache;
  }
  try {
    await retratos.carregarParaEstado({ fontes: [fonte] });
  } catch {
    throw new Error(MENSAGEM_ERRO_CARREGAR_ATUAL);
  }
  const carregado = retratos.obterRetrato(fonte.id, fonte.atual.id);
  if (!carregado) {
    throw new Error(MENSAGEM_ERRO_CARREGAR_ATUAL);
  }
  return carregado;
}

function lerNoWorker(
  arquivo: File,
  bytes: Uint8Array,
  fonte: Fonte,
  aoTempo: (segundos: number) => void,
): Promise<Leitura> {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/leitura-worker.js", { type: "module" });
    const inicio = performance.now();
    const timer = window.setInterval(() => {
      aoTempo((performance.now() - inicio) / 1000);
    }, 100);

    const encerrar = () => {
      window.clearInterval(timer);
      worker.terminate();
    };

    worker.addEventListener("message", (evento: MessageEvent<Leitura | { erro: string }>) => {
      encerrar();
      const dados = evento.data;
      if (dados && typeof dados === "object" && "erro" in dados) {
        reject(new Error(dados.erro));
      } else {
        resolve(dados);
      }
    });

    worker.addEventListener("error", (evento) => {
      encerrar();
      reject(new Error(evento.message || "Falha ao ler a planilha em segundo plano."));
    });

    worker.postMessage({ nome: arquivo.name, bytes, fonte });
  });
}

/** Retrato da coleta anterior à substituída: a nova versão é comparada com ele. */
async function carregarRetratoBase(fonte: string, base: number | null): Promise<Retrato | null> {
  if (base === null) return null;
  try {
    const bytes = await baixarRetratoBytes(fonte, base, `base-${base}`);
    return JSON.parse(await descompactar(bytes)) as Retrato;
  } catch {
    throw new Error("Não foi possível carregar a coleta anterior; envie a planilha como uma coleta nova.");
  }
}

export function renderizarEnviar(
  container: HTMLElement,
  ctx: ContextoApp,
  opcoes: { fonte?: string; substituir?: number } = {},
): void {
  const fonteSubstituida = opcoes.substituir === undefined
    ? undefined
    : ctx.estado.fontes.find((f) => f.id === opcoes.fonte && f.atual?.id === opcoes.substituir);
  const substituida = fonteSubstituida?.atual ?? null;

  container.appendChild(
    cabecalhoPagina(substituida ? "Substituir planilha" : "Enviar planilha", {
      subtitulo: "A leitura e a comparação ocorrem no navegador antes da publicação",
    }),
  );
  if (opcoes.substituir !== undefined && !substituida) {
    container.appendChild(caixaAviso(
      "Essa coleta não é mais a mais recente da planilha e não pode ser substituída. Envie como uma coleta nova.",
    ));
  }

  if (ctx.estado.fontes.length === 0) {
    container.appendChild(
      caixaAviso("Nenhuma planilha configurada. Cadastre uma fonte em Planilhas antes de enviar."),
    );
    return;
  }

  const passo1 = el(
    "span",
    { classe: "passo ativo" },
    el("span", { classe: "passo-num", texto: "1" }),
    "Selecionar arquivo",
  );
  const passo2 = el(
    "span",
    { classe: "passo" },
    el("span", { classe: "passo-num", texto: "2" }),
    "Conferir prévia",
  );
  const passo3 = el(
    "span",
    { classe: "passo" },
    el("span", { classe: "passo-num", texto: "3" }),
    "Publicar",
  );
  container.appendChild(el("div", { classe: "passos" }, passo1, passo2, passo3));

  function definirEtapa(etapa: 1 | 2 | 3): void {
    passo1.className = etapa === 1 ? "passo ativo" : "passo concluido";
    passo2.className = etapa === 2 ? "passo ativo" : etapa > 2 ? "passo concluido" : "passo";
    passo3.className = etapa === 3 ? "passo ativo" : "passo";
  }

  const selFonte = el("select") as HTMLSelectElement;
  for (const f of ctx.estado.fontes) {
    selFonte.appendChild(el("option", { texto: `${f.nome} (${f.id})`, attrs: { value: f.id } }));
  }
  if (opcoes.fonte && ctx.estado.fontes.some((f) => f.id === opcoes.fonte)) {
    selFonte.value = opcoes.fonte;
  }
  if (substituida) selFonte.disabled = true;

  const inputArquivo = el("input", {
    attrs: {
      type: "file",
      accept: ".xlsx,.xlsm,.csv",
      hidden: "hidden",
    },
  }) as HTMLInputElement;

  const zonaSoltar = el(
    "div",
    { classe: "zona-soltar" },
    el("p", { texto: "Arraste uma planilha (.xlsx, .xlsm ou .csv) para esta área ou clique para selecionar." }),
    el("button", {
      classe: "secundario compacto",
      texto: "Selecionar arquivo",
      attrs: { type: "button" },
    }),
  );

  const painelEnvio = el(
    "div",
    { classe: "painel" },
    el("label", {}, "Planilha de destino", selFonte),
    inputArquivo,
    zonaSoltar,
  );
  if (substituida && fonteSubstituida) {
    container.appendChild(el("div", { classe: "aviso-substituicao" },
      el("strong", { texto: "Substituindo: " }),
      document.createTextNode(
        `${fonteSubstituida.nome}, arquivo ${substituida.arquivoNome} ` +
        `(enviado em ${formatarData(substituida.concluidaEm ?? substituida.criadaEm)}). ` +
        "A nova versão é comparada com a coleta anterior a ele; ao publicar, a coleta antiga " +
        "e as alterações dela são apagadas do banco.",
      ),
    ));
  }
  container.appendChild(painelEnvio);

  const areaStatus = el("div");
  const areaPrevia = el("div");
  container.appendChild(areaStatus);
  container.appendChild(areaPrevia);

  function limparPrevia(): void {
    limparElemento(areaStatus);
    limparElemento(areaPrevia);
    inputArquivo.value = "";
    definirEtapa(1);
  }

  async function processarArquivo(arquivo: File): Promise<void> {
    limparElemento(areaStatus);
    limparElemento(areaPrevia);
    definirEtapa(1);

    const fonte = ctx.estado.fontes.find((f) => f.id === selFonte.value);
    if (!fonte) return;

    const statusTexto = el("p", { classe: "suave", texto: "Lendo a planilha…" });
    areaStatus.appendChild(statusTexto);

    try {
      const bytes = new Uint8Array(await arquivo.arrayBuffer());
      const leitura = await lerNoWorker(arquivo, bytes, fonte, (seg) => {
        statusTexto.textContent = `Lendo a planilha… ${seg.toFixed(1).replace(".", ",")} s`;
      });

      const [sha256, impFonte] = await Promise.all([
        sha256Hex(bytes),
        impressaoFonte(fonte),
      ]);
      const impressao = `${sha256}:${impFonte}`;

      limparElemento(areaStatus);

      if (fonte.atual && fonte.atual.impressao === impressao) {
        areaStatus.appendChild(caixaAviso(substituida
          ? "Este arquivo é idêntico ao que está sendo substituído."
          : "Arquivo sem alteração desde a última coleta."));
        return;
      }

      const anterior = substituida
        ? await carregarRetratoBase(fonte.id, substituida.base)
        : await resolverRetratoAnterior(fonte, ctx.retratos);
      const diferenca = compararRetrato(anterior, leitura);

      definirEtapa(2);
      exibirPrevia({
        fonte,
        arquivo,
        bytes,
        sha256,
        impressao,
        leitura,
        diferenca,
      });
    } catch (erro) {
      limparElemento(areaStatus);
      areaStatus.appendChild(caixaErro(extrairMensagemErro(erro)));
    }
  }

  function exibirPrevia(dados: {
    fonte: Fonte & { atual: { id: number } | null };
    arquivo: File;
    bytes: Uint8Array;
    sha256: string;
    impressao: string;
    leitura: Leitura;
    diferenca: Diferenca;
  }): void {
    const { fonte, arquivo, bytes, sha256, impressao, leitura, diferenca } = dados;

    areaPrevia.appendChild(el("h2", { texto: "Prévia da coleta" }));
    areaPrevia.appendChild(
      el(
        "p",
        { classe: "suave" },
        `Arquivo: ${arquivo.name} · Aba: ${leitura.aba ?? "CSV"} · Cabeçalho: linha ${leitura.linhaCabecalho}`,
      ),
    );

    const faixaKpis = el("div", { classe: "faixa-kpis" });
    const resumo: Array<[string, number]> = [
      ["Itens", leitura.itens.length],
      ["Incluídos", diferenca.incluidos],
      ["Retirados", diferenca.removidos],
      ["Alterados", diferenca.alterados],
      ["Sem número", leitura.semNumero],
      ["Repetidos", leitura.repetidos],
      ["Vagos", leitura.vagos],
    ];
    for (const [rotulo, valor] of resumo) {
      faixaKpis.appendChild(
        el(
          "div",
          { classe: "kpi-item" },
          el("div", { classe: "kpi-rotulo", texto: rotulo }),
          el("div", { classe: "kpi-valor", texto: formatarNumero(valor) }),
        ),
      );
    }
    areaPrevia.appendChild(faixaKpis);

    areaPrevia.appendChild(el("h3", { texto: "Mapeamento de colunas" }));
    const tbMapa = el("tbody");
    for (const [campo, rotulo] of Object.entries(CAMPOS) as Array<[Campo, string]>) {
      tbMapa.appendChild(
        el(
          "tr",
          {},
          el("th", { attrs: { scope: "row" }, texto: rotulo }),
          el("td", { texto: leitura.mapa[campo] ?? "—" }),
        ),
      );
    }
    areaPrevia.appendChild(
      envolverTabela(
        el(
          "table",
          {},
          el("thead", {}, el("tr", {}, el("th", { texto: "Campo" }), el("th", { texto: "Coluna na planilha" }))),
          tbMapa,
        ),
      ),
    );

    for (const aviso of diferenca.avisos) {
      areaPrevia.appendChild(caixaAviso(aviso));
    }

    let chkConfirmar: HTMLInputElement | null = null;
    if (diferenca.bloqueio) {
      const caixa = caixaErro(diferenca.bloqueio);
      chkConfirmar = el("input", { attrs: { type: "checkbox" } }) as HTMLInputElement;
      const lbl = el(
        "label",
        { classe: "marcar marcar-confirmacao" },
        chkConfirmar,
        "Publicar mesmo assim",
      );
      caixa.appendChild(lbl);
      areaPrevia.appendChild(caixa);
    }

    const incluidos = diferenca.alteracoes.filter((a) => a.tipo === "incluido").slice(0, MAX_AMOSTRA);
    const removidos = diferenca.alteracoes.filter((a) => a.tipo === "removido").slice(0, MAX_AMOSTRA);
    const alterados = diferenca.alteracoes.filter((a) => a.tipo === "alterado").slice(0, MAX_AMOSTRA);

    if (incluidos.length > 0) {
      const det = el("details", {}, el("summary", { texto: `Amostra de incluídos (${incluidos.length})` }));
      const ul = el("ul", { classe: "lista-simples" });
      for (const a of incluidos) ul.appendChild(el("li", { texto: a.chave }));
      det.appendChild(ul);
      areaPrevia.appendChild(det);
    }

    if (removidos.length > 0) {
      const det = el("details", {}, el("summary", { texto: `Amostra de retirados (${removidos.length})` }));
      const ul = el("ul", { classe: "lista-simples" });
      for (const a of removidos) ul.appendChild(el("li", { texto: a.chave }));
      det.appendChild(ul);
      areaPrevia.appendChild(det);
    }

    if (alterados.length > 0) {
      const det = el("details", {}, el("summary", { texto: `Amostra de alterados (${alterados.length})` }));
      const tbAlt = el("tbody");
      for (const a of alterados) {
        const cel = el("td");
        cel.appendChild(el("del", { texto: a.antes ?? "" }));
        cel.appendChild(document.createTextNode(" → "));
        cel.appendChild(el("ins", { texto: a.depois ?? "" }));
        tbAlt.appendChild(
          el(
            "tr",
            {},
            el("td", { classe: "mono", texto: a.chave }),
            el("td", { texto: a.campo ?? "" }),
            cel,
          ),
        );
      }
      det.appendChild(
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
                el("th", { texto: "Patrimônio" }),
                el("th", { texto: "Coluna" }),
                el("th", { texto: "Antes → depois" }),
              ),
            ),
            tbAlt,
          ),
        ),
      );
      areaPrevia.appendChild(det);
    }

    const btnPublicar = el("button", {
      texto: substituida ? "Substituir coleta" : "Publicar coleta",
      attrs: { type: "button" },
    }) as HTMLButtonElement;
    const btnCancelar = el("button", {
      classe: "secundario",
      texto: "Cancelar",
      attrs: { type: "button" },
    }) as HTMLButtonElement;

    if (chkConfirmar) {
      btnPublicar.disabled = true;
      chkConfirmar.addEventListener("change", () => {
        btnPublicar.disabled = !chkConfirmar!.checked;
      });
    }

    btnCancelar.addEventListener("click", limparPrevia);

    btnPublicar.addEventListener("click", async () => {
      definirEtapa(3);
      btnPublicar.disabled = true;
      btnCancelar.disabled = true;
      limparElemento(areaStatus);
      const progresso = el("p", { classe: "suave", texto: "Iniciando publicação…" });
      areaStatus.appendChild(progresso);

      try {
        await publicarColeta(
          {
            fonte: fonte.id,
            base: substituida ? substituida.base : fonte.atual?.id ?? null,
            substitui: substituida?.id ?? null,
            arquivoNome: arquivo.name,
            tamanho: bytes.byteLength,
            sha256,
            impressao,
            leitura,
            diferenca,
          },
          {
            aoProgresso: (etapa) => {
              progresso.textContent = etapa;
            },
          },
        );
        await ctx.recarregarEstado();
        ctx.irPara("#/coletas");
      } catch (erro) {
        definirEtapa(2);
        limparElemento(areaStatus);
        if (erro instanceof ErroApi && erro.status === 409) {
          try {
            await ctx.recarregarEstado();
          } catch {
            // Preserva a mensagem de conflito original caso a recarga falhe.
          }
        }
        ctx.tratarErro(erro, areaStatus);
        btnCancelar.disabled = false;
        btnPublicar.disabled = chkConfirmar ? !chkConfirmar.checked : false;
      }
    });

    areaPrevia.appendChild(el("div", { classe: "acoes" }, btnPublicar, btnCancelar));
  }

  zonaSoltar.addEventListener("click", () => inputArquivo.click());
  zonaSoltar.addEventListener("dragover", (e) => {
    e.preventDefault();
    zonaSoltar.classList.add("arrastando");
  });
  zonaSoltar.addEventListener("dragleave", () => {
    zonaSoltar.classList.remove("arrastando");
  });
  zonaSoltar.addEventListener("drop", (e) => {
    e.preventDefault();
    zonaSoltar.classList.remove("arrastando");
    const arquivo = e.dataTransfer?.files?.[0];
    if (arquivo) void processarArquivo(arquivo);
  });
  inputArquivo.addEventListener("change", () => {
    const arquivo = inputArquivo.files?.[0];
    if (arquivo) void processarArquivo(arquivo);
  });
}
