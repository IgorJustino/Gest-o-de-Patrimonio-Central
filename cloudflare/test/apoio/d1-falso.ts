import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const ESQUEMA_INICIAL = readFileSync(
  new URL("../../migrations/0001_inicial.sql", import.meta.url),
  "utf8",
);
const ESQUEMA_0002 = readFileSync(
  new URL("../../migrations/0002_indice_alteracao.sql", import.meta.url),
  "utf8",
);

function normalizarParametro(valor: unknown): SQLInputValue {
  if (valor === undefined || valor === null) {
    return null;
  }
  if (typeof valor === "string" || typeof valor === "number" || typeof valor === "bigint") {
    return valor;
  }
  if (valor instanceof Uint8Array) {
    return valor;
  }
  throw new TypeError(`Tipo de parâmetro não suportado no D1 falso: ${typeof valor}`);
}

function criarMeta(changes = 0, lastRowId = 0): D1Meta & Record<string, unknown> {
  return {
    duration: 0,
    size_after: 0,
    rows_read: 0,
    rows_written: 0,
    last_row_id: lastRowId,
    changed_db: changes > 0,
    changes,
  };
}

class DeclaracaoD1Falsa {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: SQLInputValue[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    // Mesmo limite do D1 real (o SQLite local aceita muito mais).
    if (values.length > 100) {
      throw new Error(`D1_ERROR: too many SQL variables (${values.length} > 100)`);
    }
    return new DeclaracaoD1Falsa(
      this.db,
      this.sql,
      values.map(normalizarParametro),
    ) as unknown as D1PreparedStatement;
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const linha = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!linha) {
      return null;
    }
    if (colName !== undefined) {
      return (linha[colName] as T | undefined) ?? null;
    }
    return { ...linha } as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const linhas = stmt.all(...this.params) as Record<string, unknown>[];
    return {
      results: linhas.map((l) => ({ ...l }) as T),
      success: true,
      meta: criarMeta(),
    };
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const res = stmt.run(...this.params);
    return {
      results: [],
      success: true,
      meta: criarMeta(Number(res.changes), Number(res.lastInsertRowid)),
    };
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[] | [string[], ...T[]]> {
    const res = await this.all<Record<string, unknown>>();
    const linhas = res.results;
    if (linhas.length === 0) {
      return options?.columnNames ? ([[]] as unknown as [string[], ...T[]]) : [];
    }
    const colunas = Object.keys(linhas[0]!);
    const valores = linhas.map((l) => colunas.map((c) => l[c]) as T);
    if (options?.columnNames) {
      return [colunas, ...valores];
    }
    return valores;
  }
}

export class D1Falso {
  readonly sqlite: DatabaseSync;

  constructor(aplicarMigracao = true) {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    if (aplicarMigracao) {
      this.sqlite.exec(ESQUEMA_INICIAL);
      this.sqlite.exec(ESQUEMA_0002);
    }
  }

  prepare(query: string): D1PreparedStatement {
    return new DeclaracaoD1Falsa(this.sqlite, query) as unknown as D1PreparedStatement;
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const resultados: D1Result<T>[] = [];
      for (const stmt of statements) {
        resultados.push(await stmt.run<T>());
      }
      this.sqlite.exec("COMMIT");
      return resultados;
    } catch (erro) {
      this.sqlite.exec("ROLLBACK");
      throw erro;
    }
  }

  async exec(query: string): Promise<D1ExecResult> {
    this.sqlite.exec(query);
    return { count: 1, duration: 0 };
  }

  fechar(): void {
    this.sqlite.close();
  }
}

export function criarD1Falso(): D1Falso & D1Database {
  return new D1Falso() as unknown as D1Falso & D1Database;
}
