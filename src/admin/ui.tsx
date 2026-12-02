/**
 * Shared pieces of the print station's admin pages, rendered inside the EmDash admin shell next to the Niaga commerce
 * pages. Styling uses EmDash's Kumo design tokens (CSS variables the admin ships, light and dark), so the pages follow
 * the host theme without importing Kumo.
 *
 * Decisions (antislop R-31), kept in line with the commerce core's admin so both plugins read as one product:
 * - font: the admin's own (these pages belong to the host, not to a separate brand);
 * - one accent, the Kumo brand color, marks the screen's primary action (Pause or Resume, Print);
 * - radius 6 px on controls, 10 px on panels; no shadows except the paper preview, which sits on the page like paper;
 * - the station's state is the focal point: big state text, and a left edge whose color repeats the written state
 *   (active, paused, offline, printing), never color alone;
 * - the identity motif is the sticker itself: the print page previews the real document, black on white.
 * Layouts are built for 390 px first (packing on a phone) and widen at 720 px.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { en } from "../i18n/en.js";
import { langOf, t as translate, type MessageKey, type Params } from "../i18n/index.js";
import { documentReady } from "../documents/page.js";

export const PLUGIN_BASE = "/_emdash/api/plugins/niaga-autoprint/";
export const ADMIN_BASE = "/_emdash/admin/plugins/niaga-autoprint";
export const CORE_BASE = "/_emdash/api/plugins/niaga-commerce/";

export class ApiError extends Error {
	constructor(
		message: string,
		public readonly status: number,
		public readonly code?: string,
	) {
		super(message);
	}
}

/** The admin's language: EmDash's own when it is Indonesian, else English. */
export function adminLang(): "en" | "id" {
	const doc = typeof document !== "undefined" ? document.documentElement.lang : "";
	return langOf(doc) === "id" ? "id" : "en";
}

export function useT() {
	const lang = adminLang();
	return useCallback((key: MessageKey, params?: Params) => translate(lang, key, params), [lang]);
}

/** EmDash's private plugin routes need the X-EmDash-Request header (CSRF) and the session cookie. */
export async function api<T>(route: string, opts: { method?: "GET" | "POST"; body?: unknown; query?: Record<string, string | number | null | undefined>; base?: string } = {}): Promise<T> {
	const q = new URLSearchParams({ lang: adminLang() });
	for (const [k, v] of Object.entries(opts.query ?? {})) if (v != null && v !== "") q.set(k, String(v));
	const res = await fetch(`${opts.base ?? PLUGIN_BASE}${route}?${q}`, {
		method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
		credentials: "same-origin",
		cache: "no-store",
		headers: { "X-EmDash-Request": "1", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
		...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
	});
	const json = (await res.json().catch(() => null)) as { success?: boolean; data?: T; error?: { message?: string; code?: string } } | null;
	if (!res.ok || !json || json.success === false) throw new ApiError(json?.error?.message ?? `${res.status} ${res.statusText}`, res.status, json?.error?.code);
	return json.data as T;
}

/** Keeps a value in this browser only (the station id). A private window keeps it for the visit. */
export const local = {
	get: (k: string) => {
		try {
			return localStorage.getItem(`niaga-autoprint-${k}`);
		} catch {
			return null;
		}
	},
	set: (k: string, v: string) => {
		try {
			localStorage.setItem(`niaga-autoprint-${k}`, v);
		} catch {
			/* private window: settings last for this visit */
		}
	},
};

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Prints an HTML page from a hidden same-origin frame (srcdoc) and resolves after the print call returns. Kiosk
 * printing (Chrome or Edge with --kiosk-printing) sends it straight to the default printer; a normal browser shows its
 * dialog. Throws when the page has no document to print.
 */
export async function printHtml(html: string, host: HTMLElement, opts: { timeoutMs?: number; emptyMessage?: string; timeoutMessage?: string } = {}) {
	const frame = document.createElement("iframe");
	frame.title = "print";
	frame.width = "1";
	frame.height = "1";
	frame.setAttribute("aria-hidden", "true");
	frame.tabIndex = -1;
	host.appendChild(frame);
	try {
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(opts.timeoutMessage ?? "timeout")), opts.timeoutMs ?? 20_000);
			frame.onload = () => {
				clearTimeout(timer);
				resolve();
			};
			frame.srcdoc = html;
		});
		const doc = frame.contentDocument;
		const w = frame.contentWindow;
		if (!doc || !w) throw new Error(opts.emptyMessage ?? "empty");
		await Promise.race([documentReady(doc), sleep(10_000)]);
		if (!Number(doc.body?.dataset.documents ?? 0)) throw new Error(opts.emptyMessage ?? "empty");
		w.focus();
		w.print();
		await sleep(1500); // let the spooler take the job before the frame goes away
	} finally {
		frame.remove();
	}
}

/** Same-origin preview frame for a document page; runs the sticker fit step once loaded. */
export function Preview({ html, title, height }: { html: string; title: string; height?: number }) {
	const ref = useRef<HTMLIFrameElement>(null);
	const [h, setH] = useState(height ?? 640);
	useEffect(() => {
		const f = ref.current;
		if (!f) return;
		const onLoad = () => {
			const doc = f.contentDocument;
			if (!doc) return;
			// The page's own height after its screen zoom (a phone shrinks an A4 sheet), so the frame has no empty tail.
			const height = () => Math.ceil(doc.querySelector("main")?.getBoundingClientRect().bottom ?? doc.documentElement.scrollHeight) + 16;
			void documentReady(doc).then(() => setH(Math.min(Math.max(height(), 320), 6000)));
		};
		f.addEventListener("load", onLoad);
		return () => f.removeEventListener("load", onLoad);
	}, [html]);
	return <iframe ref={ref} className="na-preview" title={title} srcDoc={html} style={{ height: h }} />;
}

/* ---------- Styles ---------- */

const CSS = `
.na{--na-bg:var(--color-kumo-base,#fff);--na-card:var(--color-kumo-elevated,#fff);--na-sunk:var(--color-kumo-recessed,#f5f5f4);--na-line:var(--color-kumo-line,#e4e4e2);
--na-hair:var(--color-kumo-hairline,#ececea);--na-text:var(--text-color-kumo-default,#1c1c1c);--na-strong:var(--text-color-kumo-strong,#0d0d0d);--na-subtle:var(--text-color-kumo-subtle,#5c5c5c);
--na-brand:var(--color-kumo-brand,#c2410c);--na-brand-h:var(--color-kumo-brand-hover,#9a3412);--na-inverse:var(--text-color-kumo-inverse,#fff);--na-focus:var(--color-kumo-focus,#2563eb);
--na-ok:var(--text-color-kumo-success,#166534);--na-ok-t:var(--color-kumo-success-tint,#dcfce7);--na-warn:var(--text-color-kumo-warning,#854d0e);--na-warn-t:var(--color-kumo-warning-tint,#fef9c3);
--na-bad:var(--text-color-kumo-danger,#b91c1c);--na-bad-t:var(--color-kumo-danger-tint,#fee2e2);--na-info:var(--text-color-kumo-info,#1d4ed8);--na-info-t:var(--color-kumo-info-tint,#dbeafe);
color:var(--na-text);font-size:14px;line-height:1.45;padding:12px 12px 72px;max-width:1180px;margin:0 auto}
.na *,.na *::before,.na *::after{box-sizing:border-box}
.na h1{font-size:22px;line-height:1.2;margin:0;color:var(--na-strong);font-weight:650;letter-spacing:-0.01em}
.na h2{font-size:15px;margin:0 0 8px;color:var(--na-strong);font-weight:620}
.na p{margin:0}
.na a{color:inherit}
.na .na-head{display:grid;gap:6px;margin:4px 0 14px}
.na .na-lead{color:var(--na-subtle);max-width:72ch}
.na .na-panel{background:var(--na-card);border:1px solid var(--na-line);border-radius:10px;padding:14px;margin:0 0 12px;min-width:0}
.na .na-muted{color:var(--na-subtle)}
.na .na-small{font-size:12.5px}
.na .na-num{font-variant-numeric:tabular-nums}
.na .na-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;overflow-wrap:anywhere}
.na .na-grid{display:grid;gap:12px}
@media(min-width:720px){.na{padding:20px 24px 80px}.na h1{font-size:24px}.na .na-grid.na-2{grid-template-columns:minmax(0,1fr) minmax(0,1.4fr)}.na .na-form.na-cols{grid-template-columns:repeat(2,minmax(0,1fr))}}
.na button,.na .na-btn{font:inherit;cursor:pointer;min-height:44px;padding:0 14px;border-radius:6px;border:1px solid var(--na-line);background:var(--na-card);color:var(--na-strong);
display:inline-flex;align-items:center;justify-content:center;gap:6px;text-decoration:none;font-weight:560;white-space:nowrap}
.na button:hover,.na .na-btn:hover{background:var(--na-sunk)}
.na button:active,.na .na-btn:active{transform:translateY(1px)}
.na button:disabled{cursor:not-allowed;opacity:.55;transform:none}
.na .na-primary{background:var(--na-brand);border-color:var(--na-brand);color:var(--na-inverse);min-width:120px}
.na .na-primary:hover{background:var(--na-brand-h);border-color:var(--na-brand-h)}
.na .na-sm{min-height:36px;padding:0 10px;font-size:13px}
@media(pointer:coarse){.na .na-sm{min-height:44px}}
.na :focus-visible{outline:2px solid var(--na-focus);outline-offset:2px}
.na input,.na select{font:inherit;color:var(--na-text);background:var(--na-bg);border:1px solid var(--na-line);border-radius:6px;min-height:44px;padding:8px 10px;width:100%;min-width:0}
.na input[type=checkbox]{width:20px;height:20px;min-height:20px;accent-color:var(--na-brand);cursor:pointer;flex:none;margin-top:1px}
.na select,.na label[for],.na .na-check{cursor:pointer}
.na .na-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.na .na-field>span{font-size:13px;font-weight:560;color:var(--na-strong)}
.na .na-field>small{color:var(--na-subtle);font-size:12px}
.na .na-check{display:flex;gap:10px;align-items:flex-start;min-height:44px;padding-top:10px;max-width:72ch}
.na .na-form{display:grid;gap:10px}
.na .na-form .na-wide{grid-column:1/-1}
.na .na-note{border-radius:8px;padding:10px 12px;margin:0 0 12px;background:var(--na-sunk)}
.na .na-note.ok{background:var(--na-ok-t);color:var(--na-ok)}.na .na-note.bad{background:var(--na-bad-t);color:var(--na-bad)}.na .na-note.warn{background:var(--na-warn-t);color:var(--na-warn)}
.na .na-note a{font-weight:650;margin-left:4px}
.na .na-state-line{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px 16px;background:var(--na-card);border:1px solid var(--na-line);
border-left:6px solid var(--na-strong);border-radius:10px;padding:14px 16px;margin:0 0 12px}
.na .na-state-line[data-state=paused]{border-left-color:var(--na-warn)}
.na .na-state-line[data-state=off]{border-left-color:var(--na-bad)}
.na .na-state-line[data-state=busy]{border-left-color:var(--na-info)}
.na .na-state-main{font-size:22px;font-weight:700;color:var(--na-strong);letter-spacing:-0.01em;line-height:1.2}
.na .na-state-line[data-state=paused] .na-state-main{color:var(--na-warn)}
.na .na-state-line[data-state=off] .na-state-main{color:var(--na-bad)}
.na .na-state-sub{color:var(--na-subtle);margin-top:2px}
.na .na-actions{display:flex;gap:8px;flex-wrap:wrap}
.na .na-rows{list-style:none;margin:0;padding:0}
.na .na-rows li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:center;padding:8px 0;border-bottom:1px solid var(--na-hair);min-height:44px}
.na .na-rows li:last-child{border-bottom:0}
.na .na-rows .na-empty{display:block;color:var(--na-subtle);border-bottom:0}
.na .na-code{font-weight:700;color:var(--na-strong);white-space:nowrap}
.na .na-ok-t{color:var(--na-ok);font-weight:600}.na .na-bad-t{color:var(--na-bad);font-weight:600}
.na .na-count{color:var(--na-subtle);font-weight:500;font-variant-numeric:tabular-nums}
.na .na-cmd{display:grid;grid-template-columns:1fr;gap:6px;padding:10px 0;border-top:1px solid var(--na-hair)}
.na .na-cmd code{display:block;background:var(--na-sunk);border-radius:6px;padding:8px}
@media(min-width:720px){.na .na-cmd{grid-template-columns:110px minmax(0,1fr) auto;align-items:center}}
.na .na-how ol{margin:8px 0;padding-left:20px;display:grid;gap:6px;max-width:80ch}
.na .na-preview{display:block;width:100%;border:1px solid var(--na-line);border-radius:10px;background:#e9e9e7}
.na .na-frames{position:fixed;right:0;bottom:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none}
.na .na-skip{margin-top:6px;padding-left:18px}
@media(prefers-reduced-motion:reduce){.na *{transition:none!important;animation:none!important}.na button:active,.na .na-btn:active{transform:none}}
`;

let styled = false;
function Styles() {
	useEffect(() => {
		if (styled || typeof document === "undefined") return;
		styled = true;
		const el = document.createElement("style");
		el.dataset.niaga = "autoprint";
		el.textContent = CSS;
		document.head.append(el);
	}, []);
	return null;
}

export function Page({ children }: { children: ReactNode }) {
	return (
		<div className="na">
			<Styles />
			{children}
		</div>
	);
}

export function Notice({ tone, children }: { tone?: "ok" | "bad" | "warn"; children: ReactNode }) {
	return (
		<div className={`na-note ${tone ?? ""}`} role={tone === "bad" ? "alert" : "status"}>
			{children}
		</div>
	);
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
	return (
		<label className="na-field">
			<span>{label}</span>
			{children}
			{hint && <small>{hint}</small>}
		</label>
	);
}

/** Message keys are typed against the English catalogue. */
export type Key = keyof typeof en;
