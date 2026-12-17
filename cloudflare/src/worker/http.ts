const ID_VALIDO = /^[a-z0-9_-]{1,40}$/;
const ID_RESERVADO = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

export function json(dados: unknown, status = 200, cabecalhos?: HeadersInit): Response {
  const headers = new Headers(cabecalhos);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(dados), { status, headers });
}

export function erroJson(mensagem: string, status: number): Response {
  return json({ erro: mensagem }, status);
}

export async function lerJsonCorpo(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const dados: unknown = await request.json();
    if (typeof dados !== "object" || dados === null || Array.isArray(dados)) {
      return null;
    }
    return dados as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function validarIdFonte(id: string): string | null {
  if (!ID_VALIDO.test(id)) {
    return "Identificador de fonte inválido.";
  }
  if (ID_RESERVADO.test(id)) {
    return "Identificador de fonte é um nome reservado no Windows.";
  }
  return null;
}

export function validarIdConsulta(id: string): boolean {
  return ID_VALIDO.test(id);
}

export function validarInteiroPositivo(texto: string): number | null {
  if (!/^\d+$/.test(texto)) {
    return null;
  }
  const n = Number(texto);
  if (!Number.isSafeInteger(n) || n < 1) {
    return null;
  }
  return n;
}
