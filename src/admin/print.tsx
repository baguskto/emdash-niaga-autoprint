/**
 * Print documents by hand: labels, packing slips, invoices and a packing list for the orders picked (FaRaQueen's
 * admin/cetak/label, invoice and packing pages in one). The preview is the real print page; Print sends it to the
 * browser's print dialog and records the prints, so the next copy of a label says REPRINT.
 *
 * Links in: ?kind=shipping_label&ids=12,13&size=A4-4up&slips=1 (the station's backlog link, a store's Orders page).
 */
import { useEffect, useRef, useState } from "react";
import type { DocumentKind, PaperSize } from "emdash-niaga-commerce-contracts";
import { KIND_SIZES } from "../documents/paper.js";
import { api, ApiError, CORE_BASE, Field, local, Notice, Preview, printHtml, useT } from "./ui.js";

interface Built {
	html: string;
	size: PaperSize;
	documents: { kind: DocumentKind; orderId?: string; orderCode?: string; shipmentId?: string; waybill?: string; previousPrints: number }[];
	skipped: { orderId: string; code?: string; reason: string; message: string }[];
	reprints: number;
}

const KINDS: DocumentKind[] = ["shipping_label", "packing_slip", "invoice", "packing_list", "test_sheet"];

const readQuery = () => {
	const q = new URLSearchParams(typeof location !== "undefined" ? location.search : "");
	const kind = (KINDS.includes(q.get("kind") as DocumentKind) ? q.get("kind") : "shipping_label") as DocumentKind;
	const ids = [...q.getAll("ids"), ...q.getAll("id")].flatMap((v) => v.split(",")).map((s) => s.trim()).filter(Boolean);
	return { kind, ids: ids.join(", "), size: q.get("size") ?? "", slips: q.get("slips") === "1" };
};

export function PrintPage() {
	const t = useT();
	const initial = useRef(readQuery());
	const [kind, setKind] = useState<DocumentKind>(initial.current.kind);
	const [ids, setIds] = useState(initial.current.ids);
	const [size, setSize] = useState<string>(initial.current.size || KIND_SIZES[initial.current.kind][0]!);
	const [slips, setSlips] = useState(initial.current.slips);
	const [built, setBuilt] = useState<Built | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [done, setDone] = useState("");
	const frames = useRef<HTMLDivElement>(null);

	const sizes = KIND_SIZES[kind];
	const needsOrders = kind !== "test_sheet";
	const idList = ids.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);

	const load = async () => {
		if (needsOrders && !idList.length) {
			setBuilt(null);
			return;
		}
		setLoading(true);
		setError("");
		try {
			setBuilt(await api<Built>("document", { query: { kind, ids: idList.join(","), size, slips: slips ? "1" : null } }));
			history.replaceState(null, "", `?${new URLSearchParams({ kind, ids: idList.join(","), size, ...(slips ? { slips: "1" } : {}) })}`);
		} catch (e) {
			setBuilt(null);
			setError(e instanceof ApiError && (e.status === 401 || e.status === 403) ? t("admin.station.error.session") : String((e as Error)?.message ?? e));
		} finally {
			setLoading(false);
		}
	};

	// Load once for a link that arrives with orders filled in; afterwards the Preview button reloads.
	useEffect(() => {
		if (!needsOrders || idList.length) void load();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const changeKind = (k: DocumentKind) => {
		setKind(k);
		if (!KIND_SIZES[k].includes(size as PaperSize)) setSize(KIND_SIZES[k][0]!);
		setBuilt(null);
	};

	const print = async () => {
		if (!built || !frames.current) return;
		setError("");
		setDone("");
		try {
			// Record when the print starts, as FaRaQueen did: a dialog cancelled after this still counts as printed,
			// which errs on the side of a REPRINT mark rather than two unmarked stickers.
			await api("print/record", { body: { stationId: local.get("station") || null, size: built.size, documents: built.documents } });
			const labels = built.documents.filter((d) => d.kind === "shipping_label" && d.orderId).map((d) => Number(d.orderId));
			if (labels.length) await api("orders/action", { base: CORE_BASE, body: { action: "printed", ids: labels } }).catch(() => undefined);
			await printHtml(built.html, frames.current, { emptyMessage: t("admin.station.error.frame_empty"), timeoutMessage: t("admin.station.error.frame_timeout") });
			setDone(t("admin.print.recorded"));
			await load();
		} catch (e) {
			setError(String((e as Error)?.message ?? e));
		}
	};

	return (
		<>
			<header className="na-head">
				<h1>{t("admin.print.title")}</h1>
				<p className="na-lead">{t("admin.print.lede")}</p>
			</header>

			<form
				className="na-panel na-form na-cols"
				onSubmit={(e) => {
					e.preventDefault();
					void load();
				}}
			>
				<Field label={t("admin.print.kind")}>
					<select value={kind} onChange={(e) => changeKind(e.target.value as DocumentKind)}>
						{KINDS.map((k) => (
							<option key={k} value={k}>
								{t(`kind.${k}` as never)}
							</option>
						))}
					</select>
				</Field>
				<Field label={t("admin.print.size")}>
					<select value={size} onChange={(e) => setSize(e.target.value)}>
						{sizes.map((s) => (
							<option key={s} value={s}>
								{t(`size.${s}` as never)}
							</option>
						))}
					</select>
				</Field>
				{needsOrders && (
					<div className="na-wide">
						<Field label={t("admin.print.orders")} hint={t("admin.print.orders_hint")}>
							<input inputMode="numeric" value={ids} onChange={(e) => setIds(e.target.value)} placeholder="12, 13, 15" />
						</Field>
					</div>
				)}
				{kind === "shipping_label" && (
					<label className="na-check na-wide">
						<input type="checkbox" checked={slips} onChange={(e) => setSlips(e.target.checked)} />
						<span>{t("admin.print.slips")}</span>
					</label>
				)}
				<div className="na-wide na-actions">
					<button type="submit" disabled={loading || (needsOrders && !idList.length)}>
						{t("admin.print.preview")}
					</button>
					<button type="button" className="na-primary" disabled={!built || !built.documents.length || loading} onClick={() => void print()}>
						{t("admin.print.print", { n: built?.documents.length ?? 0 })}
					</button>
				</div>
			</form>

			{error && <Notice tone="bad">{error}</Notice>}
			{done && <Notice tone="ok">{done}</Notice>}
			{built && built.reprints > 0 && <Notice tone="warn">{t("admin.print.reprints", { n: built.reprints })}</Notice>}
			{built && built.skipped.length > 0 && (
				<Notice tone="warn">
					{t("admin.print.skipped", { n: built.skipped.length })}
					<ul className="na-skip">
						{built.skipped.map((s) => (
							<li key={s.orderId}>
								<b>{s.code ?? `#${s.orderId}`}</b>: {s.message}
							</li>
						))}
					</ul>
				</Notice>
			)}

			{loading && !built ? (
				<p className="na-panel na-muted" role="status">
					{t("admin.station.status.loading")}
				</p>
			) : built && built.documents.length ? (
				<Preview html={built.html} title={t(`kind.${kind}` as never)} />
			) : (
				!error && <p className="na-panel na-muted">{t("admin.print.empty")}</p>
			)}
			<div className="na-frames" aria-hidden="true" ref={frames} />
		</>
	);
}
