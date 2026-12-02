/**
 * The slice of D1 the print station uses, typed structurally so the same code runs on Cloudflare D1 and on node:sqlite
 * in the tests (the shape core uses too). Nothing here imports cloudflare:workers.
 */
export interface DbMeta {
	changes?: number;
	last_row_id?: number;
}

export interface DbResult<T = Record<string, unknown>> {
	results?: T[];
	success?: boolean;
	meta?: DbMeta;
}

export interface DbStatement {
	bind(...values: unknown[]): DbStatement;
	first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
	all<T = Record<string, unknown>>(): Promise<DbResult<T>>;
	run(): Promise<DbResult>;
}

export interface Db {
	prepare(sql: string): DbStatement;
	/** All statements in one transaction: all commit or none do. */
	batch(statements: DbStatement[]): Promise<DbResult[]>;
}

const clean = (params: unknown[]) => params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p));

export async function all<T>(db: Db, sql: string, ...params: unknown[]): Promise<T[]> {
	const r = await db.prepare(sql).bind(...clean(params)).all<T>();
	return r.results ?? [];
}

export async function first<T>(db: Db, sql: string, ...params: unknown[]): Promise<T | null> {
	return (await db.prepare(sql).bind(...clean(params)).first<T>()) ?? null;
}

export async function run(db: Db, sql: string, ...params: unknown[]): Promise<DbResult> {
	return db.prepare(sql).bind(...clean(params)).run();
}

export const stmt = (db: Db, sql: string, ...params: unknown[]): DbStatement => db.prepare(sql).bind(...clean(params));

export const changes = (r: DbResult | undefined) => r?.meta?.changes ?? 0;

export const nowIso = () => new Date().toISOString();
