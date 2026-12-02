/** en and id strings: same keys, same placeholders, no em dash, and the locale picks the language. */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "../src/i18n/en.js";
import { id } from "../src/i18n/id.js";
import { addLanguage, langOf, MESSAGE_KEYS, t } from "../src/i18n/index.js";

// Built from code points so this file does not contain the characters it looks for.
const EM_DASH = String.fromCharCode(0x2014);
const SECTION = String.fromCharCode(0xa7);

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("message catalogue", () => {
	it("Indonesian has every English key with the same placeholders", () => {
		expect(Object.keys(id).sort()).toEqual(Object.keys(en).sort());
		for (const k of MESSAGE_KEYS) expect(placeholders(id[k]), k).toEqual(placeholders(en[k]));
	});

	it("picks the language from the locale and fills placeholders", () => {
		expect([langOf("id-ID"), langOf("id"), langOf("en-US"), langOf("fr-FR"), langOf(null)]).toEqual(["id", "id", "en", "en", "en"]);
		expect(t("id-ID", "doc.label.reprint", { n: 2 })).toBe("CETAK ULANG ke-2");
		expect(t("en-GB", "doc.label.reprint", { n: 2 })).toBe("REPRINT #2");
		expect(t("en", "doc.label.lines", { products: 2 })).toBe("2 products, {pcs} pcs");
	});

	it("another language plugs in and falls back to English for what it lacks", () => {
		addLanguage("ms", { "doc.label.recipient": "PENERIMA (MS)" });
		expect(t("ms-MY", "doc.label.recipient")).toBe("PENERIMA (MS)");
		expect(t("ms-MY", "doc.label.sender")).toBe("Sender");
	});

	it("no em dash or section sign anywhere in the source, strings or docs", () => {
		const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
		const files = [...walk("src"), ...walk("test"), ...walk("docs"), ...walk("migrations"), "README.md", "README.id.md"].filter((f) => /\.(ts|tsx|mjs|md|sql)$/.test(f));
		for (const f of files) {
			const text = readFileSync(f, "utf8");
			expect(text.includes(EM_DASH), f).toBe(false);
			expect(text.includes(SECTION), f).toBe(false);
		}
	});
});
