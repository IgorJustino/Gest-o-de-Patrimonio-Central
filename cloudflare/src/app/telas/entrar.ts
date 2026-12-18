import { entrar } from "../api.js";
import { caixaErro, el } from "../dom.js";
import { extrairMensagemErro } from "./comum.js";

export function renderizarEntrar(
  container: HTMLElement,
  aoEntrar: () => Promise<void>,
): void {
  // A consulta é aberta; a senha só libera enviar, substituir, apagar e fazer cargas.
  const cartao = el("div", { classe: "cartao-login" });

  const cab = el(
    "div",
    { classe: "login-cabecalho" },
    el("span", { classe: "marca-sigla", texto: "CP", attrs: { "aria-hidden": "true" } }),
    el(
      "div",
      {},
      el("h1", { texto: "Central de Planilhas" }),
      el("p", { texto: "Senha para enviar planilhas e alterar dados" }),
    ),
  );
  cartao.appendChild(cab);

  const areaErro = el("div");
  cartao.appendChild(areaErro);

  const inputSenha = el("input", {
    attrs: {
      type: "password",
      name: "senha",
      autocomplete: "current-password",
      placeholder: "Digite a senha de acesso",
      required: "required",
      autofocus: "autofocus",
    },
  }) as HTMLInputElement;

  const btnEntrar = el("button", {
    texto: "Entrar",
    attrs: { type: "submit" },
  }) as HTMLButtonElement;

  const form = el(
    "form",
    {},
    el("label", {}, "Senha de acesso", inputSenha),
    btnEntrar,
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    while (areaErro.firstChild) areaErro.removeChild(areaErro.firstChild);
    btnEntrar.disabled = true;
    btnEntrar.textContent = "Entrando…";
    try {
      await entrar(inputSenha.value);
      await aoEntrar();
    } catch (erro) {
      areaErro.appendChild(caixaErro(extrairMensagemErro(erro)));
      btnEntrar.disabled = false;
      btnEntrar.textContent = "Entrar";
      inputSenha.select();
    }
  });

  cartao.appendChild(form);
  cartao.appendChild(el("p", { classe: "login-voltar" },
    el("a", { texto: "← Voltar para a consulta", attrs: { href: "#/" } })));
  container.appendChild(cartao);
}
