/**
 * Just enough of D1 over node:sqlite for the tests: prepare, bind, first, all, run and an atomic batch() (the commerce
 * core's shim, with the station's migrations applied). A file path gives a database other connections (worker
 * threads in the concurrency test) can open at the same time.
 */
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import type { Db, DbResult, DbStatement } from "../../src/db.js";
import { migrate } from "../../src/queue/index.js";

const clean = (params: unknown[]) => params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p)) as SQLInputValue[];

class Stmt implements DbStatement {
	constructor(
		private readonly sqlite: DatabaseSync,
		readonly sql: string,
		private readonly params: unknown[] = [],
	) {}
	bind(...params: unknown[]): Stmt {
		return new Stmt(this.sqlite, this.sql, params);
	}
	private st(): StatementSync {
		return this.sqlite.prepare(this.sql);
	}
	async first<T>(col?: string): Promise<T | null> {
		const row = this.st().get(...clean(this.params)) as Record<string, unknown> | undefined;
		if (!row) return null;
		return (col ? row[col] : { ...row }) as T;
	}
	async all<T>(): Promise<DbResult<T>> {
		return this.exec() as DbResult<T>;
	}
	async run(): Promise<DbResult> {
		return this.exec();
	}
	exec(): DbResult {
		const st = this.st();
		if (st.columns().length) {
			const results = (st.all(...clean(this.params)) as Record<string, unknown>[]).map((r) => ({ ...r }));
			const c = this.sqlite.prepare("SELECT changes() AS c").get() as { c: number };
			return { results, success: true, meta: { changes: Number(c.c) } };
		}
		const r = st.run(...clean(this.params));
		return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
	}
}

export type TestDb = Db & { sqlite: DatabaseSync };

export function wrap(sqlite: DatabaseSync): TestDb {
	return {
		sqlite,
		prepare: (sql: string) => new Stmt(sqlite, sql),
		async batch(stmts: DbStatement[]) {
			sqlite.exec("BEGIN IMMEDIATE");
			try {
				const out = (stmts as Stmt[]).map((s) => s.exec());
				sqlite.exec("COMMIT");
				return out;
			} catch (err) {
				sqlite.exec("ROLLBACK");
				throw err;
			}
		},
	};
}

/** A database with the station's migrations applied: in memory, or a file other connections can share. */
export async function createTestDb(opts: { path?: string; migrate?: boolean } = {}): Promise<TestDb> {
	const sqlite = new DatabaseSync(opts.path ?? ":memory:");
	if (opts.path) sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000;");
	sqlite.exec("PRAGMA foreign_keys = ON");
	const db = wrap(sqlite);
	if (opts.migrate !== false) await migrate(db);
	return db;
}
