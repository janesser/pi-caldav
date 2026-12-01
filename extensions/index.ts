/**
 * Entry point of the extension.
 *
 * This is the one module pi loads — `extensions/index.ts` (or `.js`) tells the
 * loader that this directory is one multi-file extension, instead of a bunch of
 * unrelated files to be loaded individually. Everything else below it is a module
 * imported by this entry point only.
 *
 * The public API surface is re-exported at the bottom so callers and tests keep
 * importing `{ formatCaldavState, formatStartupNotice, probeCaldav }`.
 */
// TypeScript types are provided by pi at runtime via jiti.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { setExtensionApi } from "./webdav.ts";
import { registerTools } from "./tools/registry.ts";
import { installStatusWidget } from "./status.ts";

export default function (pi: ExtensionAPI): void {
	// The transport needs `pi.exec` to run curl — wire it once, at load.
	setExtensionApi(pi);

	// Every tool is registered from the table in `extensions/tools/registry.ts`.
	registerTools(pi);

	// The connection widget reports in the chat window (status bar + startup notice).
	const teardown = installStatusWidget(pi);

	pi.on("session_shutdown", async () => {
		teardown();
	});
}

// The public API surface: pure functions, plus a re-export of the entry point.
export { formatCaldavState, formatStartupNotice, probeCaldav } from "./status.ts";
