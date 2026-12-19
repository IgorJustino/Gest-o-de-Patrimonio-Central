// Faz, fora da tela principal, todo o trabalho da tela Consolidar: abre zips, enxuga e lê as
// planilhas, consolida e gera o Excel. As linhas ficam aqui; a tela recebe só o resumo.
// Nada é enviado à rede.
import { unzipSync } from "fflate";
import {
  consolidar,
  montarRelatorioConsolidacao,
  reduzirArquivo,
  resumirConsolidacao,
  type ArquivoLido,
  type OpcoesConsolidacao,
  type ResultadoConsolidacao,
  type ResumoConsolidacao,
} from "../nucleo/consolidacao.js";
import { gerarXlsxAbas } from "../nucleo/exportacao.js";
import { montarListaAcervo, type ListaAcervo } from "../nucleo/lista-acervo.js";
import { lerCsvBruto } from "../nucleo/leitura.js";
import { enxugarXlsx } from "./coleta-sharepoint.js";
import { leitorNavegador } from "./leitor-navegador.js";

export interface EntradaConsolidar {
  caminho: string;
  bytes: ArrayBuffer;
}

export type PedidoConsolidar =
  | { tipo: "consolidar"; entradas: EntradaConsolidar[]; opcoes: OpcoesConsolidacao }
  | { tipo: "gerar"; geradoEm: string };

export type MensagemConsolidar =
  | { tipo: "progresso"; texto: string; feitos?: number; total?: number; atual?: string }
  | { tipo: "fim"; resumo: ResumoConsolidacao; ignorados: string[]; lista: ListaAcervo }
  | { tipo: "xlsx"; blob: Blob }
  | { tipo: "erro"; mensagem: string };

const PLANILHA = /\.(xlsx|xlsm|xls|csv)$/i;

async function sha256(dados: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", dados as BufferSource);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Datas de modificação do _coleta.csv gerado pelo favorito do SharePoint. */
function lerManifesto(dados: Uint8Array): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const l of lerCsvBruto(dados).slice(1)) {
    const [caminho, modificado] = l.celulas;
    if (caminho) mapa.set(caminho, modificado ?? "");
  }
  return mapa;
}

function enviar(m: MensagemConsolidar): void {
  self.postMessage(m);
}

let ultimo: ResultadoConsolidacao | null = null;

async function lerTudo(entradas: EntradaConsolidar[], opcoes: OpcoesConsolidacao): Promise<{ arquivos: ArquivoLido[]; ignorados: string[] }> {
  const planilhas: Array<{ caminho: string; dados: Uint8Array }> = [];
  const ignorados: string[] = [];
  let manifesto = new Map<string, string>();
  for (const entrada of entradas) {
    const dados = new Uint8Array(entrada.bytes);
    if (/\.zip$/i.test(entrada.caminho)) {
      const prefixo = entradas.length > 1 ? `${entrada.caminho.replace(/\.zip$/i, "")}/` : "";
      for (const [nome, bytes] of Object.entries(unzipSync(dados))) {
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
  for (const [i, p] of planilhas.entries()) {
    enviar({ tipo: "progresso", texto: `Lendo planilhas: ${i} de ${planilhas.length}`, feitos: i, total: planilhas.length, atual: p.caminho });
    const base: ArquivoLido = {
      caminho: p.caminho,
      tamanho: p.dados.length,
      sha256: await sha256(p.dados),
      abas: [],
      modificado: manifesto.get(p.caminho) ?? manifesto.get(p.caminho.split("/").slice(1).join("/")) ?? "",
    };
    try {
      if (/\.xls$/i.test(p.caminho)) {
        base.erro = "Formato .xls (Excel antigo) não é lido: abra no Excel e salve como .xlsx.";
      } else if (/\.csv$/i.test(p.caminho)) {
        base.abas = [{ nome: "CSV", linhas: lerCsvBruto(p.dados).map((l) => l.celulas) }];
      } else {
        // Enxugar antes de ler: modelos com milhares de linhas de fórmula vazias ficam leves.
        const enxuto = await enxugarXlsx(p.dados, opcoes.abasPreferidas);
        for (const nome of await leitorNavegador.nomesAbas(enxuto.dados)) {
          base.abas.push({ nome, linhas: await leitorNavegador.linhas(enxuto.dados, nome) });
        }
      }
    } catch (erro) {
      base.erro = erro instanceof Error ? erro.message : "Não foi possível ler o arquivo.";
    }
    arquivos.push(reduzirArquivo(base, opcoes));
  }
  return { arquivos, ignorados };
}

self.addEventListener("message", async (evento: MessageEvent<PedidoConsolidar>) => {
  const pedido = evento.data;
  try {
    if (pedido.tipo === "consolidar") {
      ultimo = null;
      const { arquivos, ignorados } = await lerTudo(pedido.entradas, pedido.opcoes);
      enviar({ tipo: "progresso", texto: "Consolidando…" });
      ultimo = consolidar(arquivos, pedido.opcoes);
      enviar({ tipo: "fim", resumo: resumirConsolidacao(ultimo), ignorados, lista: montarListaAcervo(ultimo) });
    } else {
      if (!ultimo) throw new Error("Nada consolidado ainda.");
      enviar({ tipo: "progresso", texto: "Gerando o Excel… (pode levar alguns minutos com muitas linhas)" });
      enviar({ tipo: "xlsx", blob: await gerarXlsxAbas(montarRelatorioConsolidacao(ultimo, pedido.geradoEm)) });
    }
  } catch (erro) {
    enviar({ tipo: "erro", mensagem: erro instanceof Error ? erro.message : "Erro ao processar os arquivos." });
  }
});
