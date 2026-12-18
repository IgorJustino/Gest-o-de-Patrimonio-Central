import { classificarCarga, OPCOES_CARGA_PADRAO } from "../../nucleo/cadastro.js";
import type { Estado, FonteDaCarga, ResultadoCarga, TipoOcorrenciaSimulada } from "../../tipos.js";
import type { DadosCriarCarga } from "../api.js";
import { publicarCarga } from "../carga-envio.js";
import { cabecalhoPagina, el, formatarData, formatarNumero } from "../dom.js";
import { faixaIndicadores } from "./cadastro.js";
import type { ContextoApp } from "./comum.js";
import { exportarOcorrenciasXlsx, ROTULOS_OCORRENCIAS, tabelaOcorrencias } from "./ocorrencias.js";

const FONTE_PRINCIPAL_PADRAO = "cpat";
const MAX_AMOSTRA = 50;

export function renderizarCarga(container: HTMLElement, ctx: ContextoApp): void {
  container.appendChild(cabecalhoPagina("Carga do cadastro", {
    subtitulo: "A simulação ocorre no navegador e não grava dados. O cadastro é atualizado somente após a confirmação da carga.",
  }));

  const principal = el("select");
  const colunaConta = el("input", { attrs: { type: "text", value: OPCOES_CARGA_PADRAO.colunaConta, required: "" } });
  const contaAcervo = el("input", { attrs: { type: "text", value: OPCOES_CARGA_PADRAO.contaAcervo, required: "" } });
  const complementares = el("div", { classe: "carga-complementares" });
  const escolhasComplementares = new Map<string, boolean>();
  const aviso = el("div");
  const status = el("div", { attrs: { "aria-live": "polite" } });
  const previa = el("div");
  const controles = el("fieldset", { classe: "formulario-grade carga-controles" },
    el("label", {}, "Fonte principal", principal),
    el("label", {}, "Coluna da conta", colunaConta),
    el("label", {}, "Conta do acervo", contaAcervo),
    el("fieldset", { classe: "carga-grupo-fontes" }, el("legend", { texto: "Fontes complementares" }), complementares),
    el("div", { classe: "acoes" }, el("button", { texto: "Simular", attrs: { type: "submit" } })),
  );
  const form = el("form", {}, controles);
  container.appendChild(el("div", {}, form, aviso, status, previa));

  function selecionarComplementar(fonte: Estado["fontes"][number]): boolean {
    return fonte.id !== principal.value && fonte.atual !== null &&
      (escolhasComplementares.get(fonte.id) ?? fonte.id !== "biblioteca-cgph");
  }

  function atualizarComplementares(): void {
    const fontes = ctx.estado.fontes.filter((fonte) => fonte.id !== principal.value);
    complementares.replaceChildren();
    for (const fonte of fontes) {
      const caixa = el("input", { attrs: { type: "checkbox" } });
      caixa.checked = selecionarComplementar(fonte);
      caixa.disabled = !fonte.atual;
      caixa.addEventListener("change", () => escolhasComplementares.set(fonte.id, caixa.checked));
      complementares.appendChild(el("label", { classe: "marcar" },
        caixa, fonte.atual ? fonte.nome : `${fonte.nome} (sem coleta atual)`,
      ));
    }
    if (fontes.length === 0) complementares.appendChild(el("span", { texto: "Nenhuma fonte complementar configurada." }));

    aviso.replaceChildren();
    if (!ctx.estado.fontes.find((fonte) => fonte.id === principal.value)?.atual) {
      aviso.appendChild(el("div", { classe: "aviso" },
        "A fonte principal selecionada está sem coleta atual. ",
        el("a", { texto: "Enviar planilha", attrs: { href: "#/enviar" } }),
      ));
    }
  }

  function atualizarFontes(selecao: string): void {
    principal.replaceChildren(...ctx.estado.fontes.map((fonte) =>
      el("option", { texto: fonte.nome, attrs: { value: fonte.id } }),
    ));
    if (!ctx.estado.fontes.some((fonte) => fonte.id === selecao)) {
      const opcao = el("option", { texto: `${selecao.toUpperCase()} (sem coleta atual)`, attrs: { value: selecao } });
      principal.insertBefore(opcao, principal.firstChild);
    }
    principal.value = selecao;
    atualizarComplementares();
  }

  function limparSimulacao(): void {
    previa.replaceChildren();
    status.replaceChildren();
  }

  function fonteDaCarga(fonte: Estado["fontes"][number]): FonteDaCarga {
    const coleta = fonte.atual;
    const retrato = coleta && ctx.retratos.obterRetrato(fonte.id, coleta.id);
    if (!coleta || !retrato) throw new Error(`Não foi possível carregar a coleta atual de ${fonte.nome}.`);
    return { fonte: fonte.id, coleta: coleta.id, retrato };
  }

  function mostrarSimulacao(
    simulacao: ResultadoCarga,
    fontes: Pick<DadosCriarCarga, "fontePrincipal" | "coletaPrincipal" | "complementares">,
  ): void {
    const { resumo, ocorrencias } = simulacao;
    const amostra = ocorrencias.slice(0, MAX_AMOSTRA);
    const porTipo = (Object.keys(resumo.porTipo) as TipoOcorrenciaSimulada[])
      .map((tipo): [TipoOcorrenciaSimulada, string] => [tipo, ROTULOS_OCORRENCIAS[tipo]]);
    const confirmar = el("button", { texto: "Confirmar carga", attrs: { type: "button" } });
    previa.appendChild(el("div", {},
      el("h2", { texto: "Resultado da simulação" }),
      faixaIndicadores([
        ["Bens", resumo.bens], ["Acervo", resumo.acervo], ["Números vagos", resumo.vagos], ["Ocorrências", resumo.ocorrencias],
      ]),
      el("h3", { texto: "Ocorrências por tipo" }),
      faixaIndicadores(porTipo.map(([tipo, rotulo]) => [rotulo, resumo.porTipo[tipo]])),
    ));

    const acoes = el("div", { classe: "acoes" }, confirmar);
    if (amostra.length) {
      const exportar = el("button", { classe: "secundario", texto: "Exportar ocorrências em Excel", attrs: { type: "button" } });
      const feedback = el("div");
      const nomesFontes = ctx.nomesFontes;
      previa.appendChild(el("div", {},
        el("h3", { texto: `Amostra de ocorrências (${formatarNumero(amostra.length)} de ${formatarNumero(ocorrencias.length)})` }),
        tabelaOcorrencias(amostra, nomesFontes),
        feedback,
      ));
      exportar.addEventListener("click", async () => {
        exportar.disabled = true;
        feedback.replaceChildren();
        try {
          await exportarOcorrenciasXlsx("ocorrencias-simuladas.xlsx", ocorrencias, nomesFontes);
        } catch (erro) {
          if (feedback.isConnected) ctx.tratarErro(erro, feedback);
        } finally {
          exportar.disabled = false;
        }
      });
      acoes.appendChild(exportar);
    }

    const envio = el("div", { attrs: { "aria-live": "polite" } });
    previa.appendChild(el("div", {}, acoes, envio));
    confirmar.addEventListener("click", async () => {
      confirmar.disabled = true;
      controles.disabled = true;
      const texto = el("p", { classe: "suave" });
      const barra = el("progress", { classe: "progresso-carga", attrs: { "aria-label": "Progresso da carga" } });
      envio.replaceChildren(texto, barra);
      try {
        const carga = await publicarCarga(fontes, simulacao, {
          aoProgresso: ({ etapa, concluidas, total }) => {
            texto.textContent = etapa;
            barra.max = total;
            barra.value = concluidas;
          },
        });
        previa.replaceChildren(
          el("h2", { texto: `Carga ${formatarNumero(carga.id)} concluída` }),
          el("p", { classe: "suave", texto: formatarData(carga.concluidaEm) }),
          faixaIndicadores([
            ["Incluídos", carga.incluidos], ["Alterados", carga.alterados],
            ["Ausentes", carga.ausentes], ["Reaparecidos", carga.reaparecidos],
          ]),
          el("div", { classe: "acoes" },
            el("a", { classe: "botao compacto", texto: "Ver cadastro", attrs: { href: "#/cadastro" } }),
            el("a", { classe: "botao compacto", texto: "Ver ocorrências", attrs: { href: "#/ocorrencias" } }),
          ),
        );
      } catch (erro) {
        envio.replaceChildren();
        if (envio.isConnected) ctx.tratarErro(erro, envio);
        confirmar.remove();
      } finally {
        controles.disabled = false;
      }
    });
  }

  atualizarFontes(FONTE_PRINCIPAL_PADRAO);
  principal.addEventListener("change", atualizarComplementares);
  form.addEventListener("input", limparSimulacao);
  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    if (controles.disabled) return;
    limparSimulacao();
    controles.disabled = true;
    const selecao = principal.value;
    status.appendChild(el("p", { classe: "suave", texto: "Carregando as coletas atuais…" }));
    try {
      await ctx.recarregarEstado();
      if (!status.isConnected) return;
      atualizarFontes(selecao);
      status.replaceChildren();
      const fontePrincipal = ctx.estado.fontes.find((fonte) => fonte.id === selecao);
      if (!fontePrincipal?.atual) return;
      const atual = fonteDaCarga(fontePrincipal);
      const extras = ctx.estado.fontes.filter(selecionarComplementar).map(fonteDaCarga);
      const simulacao = classificarCarga(atual, extras, { colunaConta: colunaConta.value, contaAcervo: contaAcervo.value });
      mostrarSimulacao(simulacao, {
        fontePrincipal: atual.fonte,
        coletaPrincipal: atual.coleta,
        complementares: extras.map(({ fonte, coleta }) => ({ fonte, coleta })),
      });
    } catch (erro) {
      status.replaceChildren();
      if (status.isConnected) ctx.tratarErro(erro, status);
    } finally {
      controles.disabled = false;
    }
  });
}
