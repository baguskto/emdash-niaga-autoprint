/**
 * The bridge to the Workers runtime: the D1 binding and Worker env. The only module that imports `cloudflare:workers`,
 * so everything else runs on node:sqlite in the tests.
 */
import * as workers from "cloudflare:workers";
import type { Db } from "../db.js";
import { DEFAULTS, type NiagaAutoprintOptions } from "../options.js";
import { ensureSchema } from "../queue/index.js";

const KEY = Symbol.for("niaga.autoprint.host");

interface HostState {
	options: NiagaAutoprintOptions;
}

function state(): HostState {
	const g = globalThis as unknown as Record<symbol, HostState | undefined>;
	return (g[KEY] ??= { options: {} });
}

export function configureHost(options: NiagaAutoprintOptions) {
	state().options = options;
}

export const hostOptions = () => state().options;

export function workerEnv(): Record<string, unknown> {
	return (workers.env ?? {}) as Record<string, unknown>;
}

export function database(): Db {
	const name = state().options.d1Binding ?? DEFAULTS.d1Binding;
	const binding = workerEnv()[name];
	if (!binding) throw new Error(`niaga-autoprint: D1 binding "${name}" not found in the Worker env`);
	return binding as Db;
}

/** The database with the station's tables in place (auto mode), once per isolate. */
export async function readyDb(): Promise<Db> {
	const db = database();
	if (state().options.migrations !== "manual") await ensureSchema(db);
	return db;
}
