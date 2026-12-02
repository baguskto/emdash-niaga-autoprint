/**
 * The print queue behind the Auto-print station (ported from FaRaQueen's autoprint.ts and migration 0006).
 *
 * Work arrives as events from core's outbox (order.paid, shipment.booked and the follow-ups that cancel or complete
 * them) and waits in niaga_print_queue. A station claims a document before it prints: one INSERT ... SELECT picks the
 * oldest waiting document nobody claimed and writes its niaga_print_jobs row in the same statement, so two stations
 * (or two tabs) polling at the same moment never get the same one. niaga_print_jobs.job_key is UNIQUE as a second
 * guard. A claim is never handed out again, also when the print fails: the history shows it with a reprint button,
 * because a sticker printed twice is worse than a sticker the packer is asked to check.
 *
 * The station never calls a carrier and never writes core's tables; it reads documents through the contracts'
 * OrderDocumentSource when it prints.
 */
import type { CommerceEvent, DocumentKind, PaperSize, PrintJob } from "emdash-niaga-commerce-contracts";
import { all, changes, first, nowIso, run, type Db } from "../db.js";
import { MIGRATIONS, type Migration } from "./migrations.generated.js";

export { MIGRATIONS, type Migration };

// ---------- Schema ----------

const MIGRATIONS_TABLE = "CREATE TABLE IF NOT EXISTS niaga_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)";

/** Applies the station's migrations, each in one batch with its record in niaga_migrations (shared with core). */
export async function migrate(db: Db, now = nowIso()): Promise<string[]> {
	await run(db, MIGRATIONS_TABLE);
	const applied: string[] = [];
	for (const m of MIGRATIONS) {
		if (await first(db, "SELECT 1 FROM niaga_migrations WHERE id = ?", m.id)) continue;
		await db.batch([...m.statements.map((s) => db.prepare(s)), db.prepare("INSERT OR IGNORE INTO niaga_migrations (id, applied_at) VALUES (?, ?)").bind(m.id, now)]);
		applied.push(m.id);
	}
	return applied;
}

const ready = new WeakMap<Db, Promise<void>>();

/** Once per isolate and database (auto mode). A failure is not cached, so the next request tries again. */
export function ensureSchema(db: Db): Promise<void> {
	let p = ready.get(db);
	if (!p) {
		p = migrate(db).then(
			() => undefined,
			(err) => {
				ready.delete(db);
				throw err;
			},
		);
		ready.set(db, p);
	}
	return p;
}

/** All migrations as one SQL script for `wrangler d1 execute --file` (the deploy-step mode). */
export function migrationScript(now = nowIso()): string {
	const parts = [`${MIGRATIONS_TABLE};`];
	for (const m of MIGRATIONS) {
		parts.push(`-- ${m.id}`);
		for (const s of m.statements) parts.push(`${s};`);
		parts.push(`INSERT OR IGNORE INTO niaga_migrations (id, applied_at) VALUES ('${m.id}', '${now}');`);
	}
	return `${parts.join("\n")}\n`;
}

// ---------- Rows ----------

export interface JobRow {
	id: number;
	job_key: string;
	kind: DocumentKind;
	source: "auto" | "manual" | "reprint";
	order_id: string | null;
	order_code: string | null;
	shipment_id: string | null;
	waybill: string | null;
	station: string;
	station_id: string | null;
	paper: string | null;
	copy: number;
	reprint_of: number | null;
	status: "claimed" | "printed" | "failed";
	error: string | null;
	claimed_by: string | null;
	claimed_at: string;
	printed_at: string | null;
}

export interface QueueRow {
	doc_key: string;
	kind: "shipping_label" | "packing_slip";
	order_id: string;
	order_code: string;
	shipment_id: string | null;
	provider: string | null;
	waybill: string | null;
	state: "waiting" | "cancelled" | "picked_up";
	event_id: string;
	ready_at: string | null;
	created_at: string;
	updated_at: string;
}

export interface StationRow {
	id: string;
	name: string;
	paper: PaperSize;
	include_slips: number;
	paused: number;
	since: string;
	last_seen_at: string | null;
	created_at: string;
	updated_at: string;
}

/** The contracts' PrintJob for a row. */
export function toPrintJob(r: JobRow): PrintJob {
	return {
		id: String(r.id),
		jobKey: r.job_key,
		kind: r.kind,
		orderId: r.order_id ?? "",
		...(r.shipment_id ? { shipmentId: r.shipment_id } : {}),
		station: r.station,
		status: r.status,
		...(r.error ? { error: r.error } : {}),
		...(r.claimed_by ? { claimedBy: r.claimed_by } : {}),
		claimedAt: r.claimed_at,
		...(r.printed_at ? { printedAt: r.printed_at } : {}),
	};
}

const validIso = (s: string | null | undefined, fallback: string) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : fallback);

// ---------- Event intake (core's outbox, at least once) ----------

/** Shipment statuses after the courier took the parcel: the parcel already carries its label. */
const AFTER_PICKUP = new Set(["picked_up", "in_transit", "out_for_delivery", "delivered", "on_hold", "failed", "returning", "returned"]);

/** The events the station subscribes to. */
export const EVENT_TYPES = ["order.paid", "order.cancelled", "order.expired", "shipment.booked", "shipment.waybill", "shipment.cancelled", "shipment.status"] as const;

/**
 * Applies one outbox event to the queue. Idempotent: delivery is at least once, and a second delivery of the same
 * event (or a later event about the same document) never creates a second document. Returns what changed.
 */
export async function applyEvent(db: Db, e: CommerceEvent, now = nowIso()): Promise<"queued" | "updated" | "ignored"> {
	const at = validIso(e.occurredAt, now);
	switch (e.type) {
		case "order.paid": {
			// A late payment whose stock is gone is flagged for the admin and never shipped blind (audit H2): no slip.
			if (e.data.needsAttention) return "ignored";
			const r = await run(
				db,
				`INSERT INTO niaga_print_queue (doc_key, kind, order_id, order_code, event_id, ready_at, created_at, updated_at)
				 VALUES (?, 'packing_slip', ?, ?, ?, ?, ?, ?) ON CONFLICT(doc_key) DO NOTHING`,
				`slip:${e.data.orderId}`,
				e.data.orderId,
				e.data.orderCode,
				e.id,
				at,
				now,
				now,
			);
			return changes(r) ? "queued" : "ignored";
		}
		case "shipment.booked": {
			if (e.data.kind === "return") return "ignored"; // a return label is the buyer's to print, from the carrier
			const r = await run(
				db,
				`INSERT INTO niaga_print_queue (doc_key, kind, order_id, order_code, shipment_id, provider, waybill, event_id, ready_at, created_at, updated_at)
				 VALUES (?, 'shipping_label', ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(doc_key) DO NOTHING`,
				`label:${e.data.shipmentId}`,
				e.data.orderId,
				e.data.orderCode,
				e.data.shipmentId,
				e.data.provider,
				e.data.waybill ?? null,
				e.id,
				e.data.waybill ? at : null,
				now,
				now,
			);
			return changes(r) ? "queued" : "ignored";
		}
		case "shipment.waybill": {
			const r = await run(
				db,
				"UPDATE niaga_print_queue SET waybill = ?, ready_at = COALESCE(ready_at, ?), updated_at = ? WHERE doc_key = ? AND state = 'waiting'",
				e.data.waybill,
				at,
				now,
				`label:${e.data.shipmentId}`,
			);
			return changes(r) ? "updated" : "ignored";
		}
		case "shipment.cancelled": {
			const r = await run(db, "UPDATE niaga_print_queue SET state = 'cancelled', updated_at = ? WHERE doc_key = ? AND state = 'waiting'", now, `label:${e.data.shipmentId}`);
			return changes(r) ? "updated" : "ignored";
		}
		case "shipment.status": {
			const state = e.data.status === "cancelled" || e.data.status === "rejected" ? "cancelled" : AFTER_PICKUP.has(e.data.status) ? "picked_up" : null;
			if (!state) return "ignored";
			const r = await run(db, "UPDATE niaga_print_queue SET state = ?, updated_at = ? WHERE doc_key = ? AND state = 'waiting'", state, now, `label:${e.data.shipmentId}`);
			return changes(r) ? "updated" : "ignored";
		}
		case "order.cancelled":
		case "order.expired": {
			const r = await run(db, "UPDATE niaga_print_queue SET state = 'cancelled', updated_at = ? WHERE order_id = ? AND state = 'waiting'", now, e.data.orderId);
			return changes(r) ? "updated" : "ignored";
		}
		default:
			return "ignored";
	}
}

// ---------- Stations ----------

export interface StationInput {
	id?: string | null;
	name?: string;
	paper?: PaperSize;
	includeSlips?: boolean;
	paused?: boolean;
	/** "now" restarts the station's window; an ISO time sets it. */
	since?: string;
}

const cleanName = (s: unknown, fallback: string) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || fallback;

const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

export const getStation = (db: Db, id: string) => first<StationRow>(db, "SELECT * FROM niaga_print_stations WHERE id = ?", id);

/** Creates the station (no id or an unknown id) or updates the fields given. */
export async function saveStation(db: Db, input: StationInput, opts: { now?: string; defaultName?: string; defaultPaper?: PaperSize } = {}): Promise<StationRow> {
	const now = opts.now ?? nowIso();
	const existing = input.id ? await getStation(db, input.id) : null;
	if (!existing) {
		const id = input.id && /^[A-Za-z0-9_-]{6,64}$/.test(input.id) ? input.id : newId("st");
		await run(
			db,
			`INSERT INTO niaga_print_stations (id, name, paper, include_slips, paused, since, last_seen_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO NOTHING`,
			id,
			cleanName(input.name, opts.defaultName ?? "Packing computer"),
			input.paper ?? opts.defaultPaper ?? "100x150mm",
			input.includeSlips ? 1 : 0,
			input.paused ? 1 : 0,
			input.since && input.since !== "now" ? validIso(input.since, now) : now,
			now,
			now,
			now,
		);
		return (await getStation(db, id))!;
	}
	await run(
		db,
		`UPDATE niaga_print_stations SET name = ?, paper = ?, include_slips = ?, paused = ?, since = ?, last_seen_at = ?, updated_at = ? WHERE id = ?`,
		input.name !== undefined ? cleanName(input.name, existing.name) : existing.name,
		input.paper ?? existing.paper,
		input.includeSlips !== undefined ? (input.includeSlips ? 1 : 0) : existing.include_slips,
		input.paused !== undefined ? (input.paused ? 1 : 0) : existing.paused,
		input.since === "now" ? now : input.since ? validIso(input.since, existing.since) : existing.since,
		now,
		now,
		existing.id,
	);
	return (await getStation(db, existing.id))!;
}

export const touchStation = (db: Db, id: string, now = nowIso()) => run(db, "UPDATE niaga_print_stations SET last_seen_at = ? WHERE id = ?", now, id);

export const listStations = (db: Db) => all<StationRow>(db, "SELECT * FROM niaga_print_stations ORDER BY COALESCE(last_seen_at, created_at) DESC LIMIT 50");

// ---------- Queue views ----------

export interface Candidate {
	key: string;
	kind: "shipping_label" | "packing_slip";
	orderId: string;
	orderCode: string;
	shipmentId: string | null;
	waybill: string | null;
	provider: string | null;
	at: string;
}

const LABEL_WAITING = `q.kind = 'shipping_label' AND q.state = 'waiting' AND q.waybill IS NOT NULL AND q.ready_at IS NOT NULL
	AND NOT EXISTS (SELECT 1 FROM niaga_print_jobs j WHERE j.kind = 'shipping_label' AND j.shipment_id = q.shipment_id)`;

// A slip is for a paid order that has no label yet: once a waybill exists (queued or printed), the label is what prints.
const SLIP_WAITING = `q.kind = 'packing_slip' AND q.state = 'waiting' AND q.ready_at IS NOT NULL
	AND NOT EXISTS (SELECT 1 FROM niaga_print_jobs j WHERE j.kind = 'packing_slip' AND j.order_id = q.order_id)
	AND NOT EXISTS (SELECT 1 FROM niaga_print_jobs j WHERE j.kind = 'shipping_label' AND j.order_id = q.order_id)
	AND NOT EXISTS (SELECT 1 FROM niaga_print_queue l WHERE l.kind = 'shipping_label' AND l.order_id = q.order_id AND l.state != 'cancelled' AND l.waybill IS NOT NULL)`;

const CANDIDATE_COLS = `q.doc_key AS key, q.kind, q.order_id AS orderId, q.order_code AS orderCode, q.shipment_id AS shipmentId, q.waybill, q.provider, q.ready_at AS at`;

/** What is waiting to print for a station, oldest first: labels, and slips when the station opted in. */
export async function pending(db: Db, opts: { since: string; slips?: boolean; limit?: number }): Promise<Candidate[]> {
	const since = validIso(opts.since, nowIso());
	const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
	const labels = await all<Candidate>(db, `SELECT ${CANDIDATE_COLS} FROM niaga_print_queue q WHERE ${LABEL_WAITING} AND q.ready_at >= ? ORDER BY q.ready_at, q.doc_key LIMIT ?`, since, limit);
	const slips = opts.slips ? await all<Candidate>(db, `SELECT ${CANDIDATE_COLS} FROM niaga_print_queue q WHERE ${SLIP_WAITING} AND q.ready_at >= ? ORDER BY q.ready_at, q.doc_key LIMIT ?`, since, limit) : [];
	return [...labels, ...slips].sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key)).slice(0, limit);
}

/**
 * Labels that became printable before the station's window and never printed (by hand or automatically). The station
 * does not print these on its own, so opening it never fires a surprise stack; the page offers them for one print.
 */
export async function backlog(db: Db, since: string, limit = 100): Promise<Candidate[]> {
	return all<Candidate>(db, `SELECT ${CANDIDATE_COLS} FROM niaga_print_queue q WHERE ${LABEL_WAITING} AND q.ready_at < ? ORDER BY q.ready_at LIMIT ?`, validIso(since, nowIso()), limit);
}

// ---------- Claims ----------

export interface ClaimOptions {
	station: Pick<StationRow, "id" | "name" | "since" | "paper"> & { include_slips?: number };
	actor?: string | null;
	now?: string;
}

const JOB_COLS = "job_key, kind, source, order_id, order_code, shipment_id, waybill, station, station_id, paper, copy, status, claimed_by, claimed_at";

/**
 * The claim statements. One statement each: it picks the oldest waiting document nobody claimed and writes the job in
 * the same INSERT ... SELECT, so the read and the write cannot be split by another station. Parameters, in order:
 * station name, station id, paper, actor, now, since. Exported for the concurrency test, which runs them from worker
 * threads on separate database connections.
 */
export const CLAIM_LABEL_SQL = `INSERT OR IGNORE INTO niaga_print_jobs (${JOB_COLS})
	SELECT 'label:' || q.shipment_id || ':0', 'shipping_label', 'auto', q.order_id, q.order_code, q.shipment_id, q.waybill, ?, ?, ?, 1, 'claimed', ?, ?
	FROM niaga_print_queue q WHERE ${LABEL_WAITING} AND q.ready_at >= ? ORDER BY q.ready_at, q.doc_key LIMIT 1
	RETURNING *`;

export const CLAIM_SLIP_SQL = `INSERT OR IGNORE INTO niaga_print_jobs (${JOB_COLS})
	SELECT 'slip:' || q.order_id, 'packing_slip', 'auto', q.order_id, q.order_code, NULL, NULL, ?, ?, ?, 1, 'claimed', ?, ?
	FROM niaga_print_queue q WHERE ${SLIP_WAITING} AND q.ready_at >= ? ORDER BY q.ready_at, q.doc_key LIMIT 1
	RETURNING *`;

/**
 * Claims the oldest waiting document for this station, or returns null when there is none. Labels go before slips: a
 * booked parcel is waiting for a courier. Exactly once: the claim is a single INSERT ... SELECT guarded by NOT EXISTS
 * and the UNIQUE job_key, so concurrent stations each get a different document or nothing.
 */
export async function claimNext(db: Db, opts: ClaimOptions): Promise<JobRow | null> {
	const now = opts.now ?? nowIso();
	const s = opts.station;
	const params = [s.name, s.id, s.paper, opts.actor ?? null, now, validIso(s.since, now)];
	const label = await all<JobRow>(db, CLAIM_LABEL_SQL, ...params);
	if (label[0]) return label[0];
	if (!s.include_slips) return null;
	const slip = await all<JobRow>(db, CLAIM_SLIP_SQL, ...params);
	return slip[0] ?? null;
}

export const getJob = (db: Db, id: number) => first<JobRow>(db, "SELECT * FROM niaga_print_jobs WHERE id = ?", id);

/** Closes a claimed job after the station sent it to the printer (ok) or could not. Never reopens a closed job. */
export async function completeJob(db: Db, jobId: number, r: { ok: boolean; error?: string; now?: string }): Promise<{ ok: true; job: JobRow } | { ok: false; error: "not_found" | "closed" }> {
	const now = r.now ?? nowIso();
	const job = await getJob(db, jobId);
	if (!job) return { ok: false, error: "not_found" };
	const upd = await run(
		db,
		"UPDATE niaga_print_jobs SET status = ?, error = ?, printed_at = CASE WHEN ? THEN ? ELSE printed_at END WHERE id = ? AND status = 'claimed'",
		r.ok ? "printed" : "failed",
		r.ok ? null : String(r.error ?? "print failed").slice(0, 200),
		r.ok ? 1 : 0,
		now,
		jobId,
	);
	if (!changes(upd)) return { ok: false, error: "closed" };
	return { ok: true, job: (await getJob(db, jobId))! };
}

export interface ManualDoc {
	kind: DocumentKind;
	orderId?: string | null;
	orderCode?: string | null;
	shipmentId?: string | null;
	waybill?: string | null;
}

/**
 * Records a print made by hand (the print page) or a reprint from the history, as printed. A label print takes the
 * next free `label:<shipment>:<n>` key in the same statement, so two people printing the same label at once get two
 * different copy numbers and the next sticker says REPRINT. Returns the rows in the order given.
 */
export async function recordPrints(
	db: Db,
	docs: ManualDoc[],
	opts: { source: "manual" | "reprint"; station: { id?: string | null; name: string; paper?: string | null }; actor?: string | null; reprintOf?: number | null; status?: "claimed" | "printed"; now?: string },
): Promise<JobRow[]> {
	const now = opts.now ?? nowIso();
	const status = opts.status ?? "printed";
	const out: JobRow[] = [];
	for (const d of docs.slice(0, 200)) {
		const common = [d.orderId ?? null, d.orderCode ?? null, d.shipmentId ?? null, d.waybill ?? null, opts.station.name, opts.station.id ?? null, opts.station.paper ?? null];
		let rows: JobRow[];
		if (d.kind === "shipping_label" && d.shipmentId) {
			rows = await all<JobRow>(
				db,
				`INSERT INTO niaga_print_jobs (job_key, kind, source, order_id, order_code, shipment_id, waybill, station, station_id, paper, copy, reprint_of, status, claimed_by, claimed_at, printed_at)
				 SELECT 'label:' || ?3 || ':' || n, 'shipping_label', ?1, ?2, ?4, ?3, ?5, ?6, ?7, ?8, p + 1, ?9, ?10, ?11, ?12, CASE WHEN ?10 = 'printed' THEN ?12 END
				 FROM (SELECT count(*) AS n, COALESCE(sum(status = 'printed'), 0) AS p FROM niaga_print_jobs WHERE kind = 'shipping_label' AND shipment_id = ?3)
				 RETURNING *`,
				opts.source,
				common[0],
				d.shipmentId,
				common[1],
				common[3],
				common[4],
				common[5],
				common[6],
				opts.reprintOf ?? null,
				status,
				opts.actor ?? null,
				now,
			);
		} else {
			rows = await all<JobRow>(
				db,
				`INSERT INTO niaga_print_jobs (job_key, kind, source, order_id, order_code, shipment_id, waybill, station, station_id, paper, copy, reprint_of, status, claimed_by, claimed_at, printed_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?) RETURNING *`,
				`${opts.source}:${d.kind}:${crypto.randomUUID()}`,
				d.kind,
				opts.source,
				...common,
				opts.reprintOf ?? null,
				status,
				opts.actor ?? null,
				now,
				status === "printed" ? now : null,
			);
		}
		if (rows[0]) out.push(rows[0]);
	}
	return out;
}

/**
 * A reprint from the history: a new job for the same document (claimed, the page closes it after printing). The old
 * job keeps its status, so the history tells the first copy from the second.
 */
export async function reprintJob(db: Db, jobId: number, opts: { station: { id?: string | null; name: string; paper?: string | null }; actor?: string | null; now?: string }) {
	const job = await getJob(db, jobId);
	if (!job) return null;
	const [row] = await recordPrints(db, [{ kind: job.kind, orderId: job.order_id, orderCode: job.order_code, shipmentId: job.shipment_id, waybill: job.waybill }], {
		source: "reprint",
		station: opts.station,
		actor: opts.actor ?? null,
		reprintOf: job.id,
		status: "claimed",
		...(opts.now ? { now: opts.now } : {}),
	});
	return row ?? null;
}

/** Printed label copies of a shipment, as the station counts them. */
export async function labelPrints(db: Db, shipmentIds: string[]): Promise<Map<string, number>> {
	const ids = [...new Set(shipmentIds.filter(Boolean))].slice(0, 200);
	if (!ids.length) return new Map();
	const rows = await all<{ shipment_id: string; n: number }>(
		db,
		`SELECT shipment_id, count(*) AS n FROM niaga_print_jobs WHERE kind = 'shipping_label' AND status = 'printed' AND shipment_id IN (${ids.map(() => "?").join(",")}) GROUP BY shipment_id`,
		...ids,
	);
	return new Map(rows.map((r) => [String(r.shipment_id), Number(r.n)]));
}

/** The latest jobs of every station, newest first, for the history list. */
export const recentJobs = (db: Db, limit = 30) => all<JobRow>(db, "SELECT * FROM niaga_print_jobs ORDER BY claimed_at DESC, id DESC LIMIT ?", Math.min(Math.max(limit, 1), 100));
