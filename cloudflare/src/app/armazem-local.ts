// Guarda dados grandes da área Postos (a lista do acervo) no IndexedDB deste navegador.
// Nada sai do computador; se o navegador não deixar, as telas seguem sem lembrar.
const BANCO = "central-postos";
const DEPOSITO = "dados";

function abrir(): Promise<IDBDatabase> {
  return new Promise((resolver, rejeitar) => {
    const pedido = indexedDB.open(BANCO, 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore(DEPOSITO);
    pedido.onsuccess = () => resolver(pedido.result);
    pedido.onerror = () => rejeitar(pedido.error);
  });
}

async function operar<T>(modo: IDBTransactionMode, fazer: (d: IDBObjectStore) => IDBRequest): Promise<T> {
  const banco = await abrir();
  try {
    return await new Promise<T>((resolver, rejeitar) => {
      // Só conta como feito quando a transação grava de fato (oncomplete), não no pedido.
      const transacao = banco.transaction(DEPOSITO, modo);
      const pedido = fazer(transacao.objectStore(DEPOSITO));
      transacao.oncomplete = () => resolver(pedido.result as T);
      transacao.onabort = () => rejeitar(transacao.error ?? pedido.error);
      transacao.onerror = () => rejeitar(transacao.error ?? pedido.error);
    });
  } finally {
    banco.close();
  }
}

export async function lerLocal<T>(chave: string): Promise<T | null> {
  try {
    return ((await operar<T | undefined>("readonly", (d) => d.get(chave))) ?? null) as T | null;
  } catch {
    return null;
  }
}

export async function gravarLocal(chave: string, valor: unknown): Promise<boolean> {
  try {
    await operar("readwrite", (d) => (valor === null ? d.delete(chave) : d.put(valor, chave)));
    return true;
  } catch {
    return false;
  }
}
