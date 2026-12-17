import { CAMPOS, type Campo, type Fonte } from "../../tipos.js";
import { excluirFonte, salvarFonte } from "../api.js";
import { cabecalhoPagina, el, envolverTabela, limparElemento } from "../dom.js";
import type { ContextoApp } from "./comum.js";

const MODELO_CPAT: Fonte = {
  id: "cpat",
  nome: "CPAT - SERE",
  abas: ["Inventário ATIVO", "Inventário"],
  linhaCabecalho: null,
  colunas: {
    patrimonio: ["Número"],
    descricao: ["Descrição"],
    localizacao: ["Localização"],
    unidade: ["Unidade responsável", "Unidade Respósavel", "Unidade Responsavel"],
    situacao: ["Estado"],
  },
};

function dividirLista(texto: string, separador: string): string[] {
  return texto
    .split(separador)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function renderizarPlanilhas(container: HTMLElement, ctx: ContextoApp): void {
  const btnNova = el("button", {
    classe: "compacto",
    texto: "+ Nova planilha",
    attrs: { type: "button" },
  });

  container.appendChild(
    cabecalhoPagina("Planilhas", {
      subtitulo: "Configuração de fontes, abas e mapeamento de colunas",
      acoes: [btnNova],
    }),
  );

  const areaFeedback = el("div");
  container.appendChild(areaFeedback);

  const thead = el(
    "thead",
    {},
    el(
      "tr",
      {},
      el("th", { texto: "ID" }),
      el("th", { texto: "Nome" }),
      el("th", { texto: "Abas" }),
      el("th", { texto: "Cabeçalho" }),
      el("th", { texto: "Colunas" }),
      el("th", { texto: "Ações" }),
    ),
  );
  const tbody = el("tbody");

  if (ctx.estado.fontes.length === 0) {
    tbody.appendChild(
      el(
        "tr",
        {},
        el("td", {
          classe: "suave",
          texto: "Nenhuma planilha cadastrada.",
          attrs: { colspan: "6" },
        }),
      ),
    );
  } else {
    for (const f of ctx.estado.fontes) {
      const btnEditar = el("button", {
        classe: "secundario compacto",
        texto: "Editar",
        attrs: { type: "button" },
      });
      btnEditar.addEventListener("click", () => {
        preencherFormulario(f, true);
        tituloForm.scrollIntoView({ behavior: "smooth", block: "start" });
      });

      const btnExcluir = el("button", {
        classe: "perigo secundario compacto",
        texto: "Excluir",
        attrs: { type: "button" },
      });
      btnExcluir.addEventListener("click", async () => {
        if (!window.confirm(`Excluir a planilha '${f.nome}' (${f.id})?`)) {
          return;
        }
        limparElemento(areaFeedback);
        try {
          await excluirFonte(f.id);
          await ctx.recarregarEstado();
          ctx.irPara("#/planilhas");
        } catch (erro) {
          ctx.tratarErro(erro, areaFeedback);
        }
      });

      const resumoColunas = Object.entries(f.colunas)
        .map(([c, vals]) => `${CAMPOS[c as Campo] ?? c}: ${(vals ?? []).join(" | ")}`)
        .join("; ");

      tbody.appendChild(
        el(
          "tr",
          {},
          el("td", { classe: "mono", texto: f.id }),
          el("td", { texto: f.nome }),
          el("td", { texto: f.abas.length > 0 ? f.abas.join(", ") : "automática" }),
          el("td", { texto: f.linhaCabecalho ? `linha ${f.linhaCabecalho}` : "automático" }),
          el("td", { classe: "suave", texto: resumoColunas }),
          el("td", {}, el("div", { classe: "acoes" }, btnEditar, btnExcluir)),
        ),
      );
    }
  }
  container.appendChild(envolverTabela(el("table", {}, thead, tbody)));

  const tituloForm = el("h2", { texto: "Cadastrar ou editar planilha" });
  container.appendChild(tituloForm);

  const inpId = el("input", {
    attrs: { type: "text", placeholder: "ex.: cpat", required: "required" },
  }) as HTMLInputElement;
  const inpNome = el("input", {
    attrs: { type: "text", placeholder: "ex.: CPAT - SERE", required: "required" },
  }) as HTMLInputElement;
  const inpAbas = el("input", {
    attrs: { type: "text", placeholder: "Separadas por vírgula (vazio = automático)" },
  }) as HTMLInputElement;
  const inpCabecalho = el("input", {
    attrs: { type: "number", min: "1", placeholder: "Vazio = automático" },
  }) as HTMLInputElement;

  const inputsCampos: Record<Campo, HTMLInputElement> = {
    patrimonio: el("input", {
      attrs: { type: "text", placeholder: "Nomes separados por |", required: "required" },
    }) as HTMLInputElement,
    descricao: el("input", {
      attrs: { type: "text", placeholder: "Nomes separados por |" },
    }) as HTMLInputElement,
    localizacao: el("input", {
      attrs: { type: "text", placeholder: "Nomes separados por |" },
    }) as HTMLInputElement,
    unidade: el("input", {
      attrs: { type: "text", placeholder: "Nomes separados por |" },
    }) as HTMLInputElement,
    situacao: el("input", {
      attrs: { type: "text", placeholder: "Nomes separados por |" },
    }) as HTMLInputElement,
  };

  function preencherFormulario(fonte: Fonte, bloquearId: boolean): void {
    inpId.value = fonte.id;
    inpId.disabled = bloquearId;
    inpNome.value = fonte.nome;
    inpAbas.value = fonte.abas.join(", ");
    inpCabecalho.value = fonte.linhaCabecalho ? String(fonte.linhaCabecalho) : "";
    for (const campo of Object.keys(CAMPOS) as Campo[]) {
      inputsCampos[campo].value = (fonte.colunas[campo] ?? []).join(" | ");
    }
    tituloForm.textContent = bloquearId ? `Editar planilha: ${fonte.id}` : "Cadastrar planilha";
  }

  function limparFormulario(): void {
    inpId.value = "";
    inpId.disabled = false;
    inpNome.value = "";
    inpAbas.value = "";
    inpCabecalho.value = "";
    for (const campo of Object.keys(CAMPOS) as Campo[]) {
      inputsCampos[campo].value = "";
    }
    tituloForm.textContent = "Cadastrar ou editar planilha";
  }

  btnNova.addEventListener("click", () => {
    limparFormulario();
    tituloForm.scrollIntoView({ behavior: "smooth", block: "start" });
    inpId.focus();
  });

  const btnModelo = el("button", {
    classe: "secundario",
    texto: "Usar modelo CPAT",
    attrs: { type: "button" },
  });
  btnModelo.addEventListener("click", () => {
    const jaExiste = ctx.estado.fontes.some((f) => f.id === MODELO_CPAT.id);
    preencherFormulario(MODELO_CPAT, jaExiste);
  });

  const btnLimpar = el("button", {
    classe: "secundario",
    texto: "Limpar",
    attrs: { type: "button" },
  });
  btnLimpar.addEventListener("click", limparFormulario);

  const btnSalvar = el("button", {
    texto: "Salvar",
    attrs: { type: "submit" },
  }) as HTMLButtonElement;

  const grade = el(
    "div",
    { classe: "formulario-grade" },
    el("label", {}, "Identificador (a-z, 0-9, _, -)", inpId),
    el("label", {}, "Nome", inpNome),
    el("label", {}, "Abas (separadas por vírgula)", inpAbas),
    el("label", {}, "Linha do cabeçalho (vazio = automático)", inpCabecalho),
    el("div", { classe: "separador-form", texto: "Mapeamento de colunas (sinônimos separados por |)" }),
    ...(Object.entries(CAMPOS) as Array<[Campo, string]>).map(([campo, rotulo]) =>
      el("label", { classe: "campo-largo" }, rotulo, inputsCampos[campo]),
    ),
  );

  const form = el(
    "form",
    {},
    grade,
    el("div", { classe: "acoes" }, btnSalvar, btnModelo, btnLimpar),
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    limparElemento(areaFeedback);
    btnSalvar.disabled = true;

    const id = inpId.value.trim();
    const nome = inpNome.value.trim();
    const abas = dividirLista(inpAbas.value, ",");
    const cabTexto = inpCabecalho.value.trim();
    const linhaCabecalho = cabTexto ? Number(cabTexto) : null;

    const colunas: Partial<Record<Campo, string[]>> = {};
    for (const campo of Object.keys(CAMPOS) as Campo[]) {
      const lista = dividirLista(inputsCampos[campo].value, "|");
      if (lista.length > 0) {
        colunas[campo] = lista;
      }
    }

    try {
      await salvarFonte({ id, nome, abas, linhaCabecalho, colunas });
      await ctx.recarregarEstado();
      limparFormulario();
      ctx.irPara("#/planilhas");
    } catch (erro) {
      ctx.tratarErro(erro, areaFeedback);
      btnSalvar.disabled = false;
    }
  });

  container.appendChild(form);
}
