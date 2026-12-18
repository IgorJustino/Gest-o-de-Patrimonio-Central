import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Alteracao, Estado } from "../../src/tipos.js";
import { criarCookieSessao } from "../../src/worker/autenticacao.js";
import type { Env } from "../../src/worker/env.js";
import worker from "../../src/worker/index.js";
import { criarD1Falso } from "../apoio/d1-falso.js";
import { criarR2Falso } from "../apoio/r2-falso.js";

describe("Worker: fontes, coletas, retratos e alterações", () => {
  let env: Env;
  let db: ReturnType<typeof criarD1Falso>;
  let r2: ReturnType<typeof criarR2Falso>;
  let cookie: string;

  beforeEach(async () => {
    db = criarD1Falso();
    r2 = criarR2Falso();
    env = {
      DB: db,
      RETRATOS: r2,
      ASSETS: {
        fetch: async () => new Response("ok"),
      } as unknown as Fetcher,
      SENHA: "senha",
      SEGREDO_SESSAO: "segredo-sessao-testes",
    };
    cookie = (await criarCookieSessao(env.SEGREDO_SESSAO)).split(";")[0]!;
  });

  afterEach(() => {
    db.fechar();
  });

  function enviar(request: Request): Promise<Response> {
    return worker.fetch(request, env);
  }

  function jsonReq(caminho: string, metodo: string, corpo?: unknown): Request {
    const headers = new Headers({ Cookie: cookie });
    if (metodo !== "GET") {
      headers.set("X-Requested-With", "central");
    }
    if (corpo !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    return new Request(`https://central.exemplo${caminho}`, {
      method: metodo,
      headers,
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
  }

  async function criarFontePadrao(id = "cpat"): Promise<void> {
    const res = await enviar(
      jsonReq(`/api/fontes/${id}`, "PUT", {
        nome: "CPAT - SERE",
        abas: ["Inventário ATIVO", "Inventário"],
        linhaCabecalho: null,
        colunas: {
          patrimonio: ["Número"],
          descricao: ["Descrição"],
          localizacao: ["Localização"],
        },
      }),
    );
    expect(res.status).toBe(200);
  }

  it("valida criação/atualização e exclusão de fontes, incluindo id reservado 'con'", async () => {
    const resReservado = await enviar(
      jsonReq("/api/fontes/con", "PUT", {
        nome: "Reservada",
        abas: [],
        linhaCabecalho: null,
        colunas: { patrimonio: ["Número"] },
      }),
    );
    expect(resReservado.status).toBe(400);

    const resIdInvalido = await enviar(
      jsonReq("/api/fontes/Fonte%20Invalida", "PUT", {
        nome: "Inválida",
        abas: [],
        linhaCabecalho: null,
        colunas: { patrimonio: ["Número"] },
      }),
    );
    expect(resIdInvalido.status).toBe(400);

    const resSemPatrimonio = await enviar(
      jsonReq("/api/fontes/cpat", "PUT", {
        nome: "Sem patrimônio",
        abas: [],
        linhaCabecalho: null,
        colunas: { descricao: ["Descrição"] },
      }),
    );
    expect(resSemPatrimonio.status).toBe(400);

    const resCampoDesconhecido = await enviar(
      jsonReq("/api/fontes/cpat", "PUT", {
        nome: "Campo inválido",
        abas: [],
        linhaCabecalho: null,
        colunas: { patrimonio: ["Número"], desconhecido: ["X"] },
      }),
    );
    expect(resCampoDesconhecido.status).toBe(400);

    const resLinhaInvalida = await enviar(
      jsonReq("/api/fontes/cpat", "PUT", {
        nome: "Linha inválida",
        abas: [],
        linhaCabecalho: 0,
        colunas: { patrimonio: ["Número"] },
      }),
    );
    expect(resLinhaInvalida.status).toBe(400);

    await criarFontePadrao("cpat");
    const resDel = await enviar(jsonReq("/api/fontes/cpat", "DELETE"));
    expect(resDel.status).toBe(200);
  });

  it("executa o fluxo completo de publicação em 2 lotes e reflete em /api/estado e GET retrato", async () => {
    await criarFontePadrao("cpat");

    const resColeta = await enviar(
      jsonReq("/api/coletas", "POST", {
        fonte: "cpat",
        base: null,
        arquivoNome: "inventario.xlsx",
        impressao: "abc123:def456",
        linhas: 150,
        incluidos: 150,
        removidos: 0,
        alterados: 0,
        avisos: "Carga inicial",
      }),
    );
    expect(resColeta.status).toBe(201);
    const { id: coletaId } = (await resColeta.json()) as { id: number };

    const bytesRetrato = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02, 0x03]);
    const resPutRetrato = await enviar(
      new Request(`https://central.exemplo/api/coletas/${coletaId}/retrato`, {
        method: "PUT",
        headers: {
          Cookie: cookie,
          "X-Requested-With": "central",
          "Content-Type": "application/gzip",
        },
        body: bytesRetrato,
      }),
    );
    expect(resPutRetrato.status).toBe(200);

    const gerarLote = (inicio: number, quantidade: number): Alteracao[] =>
      Array.from({ length: quantidade }, (_, i) => ({
        chave: `PAT-${inicio + i}`,
        busca: String(inicio + i),
        tipo: "incluido",
        campo: null,
        antes: null,
        depois: null,
      }));

    // 150 alterações no primeiro lote (exige 2 INSERTs de <= 100 linhas no D1.batch)
    const resLote1 = await enviar(
      jsonReq(`/api/coletas/${coletaId}/alteracoes`, "POST", {
        alteracoes: gerarLote(1, 150),
      }),
    );
    expect(resLote1.status).toBe(200);
    expect(await resLote1.json()).toEqual({ inseridas: 150 });

    const resLote2 = await enviar(
      jsonReq(`/api/coletas/${coletaId}/alteracoes`, "POST", {
        alteracoes: gerarLote(151, 20),
      }),
    );
    expect(resLote2.status).toBe(200);

    // Antes de concluir, alterações da coleta pendente não aparecem em /api/alteracoes
    const resAltPendente = await enviar(jsonReq("/api/alteracoes", "GET"));
    expect(resAltPendente.status).toBe(200);
    expect(await resAltPendente.json()).toMatchObject({ total: 0, alteracoes: [] });

    const resConcluir = await enviar(jsonReq(`/api/coletas/${coletaId}/concluir`, "POST"));
    expect(resConcluir.status).toBe(200);

    const resEstado = await enviar(jsonReq("/api/estado", "GET"));
    expect(resEstado.status).toBe(200);
    const estado = (await resEstado.json()) as Estado;
    expect(estado.fontes).toHaveLength(1);
    expect(estado.fontes[0]!.atual?.id).toBe(coletaId);
    expect(estado.fontes[0]!.atual?.situacao).toBe("ok");

    // Não permite excluir fonte que já possui coletas
    const resDelFonte = await enviar(jsonReq("/api/fontes/cpat", "DELETE"));
    expect(resDelFonte.status).toBe(409);

    // GET retrato com cabeçalhos corretos
    const resGetRetrato = await enviar(jsonReq(`/api/retratos/cpat/${coletaId}`, "GET"));
    expect(resGetRetrato.status).toBe(200);
    expect(resGetRetrato.headers.get("Content-Type")).toBe("application/gzip");
    expect(resGetRetrato.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(new Uint8Array(await resGetRetrato.arrayBuffer())).toEqual(bytesRetrato);
  });

  it("retorna 409 quando a base muda antes de criar ou concluir coleta", async () => {
    await criarFontePadrao("cpat");

    // Duas coletas iniciadas concorrentemente com base = null
    const c1 = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte: "cpat",
          base: null,
          arquivoNome: "a.xlsx",
          impressao: "h1",
          linhas: 1,
          incluidos: 1,
          removidos: 0,
          alterados: 0,
          avisos: "",
        }),
      )
    ).json()) as { id: number };

    const c2 = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte: "cpat",
          base: null,
          arquivoNome: "b.xlsx",
          impressao: "h2",
          linhas: 1,
          incluidos: 1,
          removidos: 0,
          alterados: 0,
          avisos: "",
        }),
      )
    ).json()) as { id: number };

    for (const id of [c1.id, c2.id]) {
      await enviar(
        new Request(`https://central.exemplo/api/coletas/${id}/retrato`, {
          method: "PUT",
          headers: { Cookie: cookie, "X-Requested-With": "central" },
          body: new Uint8Array([1, 2, 3]),
        }),
      );
    }

    // c1 conclui primeiro
    expect((await enviar(jsonReq(`/api/coletas/${c1.id}/concluir`, "POST"))).status).toBe(200);

    // c2 falha ao concluir com 409 porque base era null mas agora atual é c1.id
    expect((await enviar(jsonReq(`/api/coletas/${c2.id}/concluir`, "POST"))).status).toBe(409);

    // Criar nova coleta informando base desatualizada (null) também retorna 409
    const resBaseAntiga = await enviar(
      jsonReq("/api/coletas", "POST", {
        fonte: "cpat",
        base: null,
        arquivoNome: "c.xlsx",
        impressao: "h3",
        linhas: 1,
        incluidos: 0,
        removidos: 0,
        alterados: 0,
        avisos: "",
      }),
    );
    expect(resBaseAntiga.status).toBe(409);
  });

  it("descarta coleta pendente, remove retrato do R2 e oculta alterações", async () => {
    await criarFontePadrao("cpat");
    const { id } = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte: "cpat",
          base: null,
          arquivoNome: "desc.xlsx",
          impressao: "h1",
          linhas: 1,
          incluidos: 1,
          removidos: 0,
          alterados: 0,
          avisos: "",
        }),
      )
    ).json()) as { id: number };

    await enviar(
      new Request(`https://central.exemplo/api/coletas/${id}/retrato`, {
        method: "PUT",
        headers: { Cookie: cookie, "X-Requested-With": "central" },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    await enviar(
      jsonReq(`/api/coletas/${id}/alteracoes`, "POST", {
        alteracoes: [
          { chave: "100", busca: "100", tipo: "incluido", campo: null, antes: null, depois: null },
        ],
      }),
    );

    const resDescartar = await enviar(jsonReq(`/api/coletas/${id}/descartar`, "POST"));
    expect(resDescartar.status).toBe(200);
    expect(r2.objetos.has(`retratos/cpat/${id}.json.gz`)).toBe(false);

    const resGetRetrato = await enviar(jsonReq(`/api/retratos/cpat/${id}`, "GET"));
    expect(resGetRetrato.status).toBe(404);

    const resAlt = await enviar(jsonReq("/api/alteracoes", "GET"));
    expect(await resAlt.json()).toMatchObject({ total: 0, alteracoes: [] });
  });

  async function publicar(fonte: string, base: number | null, arquivo: string): Promise<number> {
    const { id } = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte,
          base,
          arquivoNome: arquivo,
          impressao: `h-${arquivo}`,
          linhas: 1,
          incluidos: 1,
          removidos: 0,
          alterados: 0,
          avisos: "",
        }),
      )
    ).json()) as { id: number };
    await enviar(
      new Request(`https://central.exemplo/api/coletas/${id}/retrato`, {
        method: "PUT",
        headers: { Cookie: cookie, "X-Requested-With": "central" },
        body: new Uint8Array([1, 2, 3]),
      }),
    );
    await enviar(
      jsonReq(`/api/coletas/${id}/alteracoes`, "POST", {
        alteracoes: [
          { chave: "100", busca: "100", tipo: "incluido", campo: null, antes: null, depois: null },
        ],
      }),
    );
    expect((await enviar(jsonReq(`/api/coletas/${id}/concluir`, "POST"))).status).toBe(200);
    return id;
  }

  it("apaga a coleta concluída mais recente e devolve a anterior como atual", async () => {
    await criarFontePadrao("cpat");
    const primeira = await publicar("cpat", null, "a.xlsx");
    const segunda = await publicar("cpat", primeira, "b.xlsx");

    const resAntiga = await enviar(jsonReq(`/api/coletas/${primeira}`, "DELETE"));
    expect(resAntiga.status).toBe(409);

    const res = await enviar(jsonReq(`/api/coletas/${segunda}`, "DELETE"));
    expect(res.status).toBe(200);
    expect(r2.objetos.has(`retratos/cpat/${segunda}.json.gz`)).toBe(false);
    expect(r2.objetos.has(`retratos/cpat/${primeira}.json.gz`)).toBe(true);

    const estado = (await (await enviar(jsonReq("/api/estado", "GET"))).json()) as {
      fontes: Array<{ id: string; atual: { id: number } | null }>;
    };
    expect(estado.fontes.find((f) => f.id === "cpat")?.atual?.id).toBe(primeira);

    const { coletas } = (await (await enviar(jsonReq("/api/coletas", "GET"))).json()) as {
      coletas: Array<{ id: number }>;
    };
    expect(coletas.map((c) => c.id)).toEqual([primeira]);

    const alt = (await (await enviar(jsonReq(`/api/alteracoes?coleta=${segunda}`, "GET"))).json()) as {
      total: number;
    };
    expect(alt.total).toBe(0);

    expect((await enviar(jsonReq(`/api/coletas/${segunda}`, "DELETE"))).status).toBe(404);
    // Com a anterior de volta como atual, uma nova publicação usa ela como base.
    await publicar("cpat", primeira, "c.xlsx");
  });

  it("apagar a única coleta deixa a planilha sem dados", async () => {
    await criarFontePadrao("cpat");
    const unica = await publicar("cpat", null, "errada.csv");
    expect((await enviar(jsonReq(`/api/coletas/${unica}`, "DELETE"))).status).toBe(200);
    const estado = (await (await enviar(jsonReq("/api/estado", "GET"))).json()) as {
      fontes: Array<{ id: string; atual: unknown }>;
    };
    expect(estado.fontes.find((f) => f.id === "cpat")?.atual).toBeNull();
    expect((await enviar(jsonReq("/api/coletas/abc", "DELETE"))).status).toBe(400);
  });

  it("limita paginação de /api/alteracoes ao intervalo válido", async () => {
    await criarFontePadrao("cpat");
    const { id } = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte: "cpat",
          base: null,
          arquivoNome: "pag.xlsx",
          impressao: "hp",
          linhas: 65,
          incluidos: 65,
          removidos: 0,
          alterados: 0,
          avisos: "",
        }),
      )
    ).json()) as { id: number };

    await enviar(
      new Request(`https://central.exemplo/api/coletas/${id}/retrato`, {
        method: "PUT",
        headers: { Cookie: cookie, "X-Requested-With": "central" },
        body: new Uint8Array([9, 8, 7]),
      }),
    );

    const lista: Alteracao[] = Array.from({ length: 65 }, (_, i) => ({
      chave: `P-${i + 1}`,
      busca: String(i + 1),
      tipo: "incluido",
      campo: null,
      antes: null,
      depois: null,
    }));
    await enviar(jsonReq(`/api/coletas/${id}/alteracoes`, "POST", { alteracoes: lista }));
    await enviar(jsonReq(`/api/coletas/${id}/concluir`, "POST"));

    const resPag99 = await enviar(jsonReq("/api/alteracoes?pagina=99", "GET"));
    const dados99 = (await resPag99.json()) as {
      total: number;
      pagina: number;
      porPagina: number;
      totalPaginas: number;
      alteracoes: unknown[];
    };
    expect(dados99.total).toBe(65);
    expect(dados99.totalPaginas).toBe(2);
    expect(dados99.pagina).toBe(2);
    expect(dados99.porPagina).toBe(50);
    expect(dados99.alteracoes).toHaveLength(15);

    const resPag0 = await enviar(jsonReq("/api/alteracoes?pagina=0", "GET"));
    const dados0 = (await resPag0.json()) as { pagina: number; alteracoes: unknown[] };
    expect(dados0.pagina).toBe(1);
    expect(dados0.alteracoes).toHaveLength(50);
  });

  it("rejeita retrato acima de 50 MB com 413 (via Content-Length e via stream)", async () => {
    await criarFontePadrao("cpat");
    const { id } = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte: "cpat",
          base: null,
          arquivoNome: "grande.xlsx",
          impressao: "hg",
          linhas: 1,
          incluidos: 0,
          removidos: 0,
          alterados: 0,
          avisos: "",
        }),
      )
    ).json()) as { id: number };

    const acima = 50 * 1024 * 1024 + 1;
    const resHeader = await enviar(
      new Request(`https://central.exemplo/api/coletas/${id}/retrato`, {
        method: "PUT",
        headers: {
          Cookie: cookie,
          "X-Requested-With": "central",
          "Content-Length": String(acima),
        },
        body: new Uint8Array([1]),
      }),
    );
    expect(resHeader.status).toBe(413);

    // Stream real excedendo 50 MB sem Content-Length
    let enviados = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (enviados >= 51) {
          controller.close();
          return;
        }
        enviados++;
        controller.enqueue(chunk);
      },
    });
    const resStream = await enviar(
      new Request(`https://central.exemplo/api/coletas/${id}/retrato`, {
        method: "PUT",
        headers: {
          Cookie: cookie,
          "X-Requested-With": "central",
        },
        body: stream,
        duplex: "half",
      } as RequestInit),
    );
    expect(resStream.status).toBe(413);
  });

  it("não apaga retrato nem alterações se concluir executar antes do UPDATE do descartar", async () => {
    await criarFontePadrao("cpat");
    const { id } = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte: "cpat",
          base: null,
          arquivoNome: "corrida.xlsx",
          impressao: "h1",
          linhas: 1,
          incluidos: 1,
          removidos: 0,
          alterados: 0,
          avisos: "",
        }),
      )
    ).json()) as { id: number };

    await enviar(
      new Request(`https://central.exemplo/api/coletas/${id}/retrato`, {
        method: "PUT",
        headers: { Cookie: cookie, "X-Requested-With": "central" },
        body: new Uint8Array([10, 20, 30]),
      }),
    );

    await enviar(
      jsonReq(`/api/coletas/${id}/alteracoes`, "POST", {
        alteracoes: [
          { chave: "PAT-1", busca: "1", tipo: "incluido", campo: null, antes: null, depois: null },
        ],
      }),
    );

    // Simula concluir executando exatamente entre a leitura inicial e o batch UPDATE do descartar.
    const batchOriginal = env.DB.batch.bind(env.DB);
    let interceptou = false;
    const dbComCorrida = Object.assign(Object.create(Object.getPrototypeOf(env.DB)), env.DB, {
      batch: async (stmts: D1PreparedStatement[]) => {
        if (!interceptou) {
          interceptou = true;
          const resConcluir = await enviar(jsonReq(`/api/coletas/${id}/concluir`, "POST"));
          expect(resConcluir.status).toBe(200);
        }
        return batchOriginal(stmts);
      },
    }) as D1Database;

    const envCorrida: Env = { ...env, DB: dbComCorrida };
    const resDescartar = await worker.fetch(
      jsonReq(`/api/coletas/${id}/descartar`, "POST"),
      envCorrida,
    );
    expect(resDescartar.status).toBe(409);

    // Retrato no R2 e alterações no D1 devem continuar intactos.
    expect(await env.RETRATOS.head(`retratos/cpat/${id}.json.gz`)).not.toBeNull();
    const resAlts = await enviar(jsonReq(`/api/alteracoes?coleta=${id}`, "GET"));
    const dadosAlts = (await resAlts.json()) as { total: number };
    expect(dadosAlts.total).toBe(1);
  });

  it("informa campo e índice específicos ao rejeitar alteração inválida no lote", async () => {
    await criarFontePadrao("cpat");
    const { id } = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte: "cpat",
          base: null,
          arquivoNome: "inv.xlsx",
          impressao: "h1",
          linhas: 1,
          incluidos: 0,
          removidos: 0,
          alterados: 1,
          avisos: "",
        }),
      )
    ).json()) as { id: number };

    const res = await enviar(
      jsonReq(`/api/coletas/${id}/alteracoes`, "POST", {
        alteracoes: [
          { chave: "PAT-1", busca: "1", tipo: "incluido", campo: null, antes: null, depois: null },
          {
            chave: "PAT-2",
            busca: "2",
            tipo: "alterado",
            campo: "Descrição",
            antes: "x".repeat(4001),
            depois: "y",
          },
        ],
      }),
    );
    expect(res.status).toBe(400);
    const corpo = (await res.json()) as { erro: string };
    expect(corpo.erro).toContain("1");
    expect(corpo.erro).toContain("antes");
  });

  it("exporta alterações em consulta única e sinaliza X-Truncado quando atinge 20000", async () => {
    await criarFontePadrao("cpat");
    const { id } = (await (
      await enviar(
        jsonReq("/api/coletas", "POST", {
          fonte: "cpat",
          base: null,
          arquivoNome: "exp.xlsx",
          impressao: "h1",
          linhas: 1,
          incluidos: 20000,
          removidos: 0,
          alterados: 0,
          avisos: "",
        }),
      )
    ).json()) as { id: number };

    await enviar(
      new Request(`https://central.exemplo/api/coletas/${id}/retrato`, {
        method: "PUT",
        headers: { Cookie: cookie, "X-Requested-With": "central" },
        body: new Uint8Array([1, 2]),
      }),
    );

    const dbFalso = env.DB as unknown as {
      sqlite: {
        exec: (sql: string) => void;
        prepare: (sql: string) => { run: (...args: unknown[]) => void };
      };
    };
    dbFalso.sqlite.exec("BEGIN");
    const insertStmt = dbFalso.sqlite.prepare(
      "INSERT INTO alteracao (coleta, fonte, chave, busca, tipo, campo, antes, depois) VALUES (?, 'cpat', ?, ?, 'incluido', NULL, NULL, NULL)",
    );
    for (let i = 0; i < 20000; i++) {
      insertStmt.run(id, `PAT-${i}`, String(i));
    }
    dbFalso.sqlite.exec("COMMIT");

    await enviar(jsonReq(`/api/coletas/${id}/concluir`, "POST"));

    const resExp = await enviar(jsonReq(`/api/alteracoes/exportar?coleta=${id}`, "GET"));
    expect(resExp.status).toBe(200);
    expect(resExp.headers.get("X-Truncado")).toBe("1");
    const dados = (await resExp.json()) as { alteracoes: unknown[]; truncado: boolean };
    expect(dados.alteracoes).toHaveLength(20000);
    expect(dados.truncado).toBe(true);
  });

  it("retorna 400 para decodeURIComponent inválido e atualiza fonte com ON CONFLICT", async () => {
    const resMalformada = await enviar(jsonReq("/api/fontes/%E0%A4%A", "DELETE"));
    expect(resMalformada.status).toBe(400);

    await criarFontePadrao("cpat");
    const resAtualizar = await enviar(
      jsonReq("/api/fontes/cpat", "PUT", {
        id: "cpat",
        nome: "CPAT Atualizada",
        abas: ["NovaAba"],
        linhaCabecalho: 2,
        colunas: { patrimonio: ["Número"] },
      }),
    );
    expect(resAtualizar.status).toBe(200);

    const resEstado = await enviar(jsonReq("/api/estado", "GET"));
    const estado = (await resEstado.json()) as Estado;
    expect(estado.fontes[0]?.nome).toBe("CPAT Atualizada");
    expect(estado.fontes[0]?.abas).toEqual(["NovaAba"]);
    expect(estado.fontes[0]?.linhaCabecalho).toBe(2);
  });
});
