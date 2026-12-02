/** The PrintNode connector stub: off by default, refuses HTML, and sends a PDF job when switched on and configured. */
import type { PrintJob } from "emdash-niaga-commerce-contracts";
import { describe, expect, it } from "vitest";
import { createPrintNodeConnector } from "../src/connectors/printnode.js";

const job: PrintJob = { id: "1", jobKey: "label:101:0", kind: "shipping_label", orderId: "1", shipmentId: "101", station: "Meja", status: "claimed", claimedAt: "2026-12-02T00:00:00.000Z" };
const pdf = { pdf: new TextEncoder().encode("%PDF-1.7 test") };
const opts = { size: "100x150mm" as const, copies: 1 };

describe("PrintNode connector (stub behind a capability flag)", () => {
	it("does nothing while the capability is off", async () => {
		const calls: unknown[] = [];
		const c = createPrintNodeConnector({ enabled: false, apiKey: "k", printerId: 1, fetch: async (...a) => (calls.push(a), new Response(null, { status: 201 })) });
		expect(c.enabled).toBe(false);
		expect(await c.send(job, pdf, opts)).toEqual({ ok: false, error: "connector_off", retryable: false });
		expect(calls).toEqual([]);
	});

	it("refuses HTML (PDF rendering on the server is not built yet) and a missing key or printer", async () => {
		expect(await createPrintNodeConnector({ enabled: true, apiKey: "k", printerId: 1 }).send(job, { html: "<p>x</p>" }, opts)).toEqual({ ok: false, error: "printnode_needs_pdf", retryable: false });
		expect(await createPrintNodeConnector({ enabled: true }).send(job, pdf, opts)).toEqual({ ok: false, error: "printnode_not_configured", retryable: false });
	});

	it("posts a pdf_base64 job with basic auth and maps errors to retryable or not", async () => {
		const seen: { url: string; init: RequestInit }[] = [];
		const ok = createPrintNodeConnector({
			enabled: true,
			apiKey: "test-key",
			printerId: 42,
			fetch: async (url, init) => {
				seen.push({ url: String(url), init: init! });
				return new Response("123", { status: 201 });
			},
		});
		expect(await ok.send(job, pdf, { ...opts, copies: 2 })).toEqual({ ok: true });
		expect(seen[0]!.url).toBe("https://api.printnode.com/printjobs");
		expect(new Headers(seen[0]!.init.headers).get("authorization")).toBe(`Basic ${btoa("test-key:")}`);
		expect(JSON.parse(String(seen[0]!.init.body))).toMatchObject({ printerId: 42, contentType: "pdf_base64", content: btoa("%PDF-1.7 test"), qty: 2, source: "emdash-niaga-autoprint" });
		const status = (s: number) => createPrintNodeConnector({ enabled: true, apiKey: "k", printerId: 1, fetch: async () => new Response(null, { status: s }) }).send(job, pdf, opts);
		expect(await status(401)).toEqual({ ok: false, error: "printnode_http_401", retryable: false });
		expect(await status(429)).toEqual({ ok: false, error: "printnode_http_429", retryable: true });
		expect(await status(503)).toEqual({ ok: false, error: "printnode_http_503", retryable: true });
		const down = createPrintNodeConnector({ enabled: true, apiKey: "k", printerId: 1, fetch: async () => Promise.reject(new TypeError("fetch failed")) });
		expect(await down.send(job, pdf, opts)).toMatchObject({ ok: false, retryable: true });
	});
});
