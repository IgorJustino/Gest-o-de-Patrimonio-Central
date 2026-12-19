// Lê, fora da tela principal, os arquivos escolhidos na tela Consolidar: abre zips, calcula o
// SHA-256 de cada planilha e devolve as linhas de todas as abas. Nada é enviado à rede.
import { unzipSync } from "fflate";
import { lerCsvBruto } from "../nucleo/leitura.js";
import type { ArquivoLido } from "../nucleo/consolidacao.js";
import { leitorNavegador } from "./leitor-navegador.js";

export interface EntradaConsolidar {
  caminho: string;
  bytes: ArrayBuffer;
}

export type MensagemConsolidar =
  | { tipo: "progresso"; feitos: number; total: number; atual: string }
  | { tipo: "fim"; arquivos: ArquivoLido[]; ignorados: string[] }
  | { tipo: "erro"; mensagem: string };

const PLANILHA = /\.(xlsx|xlsm|xls|csv)$/i;

async function sha256(dados: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", dados as BufferSource);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Datas de modificação do _coleta.csv gerado pelo favorito do SharePoint. */
function lerManifesto(dados: Uint8Array): Map<string, string> {
  const mapa = new Map<string, string>();
  const linhas = lerCsvBruto(dados);
  for (const l of linhas.slice(1)) {
    const [caminho, modificado] = l.celulas;
    if (caminho) mapa.set(caminho, modificado ?? "");
  }
  return mapa;
}

function enviar(m: MensagemConsolidar): void {
  self.postMessage(m);
}

self.addEventListener("message", async (evento: MessageEvent<EntradaConsolidar[]>) => {
  try {
    const planilhas: Array<{ caminho: string; dados: Uint8Array }> = [];
    const ignorados: string[] = [];
    let manifesto = new Map<string, string>();
    for (const entrada of evento.data) {
      const dados = new Uint8Array(entrada.bytes);
      if (/\.zip$/i.test(entrada.caminho)) {
        const prefixo = evento.data.length > 1 ? `${entrada.caminho.replace(/\.zip$/i, "")}/` : "";
        const conteudo = unzipSync(dados);
        for (const [nome, bytes] of Object.entries(conteudo)) {
          if (nome.endsWith("/")) continue;
          const base = nome.split("/").pop() ?? "";
          if (base === "_coleta.csv") manifesto = lerManifesto(bytes);
          else if (base.startsWith("~$")) ignorados.push(`${prefixo}${nome} (arquivo temporário do Excel)`);
          else if (PLANILHA.test(nome)) planilhas.push({ caminho: `${prefixo}${nome}`, dados: bytes });
          else ignorados.push(`${prefixo}${nome}`);
        }
      } else if (PLANILHA.test(entrada.caminho)) {
        planilhas.push({ caminho: entrada.caminho, dados });
      } else {
        ignorados.push(entrada.caminho);
      }
    }

    const arquivos: ArquivoLido[] = [];
    let feitos = 0;
    for (const p of planilhas) {
      enviar({ tipo: "progresso", feitos, total: planilhas.length, atual: p.caminho });
      const relativo = p.caminho.includes("/") ? p.caminho : p.caminho;
      const base: ArquivoLido = {
        caminho: p.caminho,
        tamanho: p.dados.length,
        sha256: await sha256(p.dados),
        abas: [],
        modificado: manifesto.get(relativo) ?? manifesto.get(p.caminho.split("/").slice(1).join("/")) ?? "",
      };
      try {
        if (/\.xls$/i.test(p.caminho)) {
          base.erro = "Formato .xls (Excel antigo) não é lido: abra no Excel e salve como .xlsx.";
        } else if (/\.csv$/i.test(p.caminho)) {
          base.abas = [{ nome: "CSV", linhas: lerCsvBruto(p.dados).map((l) => l.celulas) }];
        } else {
          for (const nome of await leitorNavegador.nomesAbas(p.dados)) {
            base.abas.push({ nome, linhas: await leitorNavegador.linhas(p.dados, nome) });
          }
        }
      } catch (erro) {
        base.erro = erro instanceof Error ? erro.message : "Não foi possível ler o arquivo.";
      }
      arquivos.push(base);
      feitos++;
    }
    enviar({ tipo: "progresso", feitos, total: planilhas.length, atual: "" });
    enviar({ tipo: "fim", arquivos, ignorados });
  } catch (erro) {
    enviar({ tipo: "erro", mensagem: erro instanceof Error ? erro.message : "Erro ao ler os arquivos." });
  }
});
