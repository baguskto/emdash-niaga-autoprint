import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import { d1, r2 } from "@emdash-cms/cloudflare";
import { defineConfig } from "astro/config";
import emdash from "emdash/astro";
import { niagaAutoprint } from "emdash-niaga-autoprint";
import { niagaCommerce, niagaMockProviders, niagaStorefront } from "emdash-niaga-commerce";

export default defineConfig({
	output: "server",
	adapter: cloudflare(),
	integrations: [
		react(),
		emdash({
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			plugins: [
				niagaMockProviders({ paymentBaseUrl: "/mock-pay" }),
				// The print station: documents in Indonesian, times in Jakarta time, 100x150 mm labels by default.
				niagaAutoprint({ locale: "id-ID", timeZone: "Asia/Jakarta", defaultPaper: "100x150mm" }),
				niagaCommerce({
					store: {
						name: "Toko Contoh",
						siteUrl: "http://localhost:4420",
						orderPrefix: "TC",
						// The mock carrier knows area MOCK-40132.
						origin: { name: "Gudang Toko Contoh", phone: "+6281200000000", line1: "Jl. Contoh No. 1", areaId: "MOCK-40132", postalCode: "40132", country: "ID" },
						shipping: { provider: null, couriers: ["jne", "sicepat"] },
					},
					superadmins: ["dev@emdash.local"],
				}),
			],
		}),
		niagaStorefront(),
	],
	devToolbar: { enabled: false },
});
