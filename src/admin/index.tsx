/**
 * Admin entry (`emdash-niaga-autoprint/admin`). EmDash mounts `pages[path]` at /_emdash/admin/plugins/niaga-autoprint<path>.
 * EmDash has already signed the admin in; the routes behind these pages allow Contributor and up (packers print).
 */
import { PrintPage } from "./print.js";
import { StationPage } from "./station.js";
import { Page } from "./ui.js";

export const pages = {
	"/": function NiagaAutoprintStation() {
		return (
			<Page>
				<StationPage />
			</Page>
		);
	},
	"/print": function NiagaAutoprintPrint() {
		return (
			<Page>
				<PrintPage />
			</Page>
		);
	},
};

export default { pages };
