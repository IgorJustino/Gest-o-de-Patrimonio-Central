import { CAMPOS, type Campo, type Coleta, type Estado, type Fonte } from "../tipos.js";
import type { Env } from "./env.js";
import { erroJson, json, lerJsonCorpo, validarIdConsulta, validarIdFonte } from "./http.js";

const CAMPOS_VALIDOS = new Set<string>(Object.keys(CAMPOS));
const MAX_NOME = 120;
const MAX_ABAS = 50;
const MAX_SINONIMOS = 50;
const MAX_LINHA_CABECALHO = 10000;

export interface LinhaFonte {
  id: string;
  nome: string;
  abas: string;
  linha_cabecalho: number | null;
  colunas: string;
}

export interface LinhaColeta {
  id: number;
  fonte: string;
  criada_em: string;
  concluida_em: string | null;
  situacao: "pendente" | "ok" | "descartada";
  base: number | null;
  arquivo_nome: string;
  impressao: string;
  linhas: number;
  incluidos: number;
  removidos: number;
  alterados: number;
  avisos: string;
}

export function mapearColeta(linha: LinhaColeta): Coleta {
  return {
    id: linha.id,
    fonte: linha.fonte,
    criadaEm: linha.criada_em,
    concluidaEm: linha.concluida_em,
    situacao: linha.situacao,
    base: linha.base,
    arquivoNome: linha.arquivo_nome,
    impressao: linha.impressao,
    linhas: linha.linhas,
    incluidos: linha.incluidos,
    removidos: linha.removidos,
    alterados: linha.alterados,
    avisos: linha.avisos,
  };
}

function validarListaTextos(
  valor: unknown,
  campo: string,
  maxItens: number,
): { ok: true; lista: string[] } | { ok: false; erro: string } {
  if (!Array.isArray(valor) || valor.length > maxItens) {
    return { ok: false, erro: `Campo '${campo}' deve ser uma lista com até ${maxItens} itens.` };
  }
  const lista: string[] = [];
  for (const item of valor) {
    if (typeof item !== "string") {
      return { ok: false, erro: `Campo '${campo}' deve conter apenas textos.` };
    }
    const limpo = item.trim();
    if (limpo.length === 0 || limpo.length > MAX_NOME) {
      return { ok: false, erro: `Itens de '${campo}' devem ter entre 1 e ${MAX_NOME} caracteres.` };
    }
    lista.push(limpo);
  }
  return { ok: true, lista };
}

function validarFonte(
  id: string,
  corpo: Record<string, unknown>,
): { ok: true; fonte: Fonte } | { ok: false; erro: string } {
  if (corpo.id !== undefined && corpo.id !== id) {
    return { ok: false, erro: "O identificador no corpo diverge da URL." };
  }
  if (typeof corpo.nome !== "string") {
    return { ok: false, erro: "Informe o nome da fonte." };
  }
  const nome = corpo.nome.trim();
  if (nome.length === 0 || nome.length > MAX_NOME) {
    return { ok: false, erro: `O nome deve ter entre 1 e ${MAX_NOME} caracteres.` };
  }

  const abasRes = validarListaTextos(corpo.abas ?? [], "abas", MAX_ABAS);
  if (!abasRes.ok) {
    return abasRes;
  }

  let linhaCabecalho: number | null = null;
  if (corpo.linhaCabecalho !== undefined && corpo.linhaCabecalho !== null) {
    if (
      typeof corpo.linhaCabecalho !== "number" ||
      !Number.isInteger(corpo.linhaCabecalho) ||
      corpo.linhaCabecalho < 1 ||
      corpo.linhaCabecalho > MAX_LINHA_CABECALHO
    ) {
      return { ok: false, erro: "O campo 'linhaCabecalho' deve ser um inteiro >= 1 ou null." };
    }
    linhaCabecalho = corpo.linhaCabecalho;
  }

  if (typeof corpo.colunas !== "object" || corpo.colunas === null || Array.isArray(corpo.colunas)) {
    return { ok: false, erro: "Informe o mapeamento de colunas." };
  }

  const colunasEntrada = corpo.colunas as Record<string, unknown>;
  const colunas: Partial<Record<Campo, string[]>> = {};

  for (const [chave, valor] of Object.entries(colunasEntrada)) {
    if (!CAMPOS_VALIDOS.has(chave)) {
      return { ok: false, erro: `Campo de coluna desconhecido: '${chave}'.` };
    }
    const listaRes = validarListaTextos(valor, `colunas.${chave}`, MAX_SINONIMOS);
    if (!listaRes.ok) {
      return listaRes;
    }
    if (listaRes.lista.length > 0) {
      colunas[chave as Campo] = listaRes.lista;
    }
  }

  if (!colunas.patrimonio || colunas.patrimonio.length === 0) {
    return { ok: false, erro: "Associe ao menos uma coluna ao campo 'patrimonio'." };
  }

  return {
    ok: true,
    fonte: {
      id,
      nome,
      abas: abasRes.lista,
      linhaCabecalho,
      colunas,
    },
  };
}

export async function tratarEstado(env: Env): Promise<Response> {
  const [fontesRes, coletasRes] = await Promise.all([
    env.DB.prepare("SELECT id, nome, abas, linha_cabecalho, colunas FROM fonte ORDER BY nome, id").all<LinhaFonte>(),
    env.DB.prepare(
      `SELECT c.id, c.fonte, c.criada_em, c.concluida_em, c.situacao, c.base,
              c.arquivo_nome, c.impressao, c.linhas, c.incluidos, c.removidos, c.alterados, c.avisos
       FROM coleta c
       WHERE c.situacao = 'ok'
         AND c.id = (
           SELECT MAX(c2.id) FROM coleta c2 WHERE c2.fonte = c.fonte AND c2.situacao = 'ok'
         )`,
    ).all<LinhaColeta>(),
  ]);

  const atuais = new Map<string, Coleta>();
  for (const linha of coletasRes.results) {
    atuais.set(linha.fonte, mapearColeta(linha));
  }

  const estado: Estado = {
    fontes: fontesRes.results.map((f) => ({
      id: f.id,
      nome: f.nome,
      abas: JSON.parse(f.abas) as string[],
      linhaCabecalho: f.linha_cabecalho,
      colunas: JSON.parse(f.colunas) as Partial<Record<Campo, string[]>>,
      atual: atuais.get(f.id) ?? null,
    })),
  };

  return json(estado);
}

export async function tratarSalvarFonte(request: Request, env: Env, id: string): Promise<Response> {
  const erroId = validarIdFonte(id);
  if (erroId) {
    return erroJson(erroId, 400);
  }

  const corpo = await lerJsonCorpo(request);
  if (!corpo) {
    return erroJson("Corpo JSON inválido.", 400);
  }

  const validacao = validarFonte(id, corpo);
  if (!validacao.ok) {
    return erroJson(validacao.erro, 400);
  }

  const { fonte } = validacao;
  const agora = new Date().toISOString();
  const abasJson = JSON.stringify(fonte.abas);
  const colunasJson = JSON.stringify(fonte.colunas);

  const existente = await env.DB.prepare("SELECT id FROM fonte WHERE id = ?").bind(id).first<{ id: string }>();

  if (existente) {
    await env.DB.prepare(
      "UPDATE fonte SET nome = ?, abas = ?, linha_cabecalho = ?, colunas = ?, atualizada_em = ? WHERE id = ?",
    )
      .bind(fonte.nome, abasJson, fonte.linhaCabecalho, colunasJson, agora, id)
      .run();
  } else {
    await env.DB.prepare(
      "INSERT INTO fonte (id, nome, abas, linha_cabecalho, colunas, criada_em, atualizada_em) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(id, fonte.nome, abasJson, fonte.linhaCabecalho, colunasJson, agora, agora)
      .run();
  }

  return json(fonte);
}

export async function tratarExcluirFonte(env: Env, id: string): Promise<Response> {
  if (!validarIdConsulta(id)) {
    return erroJson("Identificador de fonte inválido.", 400);
  }

  const existente = await env.DB.prepare("SELECT id FROM fonte WHERE id = ?").bind(id).first<{ id: string }>();
  if (!existente) {
    return erroJson("Fonte não encontrada.", 404);
  }

  const temColeta = await env.DB.prepare("SELECT 1 AS existe FROM coleta WHERE fonte = ? LIMIT 1")
    .bind(id)
    .first<{ existe: number }>();
  if (temColeta) {
    return erroJson("Fonte possui coletas registradas e não pode ser removida.", 409);
  }

  await env.DB.prepare("DELETE FROM fonte WHERE id = ?").bind(id).run();
  return json({ ok: true });
}
