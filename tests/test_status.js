/**
 * Test `formatStartupNotice` — the connection notice that the extension reports in the
 * chat window at session start and reload (see `extensions/index.ts`).
 *
 * Only the positive case is reported: whether CalDAV is loaded, and which server.
 * It is a pure function: no pi runtime needed, only that the extension loads.
 *
 * Usage:
 *   node --experimental-strip-types tests/test_status.js
 */

import { formatStartupNotice } from "../extensions/index.ts";

// Only the connected state reports — everything else stays silent.
const noticeCases = [
	[{ kind: "unconfigured" }, undefined],  // no credentials configured, nothing shown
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
		{ level: "info", textContains: "configured" },
	],
	[
		{ kind: "connected", url: "https://nextcloud.example.com/", collections: [{ displayname: "JanEsser", href: "/a/", resourcetype: "collection" }] },
		{ level: "info", textContains: "https://nextcloud.example.com" },
	],
];

let failed = 0;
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
