import type { Estado } from "../../tipos.js";
import { ErroApi } from "../api.js";
import type { GerenciadorRetratos } from "../retratos.js";

export interface ContextoApp {
  estado: Estado;
  retratos: GerenciadorRetratos;
  nomesFontes: Map<string, string>;
  recarregarEstado: () => Promise<void>;
  irPara: (hash: string) => void;
  tratarErro: (erro: unknown, container: HTMLElement) => void;
}

export function extrairMensagemErro(erro: unknown): string {
  if (erro instanceof Error && erro.message) {
    return erro.message;
  }
  return "Erro inesperado.";
}

export function ehErroNaoAutorizado(erro: unknown): boolean {
  return erro instanceof ErroApi && erro.status === 401;
}
