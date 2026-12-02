/**
 * Message catalogue. Documents and the admin pages ask for a key and parameters; the language comes from a BCP 47
 * locale ("id-ID" and "id" read Indonesian, everything else English). Other languages plug in with `addLanguage`.
 */
import { en, type MessageKey } from "./en.js";
import { id } from "./id.js";

export type { MessageKey };
export type Params = Record<string, string | number>;

const catalogues: Record<string, Partial<Record<MessageKey, string>>> = { en, id };

/** Adds or extends a language ("ms", "th"...). Missing keys fall back to English. */
export function addLanguage(lang: string, strings: Partial<Record<MessageKey, string>>) {
	catalogues[lang] = { ...(catalogues[lang] ?? {}), ...strings };
}

/** The catalogue language for a locale: "id-ID" -> "id", "en-US" -> "en", unknown -> "en". */
export function langOf(locale: string | null | undefined): string {
	const base = String(locale ?? "").toLowerCase().split(/[-_]/)[0] ?? "";
	return base && catalogues[base] ? base : "en";
}

export function t(locale: string | null | undefined, key: MessageKey, params: Params = {}): string {
	const text = catalogues[langOf(locale)]?.[key] ?? en[key] ?? key;
	return text.replace(/\{(\w+)\}/g, (_, k: string) => (k in params ? String(params[k]) : `{${k}}`));
}

/** A translator bound to one locale. */
export const translator = (locale: string) => (key: MessageKey, params?: Params) => t(locale, key, params);

export const MESSAGE_KEYS = Object.keys(en) as MessageKey[];
