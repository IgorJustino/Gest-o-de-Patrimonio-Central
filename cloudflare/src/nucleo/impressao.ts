import type { Fonte } from "../tipos.js";

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

function ordenarChaves(valor: unknown): unknown {
  if (Array.isArray(valor)) {
    return valor.map(ordenarChaves);
  }
  if (valor !== null && typeof valor === "object") {
    const entrada = valor as Record<string, unknown>;
    const ordenado: Record<string, unknown> = {};
    for (const chave of Object.keys(entrada).sort()) {
      ordenado[chave] = ordenarChaves(entrada[chave]);
    }
    return ordenado;
  }
  return valor;
}

async function lerStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const leitor = stream.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) {
      break;
    }
    partes.push(value);
    total += value.byteLength;
  }
  const resultado = new Uint8Array(total);
  let deslocamento = 0;
  for (const parte of partes) {
    resultado.set(parte, deslocamento);
    deslocamento += parte.byteLength;
  }
  return resultado;
}

function escreverStream(
  bytes: Uint8Array,
  transform: ReadableWritablePair<Uint8Array, BufferSource>,
): ReadableStream<Uint8Array> {
  const copia = new Uint8Array(bytes);
  return new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(copia);
      controller.close();
    },
  }).pipeThrough(transform);
}

/** Calcula o digest SHA-256 em hexadecimal minúsculo. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copia = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copia);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Impressão digital da configuração relevante da fonte (16 primeiros hexadecimais). */
export async function impressaoFonte(
  fonte: Pick<Fonte, "abas" | "linhaCabecalho" | "colunas">,
): Promise<string> {
  const configuracao = JSON.stringify(
    ordenarChaves({
      abas: fonte.abas,
      linhaCabecalho: fonte.linhaCabecalho,
      colunas: fonte.colunas,
    }),
  );
  const hex = await sha256Hex(ENCODER.encode(configuracao));
  return hex.slice(0, 16);
}

/** Compacta texto UTF-8 em gzip. */
export async function compactar(texto: string): Promise<Uint8Array> {
  const stream = escreverStream(ENCODER.encode(texto), new CompressionStream("gzip"));
  return lerStream(stream);
}

/** Descompacta bytes gzip para texto UTF-8. */
export async function descompactar(bytes: Uint8Array): Promise<string> {
  const stream = escreverStream(bytes, new DecompressionStream("gzip"));
  const saida = await lerStream(stream);
  return DECODER.decode(saida);
}
