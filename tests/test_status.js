/**
 * Test `formatCaldavState` — the formatter behind the connection indicator that the
 * extension reports in the chat window's status bar (see `extensions/index.ts`).
 *
 * It is a pure function: no pi runtime needed, only that the extension loads.
 * Colors are verified against a stub theme; plain output holds for environments
 * without a TUI theme.
 *
 * Usage:
 *   node --experimental-strip-types tests/test_status.js
 */

import { formatCaldavState, formatStartupNotice } from "../extensions/index.ts";

const theme = { fg: (color, text) => `[${color}]${text}` };
const plainTheme = { fg: (_color, text) => text };

// The shapes the extension's `CalDavState` can take, plus what is expected out.
const cases = [
	[
		{ kind: "unconfigured" },
		"",  // nothing reported when no credentials are configured
	],
	[
		{ kind: "auth-failed", url: "https://nextcloud.example.com/" },
		"",  // only the positive case is shown
	],
	[
		{
			kind: "unreachable",
			url: "https://nextcloud.example.com/",
			error: "WebDAV PROPFIND failed (curl exit code 7)",
		},
		"",  // nothing shown when the server is not reachable
	],
	[
		{
			kind: "connected",
			url: "https://nextcloud.example.com/",
			collections: [
				{ displayname: "JanEsser", href: "/remote.php/caldav/calendars/jan/", resourcetype: "collection" },
				{ displayname: "Family", href: "/remote.php/caldav/calendars/jan/family/", resourcetype: "collection" },
			],
		},
		"[accent]\u25cf [success]nextcloud.example.com \u00b7 2 resources registered (JanEsser, Family)",
	],
	[
		{
			kind: "connected",
			url: "https://nextcloud.example.com/",
			collections: [{ displayname: "JanEsser", href: "/remote.php/caldav/calendars/jan/", resourcetype: "collection" }],
		},
		"[accent]\u25cf [success]nextcloud.example.com \u00b7 1 resource registered (JanEsser)",
	],
];

let failed = 0;
for (const [state, expected] of cases) {
	const withTheme = formatCaldavState(state, theme);
	const plain = formatCaldavState(state, plainTheme);
	if (withTheme !== expected) {
		console.log(`FAIL ${JSON.stringify(state)}\n  expected: ${expected}\n  actual:   ${withTheme}`);
		failed++;
	}
	console.log(`${withTheme === expected ? "ok" : "!!"} color | plain: ${plain}`);
}

// ── formatStartupNotice — the notice shown where the prompt goes at session start
// Only the connected state reports; everything else is silent.
const noticeCases = [
	[{ kind: "unconfigured" }, undefined],  // no credentials configured — nothing shown
	[
		{ kind: "auth-failed", url: "https://nextcloud.example.com/" },
		undefined,  // only the positive case is shown
	],
	[
		{ kind: "unreachable", url: "https://nextcloud.example.com/", error: "WebDAV PROPFIND failed (curl exit code 7)" },
		undefined,  // nothing shown when the server is not reachable
	],
	[
		{ kind: "connected", url: "https://nextcloud.example.com/", collections: [{ displayname: "JanEsser", href: "/a/", resourcetype: "collection" }] },
		{ level: "info", textContains: "connected" },
	],
	[
		{ kind: "connected", url: "https://nextcloud.example.com/", collections: [{ displayname: "JanEsser", href: "/a/", resourcetype: "collection" }] },
		{ level: "info", textContains: "https://nextcloud.example.com" },
	],
];

for (const [state, expectation] of noticeCases) {
	const notice = formatStartupNotice(state);
	if (expectation === undefined) {
		if (notice !== undefined) {
			console.log(`FAIL ${JSON.stringify(state)}\n  expected: no notice\n  actual:   ${notice.level} ${notice.text}`);
			failed++;
		} else {
			console.log("ok notice | silent");
		}
		continue;
	}
	if (notice?.level !== expectation.level || !notice?.text.includes(expectation.textContains)) {
		console.log(`FAIL ${JSON.stringify(state)}\n  expected level=${expectation.level} text containing ${expectation.textContains}\n  actual:   ${notice?.level} ${notice?.text}`);
		failed++;
	} else {
		console.log(`ok notice | level=${notice?.level} | ${notice?.text}`);
	}
}

process.exit(failed ? 1 : 0);
