/**
 * Locale-aware formatting for printed documents: dates in the store's time zone with the zone written out ("2 Des
 * 2026, 14.05 WIB", "Dec 2, 2026, 02:05 AM EST"), money from integer minor units, weights and phone numbers. Nothing
 * here hard-codes a zone or a currency (FaRaQueen audit M3 and M4 were exactly that bug).
 */
import { CURRENCY_EXPONENT, type Address, type Money } from "emdash-niaga-commerce-contracts";

export interface FormatContext {
	/** BCP 47, e.g. "id-ID", "en-US". */
	locale: string;
	/** IANA zone, e.g. "Asia/Jakarta". */
	timeZone: string;
}

const safeLocale = (locale: string) => {
	try {
		return Intl.getCanonicalLocales(locale)[0] ?? "en-US";
	} catch {
		return "en-US";
	}
};

const safeZone = (timeZone: string) => {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
		return timeZone;
	} catch {
		return "UTC";
	}
};

/** "2 Des 2026, 14.05 WIB": the print time on every sticker, invoice and list. */
export function stamp(iso: string | Date, ctx: FormatContext): string {
	const d = typeof iso === "string" ? new Date(iso) : iso;
	if (Number.isNaN(d.getTime())) return "";
	return new Intl.DateTimeFormat(safeLocale(ctx.locale), {
		timeZone: safeZone(ctx.timeZone),
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		timeZoneName: "short",
	}).format(d);
}

/** "2 Des 2026" in the store's time zone. */
export function day(iso: string | Date, ctx: FormatContext): string {
	const d = typeof iso === "string" ? new Date(iso) : iso;
	if (Number.isNaN(d.getTime())) return "";
	return new Intl.DateTimeFormat(safeLocale(ctx.locale), { timeZone: safeZone(ctx.timeZone), day: "numeric", month: "short", year: "numeric" }).format(d);
}

/** Integer minor units to a localised amount: { 148500, IDR } -> "Rp 148.500" in id-ID. */
export function money(m: Money, ctx: Pick<FormatContext, "locale">): string {
	const exp = CURRENCY_EXPONENT[m.currency] ?? 2;
	const value = m.amount / 10 ** exp;
	try {
		return new Intl.NumberFormat(safeLocale(ctx.locale), { style: "currency", currency: m.currency, minimumFractionDigits: exp, maximumFractionDigits: exp }).format(value);
	} catch {
		return `${m.currency} ${value.toFixed(exp)}`;
	}
}

/** 1250 -> "1,25 kg" (id) or "1.25 kg" (en); weights are stored in grams. */
export function weight(grams: number, ctx: Pick<FormatContext, "locale">, unit: "kg" | "g" | "lb" | "oz" = "kg"): string {
	const g = Math.max(Number(grams) || 0, 0);
	const fmt = (n: number, digits: number) => n.toLocaleString(safeLocale(ctx.locale), { maximumFractionDigits: digits });
	if (unit === "g") return `${fmt(g, 0)} g`;
	if (unit === "lb") return `${fmt(g / 453.59237, 2)} lb`;
	if (unit === "oz") return `${fmt(g / 28.349523125, 1)} oz`;
	return `${fmt(g / 1000, 2)} kg`;
}

/**
 * A phone for print. Indonesian numbers read the local way (0812-3456-7890), which couriers and buyers dial; other
 * countries keep E.164 with a space after the country code, which works from anywhere.
 */
export function phone(raw: string | undefined | null): string {
	if (!raw) return "";
	const digits = raw.replace(/\D/g, "");
	if (raw.trim().startsWith("+62") || digits.startsWith("62") || digits.startsWith("08")) {
		const local = digits.startsWith("62") ? `0${digits.slice(2)}` : digits;
		return local.replace(/^(\d{4})(\d{4})(\d+)$/, "$1-$2-$3");
	}
	return raw.trim();
}

/** The area line of an address: subdistrict, district, locality, region, without a postal code repeated at the end. */
export function areaLine(a: Address): string {
	const parts = [a.subdistrict, a.district, a.locality, a.region].map((p) => (p ?? "").trim()).filter(Boolean);
	const unique = parts.filter((p, i) => parts.indexOf(p) === i).join(", ");
	return a.postalCode ? unique.replace(new RegExp(`[.,]?\\s*${a.postalCode}\\s*$`), "") : unique;
}

/** Street lines of an address, one string. */
export const streetLines = (a: Address) => [a.line1, a.line2].map((p) => (p ?? "").trim()).filter(Boolean).join(", ");

/** HTML text escape for template output. Every value from an order goes through it. */
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
