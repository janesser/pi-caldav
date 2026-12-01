// TypeScript types are provided by pi at runtime via jiti.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// The pure functions live in `extensions/status.ts`; re-export them so the extension's
// public surface (tested by `test_probe.js` / `test_status.js`) stays stable.
export { formatCaldavState, formatStartupNotice, probeCaldav } from "./status.ts";
import { installStatusWidget } from "./status.ts";

// The tools are registered from a data table in `extensions/tools/registry.ts`.
import { registerTools } from "./tools/registry.ts";
import { setExtensionApi } from "./webdav.ts";

export default function (pi: ExtensionAPI) {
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
