/**
 * The station's private admin API (/_emdash/api/plugins/niaga-autoprint/<route>). EmDash authenticates the caller
 * (Contributor and up: packers print) and checks CSRF; the handlers take their database and document source from
 * injected getters, so the tests call them on node:sqlite.
 *
 * Documents come back as JSON ({ html }), not as a raw text/html response: EmDash 1.7 refuses active content types on
 * raw plugin routes. The admin pages print that HTML from a same-origin srcdoc frame.
 */
import type { DocumentKind, OrderDocumentSource, PaperSize } from "emdash-niaga-commerce-contracts";
import { PluginRouteError } from "emdash";
import type { Db } from "./db.js";
import { canReport, reportPrinted } from "./core.js";
import { buildDocuments, type BuildResult } from "./documents/index.js";
import { isPaperSize, KIND_SIZES, LABEL_SIZES } from "./documents/paper.js";
import { t } from "./i18n/index.js";
import { DEFAULTS, type NiagaAutoprintOptions } from "./options.js";
import { backlog, claimNext, completeJob, getJob, getStation, labelPrints, pending, recentJobs, recordPrints, reprintJob, saveStation, touchStation, type JobRow, type ManualDoc } from "./queue/index.js";

export interface RouteDeps {
	db: () => Promise<Db>;
	source: () => OrderDocumentSource | undefined;
	options: () => NiagaAutoprintOptions;
	env?: () => Record<string, unknown>;
}

interface Caller {
	email: string;
	/** The admin's language ("lang" query) for messages; documents use the store's locale. */
	locale: string;
}

type Ctx = { request: Request; input?: unknown; user?: { email: string; role: number; name?: string | null } | null };
type Handler = (deps: RouteDeps, me: Caller, q: URLSearchParams, body: Record<string, unknown>) => Promise<unknown>;

const KINDS: DocumentKind[] = ["shipping_label", "packing_slip", "invoice", "packing_list", "test_sheet"];
const asObject = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (v == null ? "" : String(v));
const posInt = (v: unknown) => {
	const n = Number(v);
	return Number.isInteger(n) && n > 0 ? n : 0;
};
const adminLocale = (lang: string | null, fallback: string) => (lang === "id" ? "id-ID" : lang === "en" ? "en-US" : fallback);
/** ids=1,2 and repeated ids or id, as FaRaQueen's print pages accepted them. */
export const idsFrom = (v: unknown): string[] =>
	(Array.isArray(v) ? v : [v])
		.flatMap((x) => str(x).split(","))
		.map((s) => s.trim())
		.filter(Boolean);

const bad = (me: Caller, detail: string) => new PluginRouteError("BAD_REQUEST", t(me.locale, "error.bad_request", { detail }), 400);

function route(methods: ("GET" | "POST")[], handler: Handler, deps: RouteDeps) {
	return {
		methods,
		permission: "content:read_drafts" as const,
		handler: async (ctx: Ctx) => {
			const user = ctx.user;
			const q = new URL(ctx.request.url).searchParams;
			const opts = deps.options();
			const locale = adminLocale(q.get("lang"), opts.locale ?? DEFAULTS.locale);
			if (!user || user.role < 20) throw new PluginRouteError("FORBIDDEN", "Forbidden", 403);
			return handler(deps, { email: user.email, locale }, q, asObject(ctx.input));
		},
	};
}

const docLocale = (o: NiagaAutoprintOptions) => ({ locale: o.locale ?? DEFAULTS.locale, timeZone: o.timeZone ?? DEFAULTS.timeZone });

function capabilities(deps: RouteDeps) {
	const o = deps.options();
	return { browser: true, printnode: !!o.printnode?.enabled, reportToCore: o.reportToCore !== false && canReport(deps.source()), source: !!deps.source() };
}

/** Builds the document for a claimed or reprinted job, with the copy number the station knows. */
async function jobDocument(deps: RouteDeps, db: Db, job: JobRow): Promise<BuildResult & { job: JobRow }> {
	const o = deps.options();
	const counts = job.shipment_id ? await labelPrints(db, [job.shipment_id]) : new Map<string, number>();
	const res = await buildDocuments(deps.source(), {
		kind: job.kind,
		orderIds: job.order_id ? [job.order_id] : [],
		size: job.paper,
		...docLocale(o),
		stationPrints: counts,
	});
	return { ...res, job };
}

export function createRoutes(deps: RouteDeps) {
	return {
		/** Everything the station page shows: its settings, what waits, the history of every station, the backlog. */
		station: route(
			["GET"],
			async (d, me, q) => {
				const db = await d.db();
				const id = str(q.get("id"));
				const s = id ? await getStation(db, id) : null;
				if (s) await touchStation(db, s.id);
				const [waiting, recent, old] = s ? await Promise.all([pending(db, { since: s.since, slips: !!s.include_slips }), recentJobs(db, 30), backlog(db, s.since)]) : [[], await recentJobs(db, 30), []];
				return { now: new Date().toISOString(), station: s, pending: waiting, recent, backlog: old, capabilities: capabilities(d), sizes: LABEL_SIZES, locale: docLocale(d.options()), lang: me.locale };
			},
			deps,
		),

		/** Creates this browser's station on first visit, or saves its name, paper, slips, pause and window. */
		"station/save": route(
			["POST"],
			async (d, me, _q, b) => {
				const db = await d.db();
				if (b.paper !== undefined && !(isPaperSize(b.paper) && LABEL_SIZES.includes(b.paper as PaperSize))) throw bad(me, "paper");
				return saveStation(
					db,
					{
						id: b.id ? str(b.id) : null,
						...(b.name !== undefined ? { name: str(b.name) } : {}),
						...(b.paper !== undefined ? { paper: b.paper as PaperSize } : {}),
						...(b.includeSlips !== undefined ? { includeSlips: !!b.includeSlips } : {}),
						...(b.paused !== undefined ? { paused: !!b.paused } : {}),
						...(b.since !== undefined ? { since: str(b.since) } : {}),
					},
					{ defaultName: t(me.locale, "admin.station.name_default"), defaultPaper: d.options().defaultPaper ?? DEFAULTS.defaultPaper },
				);
			},
			deps,
		),

		/** Claims the next document for this station and returns it ready to print, or { job: null }. */
		"station/claim": route(
			["POST"],
			async (d, me, _q, b) => {
				const db = await d.db();
				const s = await getStation(db, str(b.stationId));
				if (!s) throw new PluginRouteError("NOT_FOUND", t(me.locale, "error.not_found"), 404);
				if (s.paused) return { job: null, paused: true };
				for (let attempt = 0; attempt < 3; attempt++) {
					const job = await claimNext(db, { station: s, actor: me.email });
					if (!job) return { job: null };
					const doc = await jobDocument(d, db, job);
					// Printed by hand in core's admin before the station saw it: never auto print a second sticker.
					const first = doc.documents[0];
					if (job.source === "auto" && job.kind === "shipping_label" && first && first.previousPrints > 0) {
						await completeJob(db, job.id, { ok: false, error: "already_printed" });
						continue;
					}
					if (!doc.documents.length) {
						const reason = doc.skipped[0]?.reason ?? "not_found";
						await completeJob(db, job.id, { ok: false, error: reason });
						continue;
					}
					return { job, html: doc.html, documents: doc.documents };
				}
				return { job: null };
			},
			deps,
		),

		/** The page reports back after it sent a job to the printer, or could not. A printed job is reported to core here. */
		"station/complete": route(
			["POST"],
			async (d, me, _q, b) => {
				const jobId = posInt(b.jobId);
				if (!jobId) throw bad(me, "jobId");
				const r = await completeJob(await d.db(), jobId, { ok: !!b.ok, ...(b.error ? { error: str(b.error) } : {}) });
				if (!r.ok) throw new PluginRouteError(r.error === "not_found" ? "NOT_FOUND" : "CONFLICT", t(me.locale, r.error === "not_found" ? "error.not_found" : "error.closed"), r.error === "not_found" ? 404 : 409);
				const core = r.job.status === "printed" ? await reportPrinted(d.source(), r.job, d.options().reportToCore !== false) : null;
				return { ok: true, job: r.job, core };
			},
			deps,
		),

		/** A reprint from the history: a new job for the same document, returned ready to print. */
		"station/reprint": route(
			["POST"],
			async (d, me, _q, b) => {
				const db = await d.db();
				const s = b.stationId ? await getStation(db, str(b.stationId)) : null;
				const job = await reprintJob(db, posInt(b.jobId), { station: { id: s?.id ?? null, name: s?.name ?? me.email, paper: s?.paper ?? null }, actor: me.email });
				if (!job) throw new PluginRouteError("NOT_FOUND", t(me.locale, "error.not_found"), 404);
				const doc = await jobDocument(d, db, job);
				return { job, html: doc.html, documents: doc.documents, skipped: doc.skipped };
			},
			deps,
		),

		/** Documents for the print page: labels, slips, invoices, a packing list or a test sheet, as one HTML page. */
		document: route(
			["GET"],
			async (d, me, q) => {
				const kind = str(q.get("kind")) as DocumentKind;
				if (!KINDS.includes(kind)) throw bad(me, "kind");
				const size = q.get("size");
				if (size && !(isPaperSize(size) && KIND_SIZES[kind].includes(size))) throw bad(me, "size");
				const ids = idsFrom([...q.getAll("ids"), ...q.getAll("id")]);
				const source = d.source();
				if (!source && kind !== "test_sheet") throw new PluginRouteError("PRECONDITION_FAILED", t(me.locale, "error.no_source"), 412);
				const db = await d.db();
				const res = await buildDocuments(source, { kind, orderIds: ids, size, slips: q.get("slips") === "1", ...docLocale(d.options()), messageLocale: me.locale, stationPrints: new Map() });
				const shipments = res.documents.map((x) => x.shipmentId).filter((x): x is string => !!x);
				if (shipments.length && kind === "shipping_label") {
					// Rebuild with the station's own copy count when it knows more prints than core does.
					const counts = await labelPrints(db, shipments);
					if ([...counts.values()].some((n) => n > 0)) return buildDocuments(source, { kind, orderIds: ids, size, slips: q.get("slips") === "1", ...docLocale(d.options()), messageLocale: me.locale, stationPrints: counts });
				}
				return res;
			},
			deps,
		),

		/**
		 * The print page records what it printed by hand when the print starts; the next label copy says REPRINT. Each
		 * document is reported to core too, so the order moves on without a browser call to core's admin API.
		 */
		"print/record": route(
			["POST"],
			async (d, me, _q, b) => {
				const db = await d.db();
				const s = b.stationId ? await getStation(db, str(b.stationId)) : null;
				const docs = (Array.isArray(b.documents) ? b.documents : []).slice(0, 200).map(asObject);
				const clean: ManualDoc[] = [];
				for (const x of docs) {
					const kind = str(x.kind) as DocumentKind;
					if (!KINDS.includes(kind)) throw bad(me, "documents.kind");
					clean.push({ kind, orderId: x.orderId ? str(x.orderId) : null, orderCode: x.orderCode ? str(x.orderCode) : null, shipmentId: x.shipmentId ? str(x.shipmentId) : null, waybill: x.waybill ? str(x.waybill) : null });
				}
				const jobs = await recordPrints(db, clean, { source: "manual", station: { id: s?.id ?? null, name: s?.name ?? me.email, paper: isPaperSize(b.size) ? b.size : null }, actor: me.email });
				const report = d.options().reportToCore !== false;
				const core = [];
				for (const job of jobs) core.push(await reportPrinted(d.source(), job, report));
				return { recorded: jobs.length, jobs, core };
			},
			deps,
		),

		/** One job, for the history's detail and for tests. */
		job: route(
			["GET"],
			async (d, me, q) => {
				const job = await getJob(await d.db(), posInt(q.get("id")));
				if (!job) throw new PluginRouteError("NOT_FOUND", t(me.locale, "error.not_found"), 404);
				return job;
			},
			deps,
		),
	};
}

export type Routes = ReturnType<typeof createRoutes>;
