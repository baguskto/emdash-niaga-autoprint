/**
 * Auto-print station: a page for the packing computer (FaRaQueen's "Mode cetak otomatis", ported). While it is open it
 * asks the server every 5 seconds for documents, claims each one (exactly once across computers) and prints it from a
 * hidden frame. A normal browser still shows its print dialog for every sticker; only Chrome or Edge started with
 * --kiosk-printing (or a print agent) prints without one. The page says so.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { PaperSize } from "emdash-niaga-commerce-contracts";
import { sizeFor } from "../documents/paper.js";
import type { Candidate, JobRow, StationRow } from "../queue/index.js";
import { ADMIN_BASE, adminLang, api, ApiError, CORE_BASE, Field, local, Notice, printHtml, useT, type Key } from "./ui.js";

interface StationState {
	now: string;
	station: StationRow | null;
	pending: Candidate[];
	recent: JobRow[];
	backlog: Candidate[];
	capabilities: { browser: boolean; printnode: boolean; reportToCore: boolean; source: boolean };
	sizes: PaperSize[];
	locale: { locale: string; timeZone: string };
}

interface Claimed {
	job: JobRow | null;
	html?: string;
	documents?: { kind: string; orderId?: string }[];
	paused?: boolean;
}

const POLL_MS = 5000;
const STALE_MS = 120_000;
/** Codes the server stores as a job's error when it closes a claim itself; shown in the admin's language. */
const REASONS = ["not_found", "not_paid", "cancelled", "no_waybill", "already_printed"];

export function StationPage() {
	const t = useT();
	const [id, setId] = useState<string | null>(() => local.get("station"));
	const [data, setData] = useState<StationState | null>(null);
	const [online, setOnline] = useState(true);
	const [error, setError] = useState("");
	const [printing, setPrinting] = useState("");
	const [name, setName] = useState("");
	const [copied, setCopied] = useState("");
	const busy = useRef(false);
	const frames = useRef<HTMLDivElement>(null);
	const latest = useRef<StationState | null>(null);
	latest.current = data;

	const tz = data?.locale.timeZone;
	const time = useCallback(
		(iso: string | null | undefined, withSeconds = false) =>
			iso
				? new Date(iso).toLocaleString(adminLang() === "id" ? "id-ID" : "en-GB", {
						...(tz ? { timeZone: tz } : {}),
						...(withSeconds ? {} : { day: "numeric", month: "short" }),
						hour: "2-digit",
						minute: "2-digit",
						...(withSeconds ? { second: "2-digit" } : {}),
					})
				: "",
		[t, tz],
	);

	const explain = useCallback(
		(e: unknown) => {
			if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return t("admin.station.error.session");
			if (e instanceof TypeError) return t("admin.station.error.offline");
			return String((e as Error)?.message ?? e);
		},
		[t],
	);

	/** Creates this browser's station on the first visit; the id stays in this browser. */
	useEffect(() => {
		if (id) return;
		api<StationRow>("station/save", { body: {} })
			.then((s) => {
				local.set("station", s.id);
				setId(s.id);
			})
			.catch((e) => {
				setOnline(false);
				setError(explain(e));
			});
	}, [id, explain]);

	const save = useCallback(
		async (patch: { name?: string; paper?: string; includeSlips?: boolean; paused?: boolean; since?: string }) => {
			if (!id) return;
			// Show the change at once (a checkbox must not snap back while the server answers); the reply confirms it.
			setData((d) =>
				d?.station
					? {
							...d,
							station: {
								...d.station,
								...(patch.name !== undefined ? { name: patch.name } : {}),
								...(patch.paper !== undefined ? { paper: patch.paper as PaperSize } : {}),
								...(patch.includeSlips !== undefined ? { include_slips: patch.includeSlips ? 1 : 0 } : {}),
								...(patch.paused !== undefined ? { paused: patch.paused ? 1 : 0 } : {}),
							},
						}
					: d,
			);
			try {
				const s = await api<StationRow>("station/save", { body: { id, ...patch } });
				setData((d) => (d ? { ...d, station: s } : d));
				setError("");
			} catch (e) {
				setError(explain(e));
			}
		},
		[id, explain],
	);

	const reportToCore = useCallback(async (job: JobRow) => {
		if (job.kind !== "shipping_label" || !job.order_id || !latest.current?.capabilities.reportToCore) return;
		// Core's work queue moves the order on from "ready to print"; a core without the route just answers 404.
		await api("orders/action", { base: CORE_BASE, body: { action: "printed", ids: [Number(job.order_id)] } }).catch(() => undefined);
	}, []);

	const printNext = useCallback(async () => {
		if (busy.current || !id || !frames.current) return;
		busy.current = true;
		try {
			for (;;) {
				const s = latest.current?.station;
				if (!s || s.paused) break;
				const claimed = await api<Claimed>("station/claim", { body: { stationId: id } });
				if (!claimed.job || !claimed.html) break;
				const job = claimed.job;
				setPrinting(`${job.order_code ?? ""} ${job.kind === "packing_slip" ? `(${t("admin.station.job.slip")})` : ""}`.trim());
				let ok = true;
				let failure = "";
				try {
					await printHtml(claimed.html, frames.current, { emptyMessage: t("admin.station.error.frame_empty"), timeoutMessage: t("admin.station.error.frame_timeout") });
				} catch (e) {
					ok = false;
					failure = String((e as Error)?.message ?? e);
				}
				await api("station/complete", { body: { jobId: job.id, ok, error: failure } });
				if (ok) await reportToCore(job);
			}
		} catch (e) {
			setError(explain(e));
		} finally {
			busy.current = false;
			setPrinting("");
		}
	}, [id, t, explain, reportToCore]);

	const refreshing = useRef(false);
	const refresh = useCallback(async () => {
		if (!id || refreshing.current) return;
		refreshing.current = true;
		try {
			const d = await api<StationState>("station", { query: { id } });
			if (!d.station) {
				// The station row is gone (a new database): start a new one.
				local.set("station", "");
				setId(null);
				return;
			}
			setData(d);
			setOnline(true);
			setError("");
			if (d.pending.length && !d.station.paused) void printNext().then(() => void refresh());
		} catch (e) {
			setOnline(false);
			setError(explain(e));
		} finally {
			refreshing.current = false;
		}
	}, [id, explain, printNext]);

	useEffect(() => {
		if (!id) return;
		void refresh();
		const timer = setInterval(() => void refresh(), POLL_MS);
		const onVisible = () => {
			if (!document.hidden) void refresh();
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [id, refresh]);

	useEffect(() => {
		if (data?.station) setName((n) => n || data.station!.name);
	}, [data?.station]);

	const station = data?.station ?? null;

	const reprint = async (job: JobRow) => {
		if (busy.current || !frames.current) return;
		busy.current = true;
		setPrinting(t("admin.station.reprint"));
		try {
			const r = await api<Claimed>("station/reprint", { body: { jobId: job.id, stationId: id } });
			if (!r.job || !r.html) throw new Error(t("admin.station.error.frame_empty"));
			let ok = true;
			let failure = "";
			try {
				await printHtml(r.html, frames.current, { emptyMessage: t("admin.station.error.frame_empty"), timeoutMessage: t("admin.station.error.frame_timeout") });
			} catch (e) {
				ok = false;
				failure = String((e as Error)?.message ?? e);
			}
			await api("station/complete", { body: { jobId: r.job.id, ok, error: failure } });
			if (ok) await reportToCore(r.job);
		} catch (e) {
			setError(explain(e));
		} finally {
			busy.current = false;
			setPrinting("");
			void refresh();
		}
	};

	const testPrint = async () => {
		if (busy.current || !frames.current) return;
		busy.current = true;
		setPrinting(t("admin.station.test"));
		try {
			// A sheet station (4 per A4 or letter) prints the 100x150 test sticker at 100%: its ruler still checks the scale.
			const size = sizeFor("test_sheet", station?.paper);
			const doc = await api<{ html: string; documents: { kind: string }[] }>("document", { query: { kind: "test_sheet", size } });
			await printHtml(doc.html, frames.current, { emptyMessage: t("admin.station.error.frame_empty"), timeoutMessage: t("admin.station.error.frame_timeout") });
			await api("print/record", { body: { stationId: id, size, documents: [{ kind: "test_sheet" }] } });
		} catch (e) {
			setError(explain(e));
		} finally {
			busy.current = false;
			setPrinting("");
			void refresh();
		}
	};

	const copy = async (key: string, text: string) => {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(key);
		} catch {
			setCopied(`${key}:failed`);
		}
		setTimeout(() => setCopied(""), 2000);
	};

	const stateName = !online ? "off" : printing ? "busy" : station?.paused ? "paused" : "on";
	const pendingCount = data?.pending.length ?? 0;
	const main = !data && online ? t("admin.station.status.loading") : stateName === "off" ? t("admin.station.status.offline") : stateName === "busy" ? t("admin.station.status.printing", { what: printing }) : stateName === "paused" ? t("admin.station.status.paused") : t("admin.station.status.active");
	const sub = !data && online
		? t("admin.station.status.connecting")
		: stateName === "off"
			? t("admin.station.status.retry")
			: stateName === "busy"
				? t("admin.station.status.printing_hint")
				: stateName === "paused"
					? pendingCount
						? t("admin.station.status.paused_waiting", { n: pendingCount })
						: t("admin.station.status.paused_none")
					: t("admin.station.status.checked", { time: time(data?.now, true) });

	const url = typeof location !== "undefined" ? `${location.origin}${ADMIN_BASE}` : ADMIN_BASE;
	const commands = [
		{ key: "mac", label: "macOS", cmd: `open -na "Google Chrome" --args --kiosk-printing --user-data-dir="$HOME/Library/Application Support/NiagaPrint" "${url}"` },
		{ key: "win", label: "Windows", cmd: `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --kiosk-printing --user-data-dir="C:\\NiagaPrint" "${url}"` },
		{ key: "linux", label: "Linux", cmd: `google-chrome --kiosk-printing --user-data-dir="$HOME/.config/niaga-print" "${url}"` },
	];

	const jobStatus = (j: JobRow) => {
		if (j.status === "printed") return <span className="na-ok-t">{t("admin.station.job.printed", { time: time(j.printed_at) })}</span>;
		if (j.status === "failed") return <span className="na-bad-t">{t("admin.station.job.failed", { error: REASONS.includes(j.error ?? "") ? t(`reason.${j.error}` as Key) : (j.error ?? "") })}</span>;
		if (Date.now() - Date.parse(j.claimed_at) > STALE_MS) return <span className="na-bad-t">{t("admin.station.job.stale")}</span>;
		return <span className="na-muted">{t("admin.station.job.printing")}</span>;
	};
	const kindName = (k: string) => (k === "shipping_label" ? t("admin.station.job.label") : k === "packing_slip" ? t("admin.station.job.slip") : t(`kind.${k}` as never));

	return (
		<>
			<header className="na-head">
				<h1>{t("admin.station.title")}</h1>
				<p className="na-lead">{t("admin.station.lede")}</p>
			</header>

			<section className="na-state-line" data-state={stateName} aria-live="polite" aria-label={t("admin.station.title")}>
				<div>
					<p className="na-state-main">{main}</p>
					<p className="na-state-sub">{sub}</p>
				</div>
				<div className="na-actions">
					<button type="button" className="na-primary" aria-pressed={!!station?.paused} disabled={!station} onClick={() => void save({ paused: !station?.paused }).then(() => void refresh())}>
						{station?.paused ? t("admin.station.resume") : t("admin.station.pause")}
					</button>
					<button type="button" disabled={!station || !!printing} onClick={() => void testPrint()}>
						{t("admin.station.test")}
					</button>
				</div>
			</section>

			{error && (
				<Notice tone="bad">
					{error} {t("admin.station.error.retrying")}
				</Notice>
			)}
			{data && data.backlog.length > 0 && (
				<Notice tone="warn">
					{data.backlog.length === 1 ? t("admin.station.backlog_one") : t("admin.station.backlog", { n: data.backlog.length })}
					<a href={`${ADMIN_BASE}/print?kind=shipping_label&ids=${data.backlog.map((b) => b.orderId).join(",")}`}>
						{data.backlog.length === 1 ? t("admin.station.backlog_open_one") : t("admin.station.backlog_open", { n: data.backlog.length })}
					</a>
				</Notice>
			)}

			<div className="na-grid na-2">
				<section className="na-panel" aria-label={t("admin.station.queue")}>
					<h2>
						{t("admin.station.queue")} {pendingCount > 0 && <span className="na-count">({pendingCount})</span>}
					</h2>
					<ul className="na-rows">
						{!data ? (
							<li className="na-empty">{t("admin.station.status.loading")}</li>
						) : data.pending.length === 0 ? (
							<li className="na-empty">{station?.include_slips ? t("admin.station.queue_empty_slips") : t("admin.station.queue_empty")}</li>
						) : (
							data.pending.map((c) => (
								<li key={c.key}>
									<span>
										<span className="na-code">{c.orderCode}</span>{" "}
										{c.kind === "packing_slip" ? <span className="na-muted">{t("admin.station.slip_no_waybill")}</span> : <span className="na-mono">{c.waybill}</span>}
									</span>
									<span className="na-muted na-small">{time(c.at)}</span>
								</li>
							))
						)}
					</ul>
				</section>

				<section className="na-panel" aria-label={t("admin.station.history")}>
					<h2>{t("admin.station.history")}</h2>
					<p className="na-muted na-small">{t("admin.station.history_hint")}</p>
					<ul className="na-rows">
						{!data ? (
							<li className="na-empty">{t("admin.station.status.loading")}</li>
						) : data.recent.length === 0 ? (
							<li className="na-empty">{t("admin.station.history_empty")}</li>
						) : (
							data.recent.map((j) => (
								<li key={j.id}>
									<span>
										<span className="na-code">{j.order_code ?? kindName(j.kind)}</span>{" "}
										<span className="na-muted">
											{kindName(j.kind)}
											{j.copy > 1 ? ` #${j.copy}` : ""}
											{j.source !== "auto" ? `, ${j.source === "reprint" ? t("admin.station.job.reprint_of") : t("admin.station.job.manual")}` : ""}, {j.station}
										</span>
										<br />
										{jobStatus(j)}
									</span>
									{j.status !== "claimed" || Date.now() - Date.parse(j.claimed_at) > STALE_MS ? (
										<button type="button" className="na-sm" disabled={!!printing} onClick={() => void reprint(j)} aria-label={`${t("admin.station.reprint")} ${j.order_code ?? kindName(j.kind)}`}>
											{t("admin.station.reprint")}
										</button>
									) : (
										<span />
									)}
								</li>
							))
						)}
					</ul>
				</section>
			</div>

			<section className="na-panel" aria-label={t("admin.station.settings")}>
				<h2>{t("admin.station.settings")}</h2>
				<div className="na-form na-cols">
					<Field label={t("admin.station.name")} hint={t("admin.station.name_hint")}>
						<input maxLength={60} value={name} placeholder={t("admin.station.name_default")} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== station?.name && void save({ name })} />
					</Field>
					<Field label={t("admin.station.paper")}>
						<select value={station?.paper ?? "100x150mm"} disabled={!station} onChange={(e) => void save({ paper: e.target.value })}>
							{(data?.sizes ?? ["100x150mm"]).map((s) => (
								<option key={s} value={s}>
									{t(`size.${s}` as never)}
								</option>
							))}
						</select>
					</Field>
					<label className="na-check na-wide">
						<input type="checkbox" checked={!!station?.include_slips} disabled={!station} onChange={(e) => void save({ includeSlips: e.target.checked }).then(() => void refresh())} />
						<span>{t("admin.station.slips")}</span>
					</label>
					<div className="na-wide na-actions" style={{ alignItems: "center" }}>
						<p className="na-small" style={{ flex: "1 1 260px" }}>
							{station &&
								t("admin.station.since", {
									what: station.include_slips ? t("admin.station.since_both") : t("admin.station.since_labels"),
									when: station.include_slips ? t("admin.station.since_paid_or_booked") : t("admin.station.since_booked"),
									time: time(station.since),
								})}
						</p>
						<button type="button" disabled={!station} onClick={() => void save({ since: "now" }).then(() => void refresh())}>
							{t("admin.station.reset_since")}
						</button>
					</div>
				</div>
			</section>

			<section className="na-panel na-how" id="how" aria-label={t("admin.station.how")}>
				<h2>{t("admin.station.how")}</h2>
				<p>{t("admin.station.how_1")}</p>
				<ol>
					<li>{t("admin.station.how_kiosk")}</li>
					<li>
						{t("admin.station.how_agent")} {data?.capabilities.printnode ? <b>{t("admin.station.printnode_on")}</b> : null}
					</li>
				</ol>
				{commands.map((c) => (
					<div className="na-cmd" key={c.key}>
						<b className="na-small">{c.label}</b>
						<code className="na-mono">{c.cmd}</code>
						<button type="button" className="na-sm" onClick={() => void copy(c.key, c.cmd)} aria-label={`${t("admin.station.copy")} ${c.label}`}>
							{copied === c.key ? t("admin.station.copied") : copied === `${c.key}:failed` ? t("admin.station.copy_failed") : t("admin.station.copy")}
						</button>
					</div>
				))}
				<p className="na-muted na-small">{t("admin.station.how_more")}</p>
			</section>
			<div className="na-frames" aria-hidden="true" ref={frames} />
		</>
	);
}
