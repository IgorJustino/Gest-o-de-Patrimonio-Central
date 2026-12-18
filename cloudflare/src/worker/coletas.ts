import type { Alteracao, TipoAlteracao } from "../tipos.js";
import type { Env } from "./env.js";
import { mapearColeta, type LinhaColeta } from "./fontes.js";
import { erroJson, json, lerJsonCorpo, validarIdConsulta, validarInteiroPositivo } from "./http.js";

const LIMITE_RETRATO_BYTES = 50 * 1024 * 1024;
const MAX_ALTERACOES_CHAMADA = 500;
// O D1 aceita no máximo 100 parâmetros por instrução; cada alteração usa 8.
const MAX_LINHAS_POR_INSERT = 12;
const POR_PAGINA = 50;
const LIMITE_EXPORTACAO_ALTERACOES = 20000;
const LIMITE_COLETAS_MAX = 200;
const EXPIRACAO_PENDENTE_MS = 24 * 60 * 60 * 1000;
const TIPOS_VALIDOS = new Set<TipoAlteracao>(["incluido", "removido", "alterado"]);

function chaveRetrato(fonte: string, coletaId: number): string {
  return `retratos/${fonte}/${coletaId}.json.gz`;
}

async function buscarColeta(env: Env, id: number): Promise<LinhaColeta | null> {
  return env.DB.prepare(
    `SELECT id, fonte, criada_em, concluida_em, situacao, base, arquivo_nome,
            impressao, linhas, incluidos, removidos, alterados, avisos
     FROM coleta WHERE id = ?`,
  )
    .bind(id)
    .first<LinhaColeta>();
}

function validarInteiroNaoNegativo(valor: unknown): number | null {
  if (typeof valor !== "number" || !Number.isSafeInteger(valor) || valor < 0) {
    return null;
  }
  return valor;
}

function validarTextoOpcional(valor: unknown, max: number): string | null | undefined {
  if (valor === null || valor === undefined) {
    return null;
  }
  if (typeof valor !== "string" || valor.length > max) {
    return undefined;
  }
  return valor;
}

type ResultadoValidacaoAlteracao =
  | { ok: true; alteracao: Alteracao }
  | { ok: false; erro: string };

function validarAlteracao(item: unknown, indice: number): ResultadoValidacaoAlteracao {
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    return { ok: false, erro: `Alteração ${indice}: formato inválido.` };
  }
  const obj = item as Record<string, unknown>;
  if (typeof obj.chave !== "string" || obj.chave.length === 0 || obj.chave.length > 255) {
    return { ok: false, erro: `Alteração ${indice}: campo 'chave' inválido (obrigatório, até 255 caracteres).` };
  }
  if (typeof obj.busca !== "string" || obj.busca.length > 255) {
    return { ok: false, erro: `Alteração ${indice}: campo 'busca' inválido (até 255 caracteres).` };
  }
  if (typeof obj.tipo !== "string" || !TIPOS_VALIDOS.has(obj.tipo as TipoAlteracao)) {
    return { ok: false, erro: `Alteração ${indice}: campo 'tipo' inválido.` };
  }
  const campo = validarTextoOpcional(obj.campo, 120);
  if (campo === undefined) {
    return { ok: false, erro: `Alteração ${indice}: campo 'campo' inválido (até 120 caracteres).` };
  }
  const antes = validarTextoOpcional(obj.antes, 4000);
  if (antes === undefined) {
    return { ok: false, erro: `Alteração ${indice}: campo 'antes' inválido (até 4000 caracteres).` };
  }
  const depois = validarTextoOpcional(obj.depois, 4000);
  if (depois === undefined) {
    return { ok: false, erro: `Alteração ${indice}: campo 'depois' inválido (até 4000 caracteres).` };
  }
  return {
    ok: true,
    alteracao: {
      chave: obj.chave,
      busca: obj.busca,
      tipo: obj.tipo as TipoAlteracao,
      campo,
      antes,
      depois,
    },
  };
}

async function limparPendentesAntigas(env: Env, fonte: string): Promise<void> {
  const corte = new Date(Date.now() - EXPIRACAO_PENDENTE_MS).toISOString();
  const antigas = await env.DB.prepare(
    "UPDATE coleta SET situacao = 'descartada' WHERE fonte = ? AND situacao = 'pendente' AND criada_em < ? RETURNING id",
  )
    .bind(fonte, corte)
    .all<{ id: number }>();

  if (antigas.results.length === 0) {
    return;
  }

  const ids = antigas.results.map((r) => r.id);
  const declaracoes: D1PreparedStatement[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    const fatia = ids.slice(i, i + 90);
    const placeholders = fatia.map(() => "?").join(", ");
    declaracoes.push(
      env.DB.prepare(`DELETE FROM alteracao WHERE coleta IN (${placeholders})`).bind(...fatia),
    );
  }
  await env.DB.batch(declaracoes);

  const chaves = ids.map((id) => chaveRetrato(fonte, id));
  await env.RETRATOS.delete(chaves);
}

export async function tratarObterRetrato(env: Env, fonte: string, coletaId: number): Promise<Response> {
  if (!validarIdConsulta(fonte)) {
    return erroJson("Identificador de fonte inválido.", 400);
  }

  const objeto = await env.RETRATOS.get(chaveRetrato(fonte, coletaId));
  if (!objeto) {
    return erroJson("Retrato não encontrado.", 404);
  }

  return new Response(objeto.body, {
    status: 200,
    headers: {
      "Content-Type": "application/gzip",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

export async function tratarCriarColeta(request: Request, env: Env): Promise<Response> {
  const corpo = await lerJsonCorpo(request);
  if (!corpo) {
    return erroJson("Corpo JSON inválido.", 400);
  }

  if (typeof corpo.fonte !== "string" || !validarIdConsulta(corpo.fonte)) {
    return erroJson("Identificador de fonte inválido.", 400);
  }
  const fonte = corpo.fonte;

  let base: number | null = null;
  if (corpo.base !== null && corpo.base !== undefined) {
    if (typeof corpo.base !== "number" || !Number.isSafeInteger(corpo.base) || corpo.base < 1) {
      return erroJson("Campo 'base' inválido.", 400);
    }
    base = corpo.base;
  }

  if (typeof corpo.arquivoNome !== "string" || corpo.arquivoNome.trim().length === 0 || corpo.arquivoNome.length > 255) {
    return erroJson("Campo 'arquivoNome' inválido.", 400);
  }
  if (typeof corpo.impressao !== "string" || corpo.impressao.trim().length === 0 || corpo.impressao.length > 128) {
    return erroJson("Campo 'impressao' inválido.", 400);
  }

  const linhas = validarInteiroNaoNegativo(corpo.linhas);
  const incluidos = validarInteiroNaoNegativo(corpo.incluidos);
  const removidos = validarInteiroNaoNegativo(corpo.removidos);
  const alterados = validarInteiroNaoNegativo(corpo.alterados);
  if (linhas === null || incluidos === null || removidos === null || alterados === null) {
    return erroJson("Contagens de coleta devem ser inteiros não negativos.", 400);
  }

  const avisos = corpo.avisos ?? "";
  if (typeof avisos !== "string" || avisos.length > 20000) {
    return erroJson("Campo 'avisos' inválido.", 400);
  }

  const fonteExiste = await env.DB.prepare("SELECT id FROM fonte WHERE id = ?").bind(fonte).first<{ id: string }>();
  if (!fonteExiste) {
    return erroJson("Fonte não encontrada.", 404);
  }

  await limparPendentesAntigas(env, fonte);

  const atual = await env.DB.prepare(
    "SELECT id FROM coleta WHERE fonte = ? AND situacao = 'ok' ORDER BY id DESC LIMIT 1",
  )
    .bind(fonte)
    .first<{ id: number }>();
  const atualId = atual?.id ?? null;

  if (base !== atualId) {
    return erroJson("Outra publicação ocorreu; recalcule a diferença.", 409);
  }

  const agora = new Date().toISOString();
  const res = await env.DB.prepare(
    `INSERT INTO coleta (
       fonte, criada_em, concluida_em, situacao, base, arquivo_nome, impressao,
       linhas, incluidos, removidos, alterados, avisos
     ) VALUES (?, ?, NULL, 'pendente', ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      fonte,
      agora,
      base,
      corpo.arquivoNome.trim(),
      corpo.impressao.trim(),
      linhas,
      incluidos,
      removidos,
      alterados,
      avisos,
    )
    .run();

  return json({ id: res.meta.last_row_id }, 201);
}

async function lerCorpoLimitado(request: Request, limite: number): Promise<Uint8Array | "vazio" | "excedido"> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    const tamanhoHeader = Number(contentLength);
    if (Number.isFinite(tamanhoHeader) && tamanhoHeader > limite) {
      return "excedido";
    }
  }

  if (!request.body) {
    return "vazio";
  }

  const leitor = request.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await leitor.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > limite) {
      await leitor.cancel();
      return "excedido";
    }
    partes.push(value);
  }

  if (total === 0) {
    return "vazio";
  }

  const resultado = new Uint8Array(total);
  let deslocamento = 0;
  for (const parte of partes) {
    resultado.set(parte, deslocamento);
    deslocamento += parte.byteLength;
  }
  return resultado;
}

export async function tratarEnviarRetrato(request: Request, env: Env, coletaId: number): Promise<Response> {
  const coleta = await buscarColeta(env, coletaId);
  if (!coleta) {
    return erroJson("Coleta não encontrada.", 404);
  }
  if (coleta.situacao !== "pendente") {
    return erroJson("Somente coletas pendentes aceitam retrato.", 409);
  }

  const dados = await lerCorpoLimitado(request, LIMITE_RETRATO_BYTES);
  if (dados === "excedido") {
    return erroJson("Retrato excede o limite de 50 MB.", 413);
  }
  if (dados === "vazio") {
    return erroJson("Corpo da requisição vazio.", 400);
  }

  await env.RETRATOS.put(chaveRetrato(coleta.fonte, coleta.id), dados, {
    httpMetadata: { contentType: "application/gzip" },
  });

  return json({ ok: true });
}

export async function tratarEnviarAlteracoes(request: Request, env: Env, coletaId: number): Promise<Response> {
  const coleta = await buscarColeta(env, coletaId);
  if (!coleta) {
    return erroJson("Coleta não encontrada.", 404);
  }
  if (coleta.situacao !== "pendente") {
    return erroJson("Somente coletas pendentes aceitam alterações.", 409);
  }

  const corpo = await lerJsonCorpo(request);
  if (!corpo || !Array.isArray(corpo.alteracoes)) {
    return erroJson("Informe a lista 'alteracoes'.", 400);
  }
  if (corpo.alteracoes.length > MAX_ALTERACOES_CHAMADA) {
    return erroJson(`Máximo de ${MAX_ALTERACOES_CHAMADA} alterações por chamada.`, 400);
  }

  const validas: Alteracao[] = [];
  for (let i = 0; i < corpo.alteracoes.length; i++) {
    const res = validarAlteracao(corpo.alteracoes[i], i);
    if (!res.ok) {
      return erroJson(res.erro, 400);
    }
    validas.push(res.alteracao);
  }

  if (validas.length === 0) {
    return json({ inseridas: 0 });
  }

  const declaracoes: D1PreparedStatement[] = [];
  for (let i = 0; i < validas.length; i += MAX_LINHAS_POR_INSERT) {
    const fatia = validas.slice(i, i + MAX_LINHAS_POR_INSERT);
    const placeholders = fatia.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
    const params: unknown[] = [];
    for (const alt of fatia) {
      params.push(coleta.id, coleta.fonte, alt.chave, alt.busca, alt.tipo, alt.campo, alt.antes, alt.depois);
    }
    declaracoes.push(
      env.DB.prepare(
        `INSERT INTO alteracao (coleta, fonte, chave, busca, tipo, campo, antes, depois) VALUES ${placeholders}`,
      ).bind(...params),
    );
  }

  await env.DB.batch(declaracoes);
  return json({ inseridas: validas.length });
}

export async function tratarConcluirColeta(env: Env, coletaId: number): Promise<Response> {
  const coleta = await buscarColeta(env, coletaId);
  if (!coleta) {
    return erroJson("Coleta não encontrada.", 404);
  }
  if (coleta.situacao !== "pendente") {
    return erroJson("Somente coletas pendentes podem ser concluídas.", 409);
  }

  const retrato = await env.RETRATOS.head(chaveRetrato(coleta.fonte, coleta.id));
  if (!retrato) {
    return erroJson("Retrato ainda não enviado para esta coleta.", 400);
  }

  const concluidaEm = new Date().toISOString();
  const resultado = await env.DB.batch([
    env.DB.prepare(
      `UPDATE coleta
       SET situacao = 'ok', concluida_em = ?
       WHERE id = ?
         AND situacao = 'pendente'
         AND (
           SELECT c2.id
           FROM coleta c2
           WHERE c2.fonte = coleta.fonte AND c2.situacao = 'ok'
           ORDER BY c2.id DESC
           LIMIT 1
         ) IS base`,
    ).bind(concluidaEm, coleta.id),
  ]);

  if ((resultado[0]?.meta.changes ?? 0) !== 1) {
    return erroJson("Conflito ao concluir coleta: outra publicação ocorreu.", 409);
  }

  return json({ ok: true, concluidaEm });
}

export async function tratarDescartarColeta(env: Env, coletaId: number): Promise<Response> {
  const coleta = await buscarColeta(env, coletaId);
  if (!coleta) {
    return erroJson("Coleta não encontrada.", 404);
  }
  if (coleta.situacao === "ok") {
    return erroJson("Coleta já concluída não pode ser descartada.", 409);
  }

  if (coleta.situacao === "pendente") {
    const resultado = await env.DB.batch([
      env.DB.prepare("UPDATE coleta SET situacao = 'descartada' WHERE id = ? AND situacao = 'pendente'").bind(coleta.id),
      env.DB.prepare(
        `DELETE FROM alteracao
         WHERE coleta = ?
           AND EXISTS (SELECT 1 FROM coleta WHERE id = ? AND situacao = 'descartada')`,
      ).bind(coleta.id, coleta.id),
    ]);

    if ((resultado[0]?.meta.changes ?? 0) !== 1) {
      return erroJson("Coleta já concluída ou alterada; não pode ser descartada.", 409);
    }
  } else {
    await env.DB.prepare(
      `DELETE FROM alteracao
       WHERE coleta = ?
         AND EXISTS (SELECT 1 FROM coleta WHERE id = ? AND situacao = 'descartada')`,
    )
      .bind(coleta.id, coleta.id)
      .run();
  }

  await env.RETRATOS.delete(chaveRetrato(coleta.fonte, coleta.id));
  return json({ ok: true });
}

/**
 * DELETE /api/coletas/:id — apaga uma coleta enviada por engano.
 *
 * Uma coleta concluída só pode ser apagada se for a mais recente da sua fonte, porque a seguinte
 * seria calculada contra ela; a anterior volta a ser a atual. Coletas pendentes que tinham esta
 * como base deixam de poder ser concluídas e são descartadas junto.
 */
export async function tratarApagarColeta(env: Env, coletaId: number): Promise<Response> {
  const coleta = await buscarColeta(env, coletaId);
  if (!coleta) {
    return erroJson("Coleta não encontrada.", 404);
  }

  if (coleta.situacao === "ok") {
    const ultimas = await env.DB.prepare(
      `SELECT id FROM coleta
       WHERE fonte = ? AND situacao = 'ok'
       ORDER BY id DESC
       LIMIT 2`,
    )
      .bind(coleta.fonte)
      .all<{ id: number }>();
    const ids = ultimas.results.map((r) => r.id);
    if (ids[0] !== coleta.id) {
      return erroJson("Só é possível apagar a coleta mais recente da planilha.", 409);
    }
    if (ids.length > 1) {
      const anterior = await env.RETRATOS.head(chaveRetrato(coleta.fonte, ids[1]!));
      if (!anterior) {
        return erroJson(
          "O retrato da coleta anterior não existe mais; apagar esta deixaria a planilha sem base de comparação.",
          409,
        );
      }
    }
  }

  const pendentes = await env.DB.prepare(
    "SELECT id FROM coleta WHERE base = ? AND situacao = 'pendente'",
  )
    .bind(coleta.id)
    .all<{ id: number }>();
  const dependentes = pendentes.results.map((r) => r.id);

  const declaracoes: D1PreparedStatement[] = [];
  for (const id of dependentes) {
    declaracoes.push(
      env.DB.prepare("UPDATE coleta SET situacao = 'descartada' WHERE id = ? AND situacao = 'pendente'").bind(id),
      env.DB.prepare("DELETE FROM alteracao WHERE coleta = ?").bind(id),
    );
  }
  declaracoes.push(
    env.DB.prepare("DELETE FROM alteracao WHERE coleta = ?").bind(coleta.id),
    env.DB.prepare("DELETE FROM coleta WHERE id = ?").bind(coleta.id),
  );
  await env.DB.batch(declaracoes);

  await env.RETRATOS.delete([coleta.id, ...dependentes].map((id) => chaveRetrato(coleta.fonte, id)));
  return json({ ok: true });
}

export async function tratarListarColetas(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const fonteParam = url.searchParams.get("fonte")?.trim() ?? "";
  const limiteParam = url.searchParams.get("limite")?.trim() ?? "";

  if (fonteParam && !validarIdConsulta(fonteParam)) {
    return erroJson("Identificador de fonte inválido.", 400);
  }

  let limite = LIMITE_COLETAS_MAX;
  if (limiteParam) {
    const parsed = validarInteiroPositivo(limiteParam);
    if (parsed === null) {
      return erroJson("Parâmetro 'limite' inválido.", 400);
    }
    limite = Math.min(parsed, LIMITE_COLETAS_MAX);
  }

  const sql = fonteParam
    ? `SELECT id, fonte, criada_em, concluida_em, situacao, base, arquivo_nome,
              impressao, linhas, incluidos, removidos, alterados, avisos
       FROM coleta WHERE fonte = ? ORDER BY id DESC LIMIT ?`
    : `SELECT id, fonte, criada_em, concluida_em, situacao, base, arquivo_nome,
              impressao, linhas, incluidos, removidos, alterados, avisos
       FROM coleta ORDER BY id DESC LIMIT ?`;

  const stmt = fonteParam
    ? env.DB.prepare(sql).bind(fonteParam, limite)
    : env.DB.prepare(sql).bind(limite);

  const res = await stmt.all<LinhaColeta>();
  return json({ coletas: res.results.map(mapearColeta) });
}

interface LinhaAlteracaoConsulta {
  id: number;
  coleta: number;
  fonte: string;
  chave: string;
  busca: string;
  tipo: TipoAlteracao;
  campo: string | null;
  antes: string | null;
  depois: string | null;
  concluida_em: string | null;
  criada_em: string;
}

type FiltrosAlteracoes =
  | { ok: true; where: string; params: unknown[]; paginaSolicitada: number }
  | { ok: false; resposta: Response };

function montarFiltrosAlteracoes(url: URL): FiltrosAlteracoes {
  const fonteParam = url.searchParams.get("fonte")?.trim() ?? "";
  const tipoParam = url.searchParams.get("tipo")?.trim() ?? "";
  const coletaParam = url.searchParams.get("coleta")?.trim() ?? "";
  const buscaParam = url.searchParams.get("busca")?.trim() ?? "";
  const paginaParam = url.searchParams.get("pagina")?.trim() ?? "";

  const condicoes: string[] = ["c.situacao = 'ok'"];
  const params: unknown[] = [];

  if (fonteParam) {
    if (!validarIdConsulta(fonteParam)) {
      return { ok: false, resposta: erroJson("Identificador de fonte inválido.", 400) };
    }
    condicoes.push("a.fonte = ?");
    params.push(fonteParam);
  }

  if (tipoParam) {
    if (!TIPOS_VALIDOS.has(tipoParam as TipoAlteracao)) {
      return { ok: false, resposta: erroJson("Parâmetro 'tipo' inválido.", 400) };
    }
    condicoes.push("a.tipo = ?");
    params.push(tipoParam);
  }

  if (coletaParam) {
    const coletaId = validarInteiroPositivo(coletaParam);
    if (coletaId === null) {
      return { ok: false, resposta: erroJson("Parâmetro 'coleta' inválido.", 400) };
    }
    condicoes.push("a.coleta = ?");
    params.push(coletaId);
  }

  if (buscaParam) {
    if (buscaParam.length > 255) {
      return { ok: false, resposta: erroJson("Parâmetro 'busca' excede o tamanho máximo.", 400) };
    }
    condicoes.push("a.busca = ?");
    params.push(buscaParam);
  }

  let paginaSolicitada = 1;
  if (paginaParam) {
    const parsed = Number(paginaParam);
    if (Number.isInteger(parsed) && parsed >= 1) {
      paginaSolicitada = parsed;
    }
  }

  return { ok: true, where: `WHERE ${condicoes.join(" AND ")}`, params, paginaSolicitada };
}

function mapearAlteracaoConsulta(r: LinhaAlteracaoConsulta) {
  return {
    id: r.id,
    coleta: r.coleta,
    fonte: r.fonte,
    chave: r.chave,
    busca: r.busca,
    tipo: r.tipo,
    campo: r.campo,
    antes: r.antes,
    depois: r.depois,
    concluidaEm: r.concluida_em,
    criadaEm: r.criada_em,
  };
}

export async function tratarListarAlteracoes(request: Request, env: Env): Promise<Response> {
  const filtros = montarFiltrosAlteracoes(new URL(request.url));
  if (!filtros.ok) {
    return filtros.resposta;
  }

  const contagem = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM alteracao a JOIN coleta c ON c.id = a.coleta ${filtros.where}`,
  )
    .bind(...filtros.params)
    .first<{ total: number }>();

  const total = contagem?.total ?? 0;
  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const pagina = Math.min(Math.max(1, filtros.paginaSolicitada), totalPaginas);
  const offset = (pagina - 1) * POR_PAGINA;

  const linhas = await env.DB.prepare(
    `SELECT a.id, a.coleta, a.fonte, a.chave, a.busca, a.tipo, a.campo, a.antes, a.depois,
            c.concluida_em, c.criada_em
     FROM alteracao a
     JOIN coleta c ON c.id = a.coleta
     ${filtros.where}
     ORDER BY a.id DESC
     LIMIT ? OFFSET ?`,
  )
    .bind(...filtros.params, POR_PAGINA, offset)
    .all<LinhaAlteracaoConsulta>();

  return json({
    alteracoes: linhas.results.map(mapearAlteracaoConsulta),
    total,
    pagina,
    porPagina: POR_PAGINA,
    totalPaginas,
  });
}

export async function tratarExportarAlteracoes(request: Request, env: Env): Promise<Response> {
  const filtros = montarFiltrosAlteracoes(new URL(request.url));
  if (!filtros.ok) {
    return filtros.resposta;
  }

  const linhas = await env.DB.prepare(
    `SELECT a.id, a.coleta, a.fonte, a.chave, a.busca, a.tipo, a.campo, a.antes, a.depois,
            c.concluida_em, c.criada_em
     FROM alteracao a
     JOIN coleta c ON c.id = a.coleta
     ${filtros.where}
     ORDER BY a.id DESC
     LIMIT ?`,
  )
    .bind(...filtros.params, LIMITE_EXPORTACAO_ALTERACOES)
    .all<LinhaAlteracaoConsulta>();

  const truncado = linhas.results.length >= LIMITE_EXPORTACAO_ALTERACOES;
  const cabecalhos = truncado ? { "X-Truncado": "1" } : undefined;

  return json(
    {
      alteracoes: linhas.results.map(mapearAlteracaoConsulta),
      truncado,
    },
    200,
    cabecalhos,
  );
}
