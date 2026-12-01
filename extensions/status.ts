import { CALENDAR_ROOTS, isUserCollection, propfind } from "./discovery.ts";
import { resolveCredentials } from "./credentials.ts";
import type { CalCollection } from "./discovery.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/**
 * The extension reports which CalDAV server is configured in the chat window, modelled on Crossbar.
 * No status-bar line — just an info notice where the prompt goes at session start and reload:
 * whether CalDAV is loaded, and which server. Only `connected` reports; every other state stays silent.
 *
 * Pure functions:
 *  - `formatStartupNotice` (the connection notice)
 *  - `probeCaldav`
 *
 * Installation (in the lifecycle block): wires `ctx.ui.notify` on `session_start`.
 * `session_start` fires for startup and reload (`reason: "startup" | "reload"`), so the notice
 * appears in both cases.
 */

/** How the extension reports its connection to the chat window, only `connected` is reported. */
type CalDavState =
	| { kind: "unconfigured" }                 // no credentials found anywhere
	| { kind: "auth-failed"; url: string }     // 401 from the server
	| { kind: "unreachable"; url: string; error: string }  // no response at all
	| { kind: "probe-failed"; url: string; error: string }  // the probe itself threw (no output at all)
	| { kind: "connected"; url: string; collections: CalCollection[] };  // connected + discovered

/**
 * Probe the configured CalDAV root and report its connection state.
 *
 * Never throws: credentials missing → `unconfigured`, 401 → `auth-failed`, anything
 * else → `unreachable`. Discovery happens at request time, so the reported
 * collections are always fresh. Only `connected` reports in the notice.
 */
export async function probeCaldav(): Promise<CalDavState> {
	const creds = resolveCredentials();
	if (!creds?.url || !creds?.user || !creds?.password) {
		return { kind: "unconfigured" };
	}

	const url = resolveCredentials()?.url.replace(/\/$/, "") ?? "";
	for (const root of CALENDAR_ROOTS) {
		try {
			const raw = await propfind(`${root}${creds.user}/`);
			// Keep the user's calendars and task lists, drop the user root and bookkeeping.
			const collections = raw.filter(isUserCollection);
			return { kind: "connected", url, collections };
		} catch (err) {
			const error = err instanceof Error ? err.message : String(err);
			// The first discovery root that fails surfaces its error (it points at the real server).
			if (/401/.test(error)) return { kind: "auth-failed", url };
			return { kind: "unreachable", url, error };
		}
	}
	return { kind: "unconfigured" };
}

/**
 * Render the connection notice that appears where the prompt goes at session start (chat
 * window, like Crossbar's notify lines): which server is configured and whether it is loaded.
 * Plain text — crossbar passes plain strings to `ctx.ui.notify` too.
 */
export function formatStartupNotice(state: CalDavState): { text: string; level: "info" | "warning" } | undefined {
	// Only the positive case — whether CalDAV is loaded and which server. Nothing
	// else is shown so a broken config stays silent.
	if (state.kind !== "connected") {
		return undefined;
	}
	const url = state.url.replace(/\/$/, "");
	return {
		text: `CalDAV: ${url} · connected`,
		level: "info",
	};
}

/**
 * Exported for the extension entry point.
 *
 * Report which CalDAV server is configured in the chat window.
 *
 * - One notice at session start and reload (`session_start` fires for both,
 *   `reason: "startup" | "reload"`), never on every tool call.
 * - Only `connected` reports; everything else stays silent.
 */
export function installConnectionNotice(pi: ExtensionAPI): () => void {
	let ctx: ExtensionContext | undefined;

	async function report(): Promise<void> {
		if (!ctx || !hasUI(ctx)) return;
		try {
			const notice = formatStartupNotice(await probeCaldav());
			if (notice) ctx.ui.notify(notice.text, notice.level);
		} catch {
			// Stale ctx or unavailable UI — silently skip. Best-effort never breaks startup.
		}
	}

	/**
	 * `ctx.hasUI` throws on a stale captured ctx (Pi's assertActive), so check it defensively
	 * instead of relying on the getter to be honest about an old session.
	 */
	function hasUI(ctx: ExtensionContext | undefined): boolean {
		if (!ctx) return false;
		try {
			return !!ctx.hasUI;
		} catch {
			// Stale captured ctx — this display is best-effort.
			return false;
		}
	}

	pi.on("session_start", async (_event: unknown, eventCtx: ExtensionContext) => {
		ctx = eventCtx;
		void report();
	});

	return () => {};
}