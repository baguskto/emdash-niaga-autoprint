/**
 * One print station in its own thread with its own SQLite connection: claims documents with the station's real claim
 * statements until nothing is left, and reports what it got. Plain JS so a worker thread runs it without a transform.
 */
import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";

const { path, labelSql, slipSql, station, since, start } = workerData;
const db = new DatabaseSync(path);
db.exec("PRAGMA busy_timeout = 20000");
const label = db.prepare(labelSql);
const slip = db.prepare(slipSql);
const claimed = [];
let busy = 0;

// Everyone starts at the same moment, so the claims really overlap: say ready, then wait for the gate.
const gate = new Int32Array(start);
parentPort.postMessage({ ready: true });
Atomics.wait(gate, 0, 0);
// A station polls, prints, then polls again; a short random pause after each claim lets the others interleave.
const nap = new Int32Array(new SharedArrayBuffer(4));

for (;;) {
	const now = new Date().toISOString();
	const params = [station.name, station.id, "100x150mm", `${station.id}@example.com`, now, since];
	let row;
	try {
		row = label.get(...params) ?? slip.get(...params);
	} catch (err) {
		// SQLITE_BUSY past the timeout: the claim did not happen; try again like a station's next poll.
		if (String(err?.message ?? err).includes("locked") || String(err?.message ?? err).includes("busy")) {
			busy++;
			continue;
		}
		throw err;
	}
	if (!row) break;
	claimed.push(row.job_key);
	Atomics.wait(nap, 0, 0, Math.random() * 2);
}
db.close();
parentPort.postMessage({ station: station.id, claimed, busy });
