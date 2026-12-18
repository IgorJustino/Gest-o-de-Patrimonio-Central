import { tratarLogin, tratarLogout, verificarSessao } from "./autenticacao.js";
import {
  tratarApagarColeta,
  tratarConcluirColeta,
  tratarCriarColeta,
  tratarDescartarColeta,
  tratarEnviarAlteracoes,
  tratarEnviarRetrato,
  tratarExportarAlteracoes,
  tratarListarAlteracoes,
  tratarListarColetas,
  tratarObterRetrato,
} from "./coletas.js";
import type { Env } from "./env.js";
import { tratarEstado, tratarExcluirFonte, tratarSalvarFonte } from "./fontes.js";
import { erroJson, validarInteiroPositivo } from "./http.js";

const METODOS_MUTAVEIS = new Set(["POST", "PUT", "DELETE"]);

function decodificarParametro(valor: string): string | null {
  try {
    return decodeURIComponent(valor);
  } catch {
    return null;
  }
}

async function rotearApi(request: Request, env: Env, caminho: string): Promise<Response> {
  const metodo = request.method.toUpperCase();

  if (METODOS_MUTAVEIS.has(metodo) && request.headers.get("X-Requested-With") !== "central") {
    return erroJson("Cabeçalho X-Requested-With inválido ou ausente.", 403);
  }

  if (metodo === "POST" && caminho === "/api/login") {
    return tratarLogin(request, env);
  }
  if (metodo === "POST" && caminho === "/api/logout") {
    return tratarLogout();
  }

  const autenticado = await verificarSessao(request, env.SEGREDO_SESSAO);
  if (!autenticado) {
    return erroJson("Sessão inválida ou expirada.", 401);
  }

  if (metodo === "GET" && caminho === "/api/estado") {
    return tratarEstado(env);
  }

  const mFonte = /^\/api\/fontes\/([^/]+)$/.exec(caminho);
  if (mFonte) {
    const id = decodificarParametro(mFonte[1]!);
    if (id === null) {
      return erroJson("Identificador de fonte inválido.", 400);
    }
    if (metodo === "PUT") {
      return tratarSalvarFonte(request, env, id);
    }
    if (metodo === "DELETE") {
      return tratarExcluirFonte(env, id);
    }
  }

  const mRetratoGet = /^\/api\/retratos\/([^/]+)\/([^/]+)$/.exec(caminho);
  if (mRetratoGet && metodo === "GET") {
    const fonte = decodificarParametro(mRetratoGet[1]!);
    const coletaRaw = decodificarParametro(mRetratoGet[2]!);
    if (fonte === null || coletaRaw === null) {
      return erroJson("Parâmetro inválido na URL.", 400);
    }
    const coletaId = validarInteiroPositivo(coletaRaw);
    if (coletaId === null) {
      return erroJson("Identificador de coleta inválido.", 400);
    }
    return tratarObterRetrato(env, fonte, coletaId);
  }

  if (caminho === "/api/coletas") {
    if (metodo === "POST") {
      return tratarCriarColeta(request, env);
    }
    if (metodo === "GET") {
      return tratarListarColetas(request, env);
    }
  }

  const mColeta = /^\/api\/coletas\/([^/]+)$/.exec(caminho);
  if (mColeta && metodo === "DELETE") {
    const coletaRaw = decodificarParametro(mColeta[1]!);
    const coletaId = coletaRaw === null ? null : validarInteiroPositivo(coletaRaw);
    if (coletaId === null) {
      return erroJson("Identificador de coleta inválido.", 400);
    }
    return tratarApagarColeta(env, coletaId);
  }

  const mColetaAcao = /^\/api\/coletas\/([^/]+)\/(retrato|alteracoes|concluir|descartar)$/.exec(caminho);
  if (mColetaAcao) {
    const coletaRaw = decodificarParametro(mColetaAcao[1]!);
    const coletaId = coletaRaw === null ? null : validarInteiroPositivo(coletaRaw);
    if (coletaId === null) {
      return erroJson("Identificador de coleta inválido.", 400);
    }
    const acao = mColetaAcao[2]!;
    if (acao === "retrato" && metodo === "PUT") {
      return tratarEnviarRetrato(request, env, coletaId);
    }
    if (acao === "alteracoes" && metodo === "POST") {
      return tratarEnviarAlteracoes(request, env, coletaId);
    }
    if (acao === "concluir" && metodo === "POST") {
      return tratarConcluirColeta(env, coletaId);
    }
    if (acao === "descartar" && metodo === "POST") {
      return tratarDescartarColeta(env, coletaId);
    }
  }

  if (metodo === "GET" && caminho === "/api/alteracoes") {
    return tratarListarAlteracoes(request, env);
  }
  if (metodo === "GET" && caminho === "/api/alteracoes/exportar") {
    return tratarExportarAlteracoes(request, env);
  }

  return erroJson("Rota não encontrada.", 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    try {
      return await rotearApi(request, env, url.pathname);
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      console.error("Erro interno na API:", url.pathname, mensagem);
      return erroJson("Erro interno do servidor.", 500);
    }
  },
};
