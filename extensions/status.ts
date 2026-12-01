import { CALENDAR_ROOTS, isUserCollection, propfind } from "./discovery.ts";
import { resolveCredentials } from "./credentials.ts";
import type { CalCollection } from "./discovery.ts";
import type { ExtensionAPI, ExtensionContext, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";

/**
 * The extension reports its connection in the chat window, modelled on Crossbar:
 * a status-bar line plus an info/warning notice where the prompt goes. Both are
 * driven by one probe per session start; both are best-effort — never throws,
 * never blocks startup.
 *
 * Pure functions:
 *  - `formatCaldavState` (status bar)
 *  - `formatStartupNotice` (startup notice)
 *  - `probeCaldav`
 *
 * Installation (in the lifecycle block): wires to `ctx.ui.setStatus` /
 * `ctx.ui.notify` on `session_start` and clears the status key on `session_shutdown`.
 */

/** Status key used with `ctx.ui.setStatus`, rendered in the chat window. */
const STATUS_KEY = "caldav";

/** How the extension reports its connection to the chat window's status bar. */
type CalDavState =
	| { kind: "unconfigured" }                 // no credentials found anywhere
	| { kind: "auth-failed"; url: string }     // 401 from the server
	| { kind: "unreachable"; url: string; error: string }  // no response at all
	| { kind: "probe-failed"; url: string; error: string }  // the probe itself threw (no output at all)
	| { kind: "connected"; url: string; collections: CalCollection[] };  // connected + discovered

/** Fallback for environments without a TUI theme (no colors, plain text). */
function defaultTheme(): Pick<Theme, "fg"> {
	return { fg: (_color: ThemeColor, text: string) => text };
}

/** Render one connection state as a status-bar line, or "" to clear it. */
export function formatCaldavState(state: CalDavState, theme?: Pick<Theme, "fg">): string {
	const fg = (color: ThemeColor, text: string) => (theme?.fg ?? defaultTheme().fg)(color, text);

	if (state.kind === "unconfigured") {
		return `${fg("warning", "\u2716")} no credentials`;
	}

	// Only the host matters here — paths are for the tools. `.host` keeps the port
	// when it is not 80/443, so self-hosted servers stay identifiable.
	let host: string;
	try {
		host = new URL(state.url).host.replace(/^www\./, "");
	} catch {
		host = state.url;
	}

	if (state.kind === "auth-failed") {
		return `${fg("warning", "\u2716")} ${fg("dim", `${host}: auth failed`)}`;
	}
	if (state.kind === "unreachable") {
		return `${fg("dim", "\u25cb")} ${fg("dim", `${host}: ${shortError(state.error)}`)}`;
	}
	if (state.kind === "probe-failed") {
		return `${fg("warning", "\u2716")} ${fg("dim", `${host}: probe failed — ${shortError(state.error)}`)}`;
	}

	const names = state.collections
		.map(c => c.displayname || c.href.split("/").pop() || "")
		.filter(Boolean);
	const shown = names.slice(0, 3).join(", ");
	const more = names.length > 3 ? ` +${names.length - 3} more` : "";
	const resourceSummary = names.length
		? `${shown}${more}`
		: "no collections";
	const marker = fg("accent", "\u25cf");
	const text = fg(
		"success",
		`${host} · ${state.collections.length} resource${state.collections.length === 1 ? "" : "s"} registered (${resourceSummary})`,
	);
	return `${marker} ${text}`;
}

/**
 * Probe the configured CalDAV root and report its connection state.
 *
 * Never throws: credentials missing → `unconfigured`, 401 → `auth-failed`, anything
 * else → `unreachable`. Discovery happens at request time, so the reported
 * collections are always fresh.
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

/** Shorten a long error message to its meaningful tail for the startup notice. */
function shortError(error: string): string {
	// The webdav() messages look like `WebDAV PROPFIND failed (url): reason` — keep the reason.
	const m = error.match(/\)\s*:\s*(.+)$/);
	const tail = m ? m[1] : error;
	const oneLine = tail.replace(/\s+/g, " ").trim();
	return oneLine.length > 120 ? `${oneLine.slice(0, 117)}…` : oneLine;
}

/**
 * Render the startup notice that appears where the prompt goes (chat window, like
 * Crossbar's notify lines): which server is configured and how it is connected.
 * Plain text — crossbar passes plain strings to `ctx.ui.notify` too.
 */
export function formatStartupNotice(state: CalDavState): { text: string; level: "info" | "warning" } {
	if (state.kind === "unconfigured") {
		return {
			text: "CalDAV: no credentials configured — write PI_CALENDAR_URL/USER/PASSWORD to ~/.pi/agent/.env-caldav (see the caldav skill)",
			level: "warning",
		};
	}
	if (state.kind === "auth-failed") {
		return {
			text: `CalDAV: ${state.url} · auth failed — check the app password in Nextcloud Settings → Security`,
			level: "warning",
		};
	}
	if (state.kind === "unreachable") {
		return {
			text: `CalDAV: ${state.url} · unreachable — ${shortError(state.error)}`,
			level: "warning",
		};
	}
	if (state.kind === "probe-failed") {
		return {
			text: `CalDAV: ${state.url} · probe failed — ${shortError(state.error)}`,
			level: "warning",
		};
	}
	const names = state.collections
		.map(c => c.displayname || c.href.split("/").pop() || "")
		.filter(Boolean);
	const shown = names.slice(0, 5).join(", ");
	const more = names.length > 5 ? ` +${names.length - 5} more` : "";
	const resourceList = names.length ? `${shown}${more}` : "no resources";
	return {
		text: `CalDAV: ${state.url} · connected · ${state.collections.length} resource${state.collections.length === 1 ? "" : "s"} registered — ${resourceList}`,
		level: "warning",
	};
}

/**
 * Exported for the extension entry point.
 *
 * Wire the CalDAV connection indicator to Pi's chat window.
 *
 * - Discovers the connection at session start (and reports it in the chat window).
 * - Clears the status key when the session ends so it does not linger in the bar.
 */
export function installStatusWidget(pi: ExtensionAPI): () => void {
	let ctx: ExtensionContext | undefined;
	let disposed = false;

	async function refresh(): Promise<void> {
		if (disposed) return;
		let state: CalDavState;
		try {
			state = await probeCaldav();
		} catch (err) {
			const error = err instanceof Error ? err.message : String(err);
			// The probe threw: a dead host, an unreadable config, an exec failure — the user
			// must see something rather than silence (a swallowed error shows nothing).
			state = { kind: "probe-failed", url: creds?.url ?? "", error };
		}
		// Best-effort: never break startup over a status update failure.
		await displayState(state);
	}

	/**
	 * Display the connection state in the chat window (status bar + startup notice).
	 *
	 * `session_start` hands over a session-bound ctx, and Pi throws for a captured old ctx
	 * after session replacement/reload (`hasUI` asserts active), so this is guarded — never
	 * break startup over a status update failure.
	 */
	async function displayState(state: CalDavState): Promise<void> {
		if (!ctx || !hasUI(ctx)) return;
		try {
			const text = formatCaldavState(state, ctx.ui.theme);
			ctx.ui.setStatus(STATUS_KEY, text.length > 0 ? text : undefined);
			const notice = formatStartupNotice(state);
			ctx.ui.notify(notice.text, notice.level);
		} catch {
			// Stale ctx or unavailable UI — silently skip.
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
		void refresh();
	});

	return () => {
		disposed = true;
		if (hasUI(ctx)) ctx.ui.setStatus(STATUS_KEY, undefined);
	};
}