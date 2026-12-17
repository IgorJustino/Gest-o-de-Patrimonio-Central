interface EntradaR2 {
  bytes: Uint8Array;
  httpMetadata?: R2HTTPMetadata;
  uploaded: Date;
}

async function lerParaBytes(
  value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
): Promise<Uint8Array> {
  if (value === null) {
    return new Uint8Array(0);
  }
  if (typeof value === "string") {
    return new TextEncoder().encode(value);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value.slice(0));
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  if (value instanceof Blob) {
    return new Uint8Array(await value.arrayBuffer());
  }
  const reader = value.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) {
      break;
    }
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    partes.push(bytes);
    total += bytes.byteLength;
  }
  const saida = new Uint8Array(total);
  let offset = 0;
  for (const parte of partes) {
    saida.set(parte, offset);
    offset += parte.byteLength;
  }
  return saida;
}

function criarR2Object(key: string, entrada: EntradaR2): R2Object {
  return {
    key,
    version: "v1",
    size: entrada.bytes.byteLength,
    etag: `"${entrada.bytes.byteLength}"`,
    httpEtag: `"${entrada.bytes.byteLength}"`,
    checksums: { toJSON: () => ({}) },
    uploaded: entrada.uploaded,
    httpMetadata: entrada.httpMetadata,
    customMetadata: {},
    storageClass: "Standard",
    writeHttpMetadata(headers: Headers) {
      if (entrada.httpMetadata?.contentType) {
        headers.set("Content-Type", entrada.httpMetadata.contentType);
      }
    },
  } as unknown as R2Object;
}

export class R2Falso {
  readonly objetos = new Map<string, EntradaR2>();

  async head(key: string): Promise<R2Object | null> {
    const entrada = this.objetos.get(key);
    return entrada ? criarR2Object(key, entrada) : null;
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const entrada = this.objetos.get(key);
    if (!entrada) {
      return null;
    }
    const copia = entrada.bytes.slice(0);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(copia);
        controller.close();
      },
    });
    const base = criarR2Object(key, entrada);
    return Object.assign(base, {
      body: stream,
      bodyUsed: false,
      async arrayBuffer(): Promise<ArrayBuffer> {
        return copia.buffer.slice(copia.byteOffset, copia.byteOffset + copia.byteLength);
      },
      async bytes(): Promise<Uint8Array> {
        return copia;
      },
      async text(): Promise<string> {
        return new TextDecoder().decode(copia);
      },
      async json<T = unknown>(): Promise<T> {
        return JSON.parse(new TextDecoder().decode(copia)) as T;
      },
      async blob(): Promise<Blob> {
        return new Blob([copia]);
      },
    }) as unknown as R2ObjectBody;
  }

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
    options?: R2PutOptions,
  ): Promise<R2Object> {
    const bytes = await lerParaBytes(value);
    const entrada: EntradaR2 = {
      bytes,
      httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
      uploaded: new Date(),
    };
    this.objetos.set(key, entrada);
    return criarR2Object(key, entrada);
  }

  async delete(keys: string | string[]): Promise<void> {
    const lista = Array.isArray(keys) ? keys : [keys];
    for (const key of lista) {
      this.objetos.delete(key);
    }
  }
}

export function criarR2Falso(): R2Falso & R2Bucket {
  return new R2Falso() as unknown as R2Falso & R2Bucket;
}
