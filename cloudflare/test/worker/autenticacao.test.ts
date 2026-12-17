import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { criarCookieSessao } from "../../src/worker/autenticacao.js";
import type { Env } from "../../src/worker/env.js";
import worker from "../../src/worker/index.js";
import { criarD1Falso } from "../apoio/d1-falso.js";
import { criarR2Falso } from "../apoio/r2-falso.js";

function criarAmbiente(): { env: Env; db: ReturnType<typeof criarD1Falso> } {
  const db = criarD1Falso();
  const r2 = criarR2Falso();
  const env: Env = {
    DB: db,
    RETRATOS: r2,
    ASSETS: {
      fetch: async () => new Response("asset-ok", { status: 200 }),
    } as unknown as Fetcher,
    SENHA: "segredo-super-forte",
    SEGREDO_SESSAO: "chave-hmac-teste-1234567890",
  };
  return { env, db };
}

function req(
  caminho: string,
  opcoes: {
    metodo?: string;
    corpo?: unknown;
    cookie?: string;
    ip?: string;
    xRequestedWith?: string | null;
  } = {},
): Request {
  const headers = new Headers();
  if (opcoes.corpo !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (opcoes.cookie) {
    headers.set("Cookie", opcoes.cookie);
  }
  if (opcoes.ip) {
    headers.set("CF-Connecting-IP", opcoes.ip);
  }
  if (opcoes.xRequestedWith !== null && (opcoes.metodo ?? "GET") !== "GET") {
    headers.set("X-Requested-With", opcoes.xRequestedWith ?? "central");
  }
  return new Request(`https://central.exemplo${caminho}`, {
    method: opcoes.metodo ?? "GET",
    headers,
    body: opcoes.corpo !== undefined ? JSON.stringify(opcoes.corpo) : undefined,
  });
}

describe("Worker: autenticação e segurança", () => {
  let env: Env;
  let db: ReturnType<typeof criarD1Falso>;

  beforeEach(() => {
    ({ env, db } = criarAmbiente());
  });

  afterEach(() => {
    db.fechar();
  });

  it("exige sessão nas rotas /api/* protegidas e retorna 401 sem cookie", async () => {
    const res = await worker.fetch(req("/api/estado"), env);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ erro: "Sessão inválida ou expirada." });
  });

  it("exige X-Requested-With: central em métodos que alteram dados", async () => {
    const res = await worker.fetch(
      req("/api/login", {
        metodo: "POST",
        corpo: { senha: env.SENHA },
        xRequestedWith: null,
      }),
      env,
    );
    expect(res.status).toBe(403);
  });

  it("realiza login com senha correta, emite cookie seguro e permite acesso", async () => {
    const resLogin = await worker.fetch(
      req("/api/login", {
        metodo: "POST",
        corpo: { senha: env.SENHA },
        ip: "203.0.113.10",
      }),
      env,
    );
    expect(resLogin.status).toBe(200);
    const setCookie = resLogin.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("sessao=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Max-Age=43200");

    const cookie = setCookie.split(";")[0]!;
    const resEstado = await worker.fetch(req("/api/estado", { cookie }), env);
    expect(resEstado.status).toBe(200);
    expect(await resEstado.json()).toEqual({ fontes: [] });
  });

  it("rejeita senha errada com 401 e bloqueia após 5 tentativas do mesmo IP (429)", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await worker.fetch(
        req("/api/login", {
          metodo: "POST",
          corpo: { senha: "errada" },
          ip: "198.51.100.7",
        }),
        env,
      );
      expect(res.status).toBe(401);
    }

    const bloqueada = await worker.fetch(
      req("/api/login", {
        metodo: "POST",
        corpo: { senha: env.SENHA },
        ip: "198.51.100.7",
      }),
      env,
    );
    expect(bloqueada.status).toBe(429);

    const outroIp = await worker.fetch(
      req("/api/login", {
        metodo: "POST",
        corpo: { senha: env.SENHA },
        ip: "198.51.100.8",
      }),
      env,
    );
    expect(outroIp.status).toBe(200);
  });

  it("rejeita sessão expirada ou adulterada com 401", async () => {
    const agora = Math.floor(Date.now() / 1000);
    const cookieExpirado = (await criarCookieSessao(env.SEGREDO_SESSAO, agora - 50000)).split(";")[0]!;
    const resExpirado = await worker.fetch(req("/api/estado", { cookie: cookieExpirado }), env);
    expect(resExpirado.status).toBe(401);

    const cookieValido = (await criarCookieSessao(env.SEGREDO_SESSAO, agora)).split(";")[0]!;
    const [expira, hmac] = cookieValido.replace("sessao=", "").split(".");
    const hmacAdulterado = (hmac!.startsWith("0") ? "1" : "0") + hmac!.slice(1);
    const resAdulterado = await worker.fetch(
      req("/api/estado", { cookie: `sessao=${expira}.${hmacAdulterado}` }),
      env,
    );
    expect(resAdulterado.status).toBe(401);
  });

  it("apaga o cookie no logout", async () => {
    const res = await worker.fetch(req("/api/logout", { metodo: "POST" }), env);
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("sessao=;");
    expect(setCookie).toContain("Max-Age=0");
  });

  it("responde 404 JSON para rota /api/* desconhecida e delega fora de /api/* para ASSETS", async () => {
    const agora = Math.floor(Date.now() / 1000);
    const cookie = (await criarCookieSessao(env.SEGREDO_SESSAO, agora)).split(";")[0]!;

    const res404 = await worker.fetch(req("/api/nao-existe", { cookie }), env);
    expect(res404.status).toBe(404);
    expect(await res404.json()).toEqual({ erro: "Rota não encontrada." });

    const resAsset = await worker.fetch(req("/index.html"), env);
    expect(resAsset.status).toBe(200);
    expect(await resAsset.text()).toBe("asset-ok");
  });

  it("limita 10 logins errados simultâneos a no máximo 5 respostas 401 e o restante 429", async () => {
    const respostas = await Promise.all(
      Array.from({ length: 10 }, () =>
        worker.fetch(
          req("/api/login", {
            metodo: "POST",
            corpo: { senha: "errada" },
            ip: "198.51.100.99",
          }),
          env,
        ),
      ),
    );
    const status = respostas.map((r) => r.status);
    const total401 = status.filter((s) => s === 401).length;
    const total429 = status.filter((s) => s === 429).length;
    expect(total401).toBeLessThanOrEqual(5);
    expect(total401 + total429).toBe(10);
    expect(total429).toBeGreaterThanOrEqual(5);
  });

  it("agrupa tentativas IPv6 pelo prefixo /64 e limita corpo e tamanho da senha", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await worker.fetch(
        req("/api/login", {
          metodo: "POST",
          corpo: { senha: "errada" },
          ip: `2001:db8:abcd:0001::${i + 1}`,
        }),
        env,
      );
      expect(res.status).toBe(401);
    }

    const bloqueada = await worker.fetch(
      req("/api/login", {
        metodo: "POST",
        corpo: { senha: env.SENHA },
        ip: "2001:db8:abcd:1:ffff:ffff:ffff:ffff",
      }),
      env,
    );
    expect(bloqueada.status).toBe(429);

    const corpoGrande = await worker.fetch(
      req("/api/login", {
        metodo: "POST",
        corpo: { senha: "a".repeat(1200) },
        ip: "203.0.113.55",
      }),
      env,
    );
    expect(corpoGrande.status).toBe(413);

    const senhaLonga = await worker.fetch(
      req("/api/login", {
        metodo: "POST",
        corpo: { senha: "a".repeat(257) },
        ip: "203.0.113.55",
      }),
      env,
    );
    expect(senhaLonga.status).toBe(400);
  });
});
