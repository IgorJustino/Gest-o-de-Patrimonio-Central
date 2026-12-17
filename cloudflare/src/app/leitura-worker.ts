import { lerArquivo } from "../nucleo/leitura.js";
import type { Fonte } from "../tipos.js";
import { leitorNavegador } from "./leitor-navegador.js";

export interface MensagemLeitura {
  nome: string;
  bytes: Uint8Array | ArrayBuffer;
  fonte: Fonte;
}

self.addEventListener("message", async (evento: MessageEvent<MensagemLeitura>) => {
  try {
    const { nome, bytes, fonte } = evento.data;
    const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const leitura = await lerArquivo(nome, buffer, fonte, leitorNavegador);
    self.postMessage(leitura);
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : "Erro desconhecido ao ler a planilha.";
    self.postMessage({ erro: mensagem });
  }
});
