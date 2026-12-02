/**
 * Exactly once under real concurrency: eight stations, each in its own worker thread with its own connection to one
 * database file, released at the same instant, claim until the queue is empty. Every document must be claimed by
 * exactly one station and none twice. (The other claim tests share one connection, which serialises them; this one
 * does not.)
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vitest";
import { all } from "../src/db.js";
import { applyEvent, CLAIM_LABEL_SQL, CLAIM_SLIP_SQL } from "../src/queue/index.js";
import { createTestDb } from "./support/d1.js";
import { booked, NOW, paid } from "./support/samples.js";

const dir = mkdtempSync(join(tmpdir(), "niaga-autoprint-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Report {
	station: string;
	claimed: string[];
	busy: number;
}

async function race(path: string, stations: number): Promise<Report[]> {
	const start = new SharedArrayBuffer(4);
	const ready: Promise<void>[] = [];
	const workers = Array.from({ length: stations }, (_, i) =>
		new Promise<Report>((resolve, reject) => {
			const w = new Worker(new URL("./support/claim-worker.mjs", import.meta.url), {
				workerData: { path, labelSql: CLAIM_LABEL_SQL, slipSql: CLAIM_SLIP_SQL, station: { id: `station-${i + 1}`, name: `Meja ${i + 1}` }, since: NOW, start },
			});
			ready.push(new Promise((r) => w.once("message", () => r())));
			w.once("message", () => w.once("message", resolve));
			w.once("error", reject);
		}),
	);
	// Every thread has opened its connection and waits at the gate; release them together.
	await Promise.all(ready);
	const gate = new Int32Array(start);
	Atomics.store(gate, 0, 1);
	Atomics.notify(gate, 0);
	return Promise.all(workers);
}

describe("exactly-once claims under concurrency", () => {
	it("8 stations racing over 120 documents: each claimed once, by one station, none twice", async () => {
		const path = join(dir, "race.sqlite");
		const db = await createTestDb({ path });
		// 120 paid orders; 80 of them booked with a waybill. Every station prints labels and slips.
		for (let i = 1; i <= 120; i++) await applyEvent(db, paid(String(i), NOW), NOW);
		for (let i = 1; i <= 80; i++) await applyEvent(db, booked(String(i), String(1000 + i), `WB${String(i).padStart(10, "0")}`), NOW);

		const reports = await race(path, 8);
		const keys = reports.flatMap((r) => r.claimed);
		expect(keys).toHaveLength(120);
		expect(new Set(keys).size).toBe(120);
		expect(keys.filter((k) => k.startsWith("label:")).sort()).toEqual(Array.from({ length: 80 }, (_, i) => `label:${1001 + i}:0`).sort());
		// Orders with a label get no slip: slips only for the 40 paid orders without a booking.
		expect(keys.filter((k) => k.startsWith("slip:")).sort()).toEqual(Array.from({ length: 40 }, (_, i) => `slip:${81 + i}`).sort());
		// The work really was shared: more than one station claimed something.
		expect(reports.filter((r) => r.claimed.length > 0).length).toBeGreaterThan(1);

		const rows = await all<{ job_key: string; n: number }>(db, "SELECT job_key, count(*) AS n FROM niaga_print_jobs GROUP BY job_key HAVING n > 1");
		expect(rows).toEqual([]);
		const perOrder = await all<{ order_id: string; n: number }>(db, "SELECT order_id, count(*) AS n FROM niaga_print_jobs GROUP BY order_id HAVING n > 1");
		expect(perOrder).toEqual([]);
		db.sqlite.close();
	});

	it("a second race over the same database finds nothing left to claim", async () => {
		const path = join(dir, "race.sqlite");
		const reports = await race(path, 4);
		expect(reports.flatMap((r) => r.claimed)).toEqual([]);
	});
});
