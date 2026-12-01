import { resolveCredentials } from "./credentials.ts";
import { toUrl, webdav } from "./webdav.ts";
import type { WebDavResult } from "./webdav.ts";
import { parseICalBlocks } from "./ical.ts";
import type { ICalRecord } from "./ical.ts";
import { parseXml, findAll, findText, localName } from "./xml.ts";

/** A collection discovered by a PROPFIND: href (slash-stripped), display name, resource type. */
export interface CalCollection {
	href: string;
	displayname: string;
	resourcetype: string;
}

/** List the collections a PROPFIND response enumerates. */
function parsePropfind(res: WebDavResult): CalCollection[] {
	const root = parseXml(res.body);
	const collections: CalCollection[] = [];
	for (const response of findAll(root, "response")) {
		const href = findText(response, "href").replace(/\/$/, "");
		if (!href) continue;
		const resourcetypeNode = findAll(response, "resourcetype")[0];
		collections.push({
			href,
			displayname: findText(response, "displayname"),
			resourcetype: resourcetypeNode
				? resourcetypeNode.children.map((c) => localName(c.tag)).join(" ")
				: "",
		});
	}
	return collections;
}

/** Collections that are never user-facing calendars or task lists (Nextcloud bookkeeping). */
export const SYSTEM_COLLECTIONS = ["inbox", "outbox", "trashbin"];

/** Discovery roots exposed by Nextcloud; the first that responds wins. */
export const CALENDAR_ROOTS = ["/remote.php/caldav/calendars/", "/remote.php/dav/calendars/"];

/** Keep only real calendar/task collections — drop the discovery root and bookkeeping ones. */
export function isUserCollection(c: CalCollection): boolean {
	const last = c.href.split("/").pop() || "";
	// `parsePropfind` strips the trailing slash of every href, so the user root (`<base>/calendars/<user>`) has
	// the username as its last segment — it is the discovery root, not a calendar to address.
	if (last.toLowerCase() === resolveCredential("PI_CALENDAR_USER").toLowerCase()) return false;
	// The WebDAV parser swallows namespace-prefixed children (`<cal:calendar/>` in the `resourcetype`),
	// so detection of bookkeeping collections happens on the href, not on parsed resourcetype.
	if (SYSTEM_COLLECTIONS.includes(last.toLowerCase())) return false;
	return true;
}

/** Whether a discovered collection matches one calendar name or href segment. */
function matchesCollection(c: CalCollection, href: string): boolean {
	return (
		c.displayname === href ||
		c.href.endsWith(`/${href}`) ||
		localName(c.href).replace(/\//g, "") === href.replace(/\//g, "")
	);
}

/** Read one credential at request time (env var or config file, never at load). */
function resolveCredential(key: "PI_CALENDAR_URL" | "PI_CALENDAR_USER" | "PI_CALENDAR_PASSWORD"): string {
	const creds = resolveCredentials();
	return creds ? (creds as Record<string, string>)[key.replace("PI_CALENDAR_", "").toLowerCase()] : "";
}

/**
 * Resolve `calendar` to a full calendar href. A bare name is resolved by
 * enumerating all collections at request time (fresh, never cached).
 */
export async function resolveCalendar(href: string): Promise<string> {
	if (/^https?:\/\//.test(href) || href.startsWith("/remote.php")) return href;
	const base = normalizeBase();
	// 401/404 from the first discovery root is surfaced (it points at the real server);
	// only unreachable roots are retried against the other one.
	let lastError: Error | undefined;
	for (const root of CALENDAR_ROOTS) {
		let collections: CalCollection[] = [];
		try {
			collections = await propfind(`${root}${resolveCredential("PI_CALENDAR_USER")}/`);
		} catch (err) {
			lastError ??= err instanceof Error ? err : new Error(String(err));
			continue;
		}
		if (!collections.length) continue;
		const match = collections.find((c) => matchesCollection(c, href));
		if (match) return `${base}${match.href}/`;
	}
	if (lastError) throw lastError;
	if (!href.trim()) throw new Error("calendar is required");
	throw new Error(
		`Calendar "${href}" not found on the server (no matching collection in the discovered list)`,
	);
}

/** Strip a trailing slash so URLs can be concatenated safely. */
function normalizeBase(): string {
	return resolveCredential("PI_CALENDAR_URL").replace(/\/$/, "");
}

/** PROPFIND a path and list its children. */
export async function propfind(path: string): Promise<CalCollection[]> {
	const res = await webdav(
		"PROPFIND",
		path,
		`<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:displayname/><d:resourcetype/></d:prop></d:propfind>`,
	);
	return parsePropfind(res);
}

/** Build a CalDAV REPORT query XML for one component type.

 * SabreDAV (Nextcloud's CalDAV backend) requires a `<c:filter>` element with a
 * direct `<c:comp-filter name="..."/>` child, and the time-range must live inside
 * that comp-filter — a time-range on the VCALENDAR level is rejected. An empty
 * comp-filter returns all objects of that component type. */
export function reportQueryXml(component: string, from?: string, to?: string): string {
	const attrs = [from && `from="${from}"`, to && `to="${to}"`]
		.filter(Boolean)
		.join(" ");
	return `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:d="DAV:">
  <d:prop>
    <c:calendar-data>
      <d:prop>
        <d:summary/><d:dtstart/><d:dtend/><d:uid/>
        <d:description/><d:location/>
      </d:prop>
    </c:calendar-data>
  </d:prop>
  <c:filter>
    <c:comp-filter name="${component}">${attrs ? `<c:time-range ${attrs}/>` : ""}</c:comp-filter>
  </c:filter>
</c:calendar-query>`;
}

/** Run a CalDAV calendar-query REPORT and return the raw iCal responses. */
export async function reportEvents(
	calendar: string,
	from?: string,
	to?: string,
	component = "VEVENT",
): Promise<WebDavResult> {
	return webdav("REPORT", toUrl(calendar), reportQueryXml(component, from, to), ["Depth: 1"]);
}

/** Parse a REPORT/PROPFIND response into events/tasks, carrying each resource href. */
export function parseReport(res: WebDavResult): ICalRecord[] {
	const root = parseXml(res.body);
	const records: ICalRecord[] = [];
	for (const response of findAll(root, "response")) {
		const data = findText(response, "calendar-data");
		if (!data) continue;
		// The resource href is reported alongside its iCal so writes can target it.
		const href = findText(response, "href").replace(/\/$/, "");
		for (const record of parseICalBlocks(data)) {
			records.push({ ...record, href });
		}
	}
	return records;
}


