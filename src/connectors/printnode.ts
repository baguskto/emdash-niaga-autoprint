/**
 * PrintNode connector, a stub behind a capability flag (planned for phase 6, architecture section 6).
 *
 * PrintNode prints with no page open: a client app on the packing computer registers its printers, and the server
 * posts print jobs to api.printnode.com. What is missing is a PDF of the sticker on the server (Workers have no
 * browser; pdf-lib or Cloudflare Browser Rendering would make one), so this connector only sends PDF documents and
 * refuses HTML with a clear error. It is off unless the store switches it on, and it never sees a secret it was not
 * given: the API key comes from a Worker variable by name.
 *
 * The claim (niaga_print_jobs.job_key) stays the exactly-once guard: a job is sent once, by the station that claimed it.
 */
import type { PaperSize, PrintConnector, PrintJob } from "emdash-niaga-commerce-contracts";

export const PRINTNODE_API = "https://api.printnode.com";

export interface PrintNodeConfig {
	enabled: boolean;
	apiKey?: string;
	printerId?: number;
	fetch?: typeof fetch;
	baseUrl?: string;
}

export type ConnectorResult = { ok: true } | { ok: false; error: string; retryable: boolean };

const toBase64 = (bytes: Uint8Array) => {
	let s = "";
	for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(s);
};

export interface PrintNodeConnector extends PrintConnector {
	id: "printnode";
	/** The capability flag as the admin sees it. */
	readonly enabled: boolean;
}

export function createPrintNodeConnector(config: PrintNodeConfig): PrintNodeConnector {
	const doFetch = config.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
	return {
		id: "printnode",
		enabled: config.enabled,
		async send(job: PrintJob, document: { html: string } | { pdf: Uint8Array }, opts: { size: PaperSize; copies: number }): Promise<ConnectorResult> {
			if (!config.enabled) return { ok: false, error: "connector_off", retryable: false };
			if (!("pdf" in document)) return { ok: false, error: "printnode_needs_pdf", retryable: false };
			if (!config.apiKey || !config.printerId) return { ok: false, error: "printnode_not_configured", retryable: false };
			let res: Response;
			try {
				res = await doFetch(`${config.baseUrl ?? PRINTNODE_API}/printjobs`, {
					method: "POST",
					headers: { authorization: `Basic ${btoa(`${config.apiKey}:`)}`, "content-type": "application/json" },
					body: JSON.stringify({
						printerId: config.printerId,
						title: `${job.kind} ${job.jobKey}`.slice(0, 100),
						contentType: "pdf_base64",
						content: toBase64(document.pdf),
						source: "emdash-niaga-autoprint",
						qty: Math.max(1, Math.min(opts.copies, 10)),
					}),
				});
			} catch (err) {
				return { ok: false, error: `printnode_unreachable: ${String((err as Error)?.message ?? err).slice(0, 120)}`, retryable: true };
			}
			if (res.ok) return { ok: true };
			const retryable = res.status === 429 || res.status >= 500;
			return { ok: false, error: `printnode_http_${res.status}`, retryable };
		},
	};
}
