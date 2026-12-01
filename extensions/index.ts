/**
 * Entry point of the extension.
 *
 * This is the one module pi loads — `extensions/index.ts` (or `.js`) tells the
 * loader that this directory is one multi-file extension, instead of a bunch of
 * unrelated files to be loaded individually. Everything else below it is a module
 * imported by this entry point only.
 *
 * The public API surface is re-exported at the bottom so callers and tests keep
 * importing `{ formatStartupNotice, probeCaldav }`.
 */
// TypeScript types are provided by pi at runtime via jiti.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { setExtensionApi } from "./webdav.ts";
import { registerTools } from "./tools/registry.ts";
import { installConnectionNotice } from "./status.ts";

export default function (pi: ExtensionAPI): void {
	// The transport needs `pi.exec` to run curl — wire it once, at load.
	setExtensionApi(pi);

	// Every tool is registered from the table in `extensions/tools/registry.ts`.
	registerTools(pi);

	// Reports which CalDAV server is configured, at session start and reload.
	installConnectionNotice(pi);
}

// The public API surface: pure functions, plus a re-export of the entry point.
// The connection notice only — everything else is no longer wired.
export { formatStartupNotice, probeCaldav } from "./status.ts";
