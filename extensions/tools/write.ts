/** The write domain: one shared read-patch-PUT service plus thin tool handlers. */
import { parseReport, resolveCalendar } from "../discovery.ts";
import { resolveCredentials } from "../credentials.ts";
import { toUrl, webdav } from "../webdav.ts";
import type { WebDavResult } from "../webdav.ts";
import { formatIsoDate, parseICalBlocks } from "../ical.ts";
import type { FieldValues, ICalPatchTemplate, ToolResult } from "./types.ts";

/** A message builder over the write tool's `updateResource` result. */
type MessageFn = (res: WebDavResult & { uid: string }) => string;

/** iCal property names the templates use, mapped to the parsed record's field name. */
const RECORD_FIELD: Record<string, string> = {
	UID: "uid", SUMMARY: "summary", DTSTART: "start", DTEND: "end",
	DESCRIPTION: "description", LOCATION: "location", STATUS: "status", DUE: "due",
};

/** The one read-patch-PUT service — every write tool routes through here. */
export async function updateResource(req: {
	/** Resource URL to PUT (a `href`, or resolved from `calendar`+`uid` by the caller). */
	href: string;
	/** Per-component rebuild template for the resource. */
	template: ICalPatchTemplate;
	/** Values to apply on top of the parsed iCal record. */
	values: FieldValues;
	/** Pre-built body — skips the read. `""` means a brand-new resource (no record to patch). */
	ical?: string;
}): Promise<WebDavResult & { uid: string }> {
	// The resource is replaced on PUT, so patch its current body instead of clobbering it.
	const existing = req.ical === undefined ? await readResource(req.href) : req.ical;
	if (req.ical === undefined && !existing) throw new Error(`not found: ${req.href}`);
	const record = parseICalBlocks(existing)[0];
	return {
		...await webdav("PUT", req.href, rebuildBlock(existing, req.template, req.values)),
		uid: record?.uid ?? req.values.UID ?? "",
	};
}

/** Rebuild a VEVENT/VTODO block from an existing body + a template + values. */
function rebuildBlock(ical: string, template: ICalPatchTemplate, values: FieldValues): string {
	const record = parseICalBlocks(ical)[0];
	const lines: string[] = [];
	for (const [field, rule] of Object.entries(template.fields)) {
		let value: string | undefined;
		if (rule.kind === "from-record") {
			// The parsed iCal value wins; the caller supplies values for new resources.
			value = record ? (record as Record<string, string>)[RECORD_FIELD[field]] : values[field];
		} else {
			// Tool param wins, then a static default, then the parsed iCal value:
			// `fallback: "record"` means the parsed iCal value of this field.
			const fallback = rule.fallback === "record" ? undefined : rule.fallback;
			value = values[rule.param] ?? fallback ?? (record ? (record as Record<string, string>)[RECORD_FIELD[field]] : undefined);
		}
		if (!value) continue;
		const emitted = rule.format === "iso" ? formatIsoDate(value) : value;
		if (!emitted) continue;
		lines.push(`${field}:${emitted}`);
	}
	return [
		"BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//pi-caldav//EN\n",
		`BEGIN:${template.component}\n`,
		lines.join("\n"),
		`\nEND:${template.component}\n`,
		"END:VCALENDAR\n",
	].join("");
}

/** Resolve `href` (as-is), or build it from `calendar` + `uid`, for any write tool. */
export async function resolveResource(params: {
	href?: string;
	uid?: string;
	calendar?: string;
	/** The iCal component the resource holds — picks the collection it lives in. */
	component?: "VEVENT" | "VTODO";
}): Promise<string | undefined> {
	if (params.href) return toUrl(params.href);
	if (!params.uid || !params.calendar) return undefined;
	const collection = await resolveCollection(params);
	return `${collection.replace(/\/$/, "")}/${params.uid}.ics`;
}

/** Resolve the collection a resource lives in — tasks under the user's task list. */
async function resolveCollection(params: { calendar?: string; component?: "VEVENT" | "VTODO" }): Promise<string> {
	// A bare name resolves to the user's task list collection (`<user>/tasks`), events live
	// in the calendar collection that holds them (resolved by discovery).
	if (params.component === "VTODO") return resolveTaskCollection(params.calendar ?? "");
	return resolveCalendar(params.calendar ?? "");
}

/** Build the task list collection URL a task resource lives in. */
async function resolveTaskCollection(calendar: string): Promise<string> {
	// An explicit href is used as-is; discovery is only needed for a bare name.
	if (/^https?:\/\//.test(calendar) || calendar.startsWith("/remote.php")) return toUrl(calendar);
	const creds = resolveCredentials();
	return `${TASK_LIST_ROOT}${creds?.user ?? ""}/tasks`;
}

const TASK_LIST_ROOT = "/remote.php/dav/calendars/";

/** Read one resource's iCal body (PROPFIND with calendar-data). */
async function readResource(resource: string): Promise<string> {
	const res = await webdav(
		"PROPFIND",
		toUrl(resource),
		`<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop></d:propfind>`,
		["Depth: 1"],
	);
	const records = parseReport(res);
	if (!records.length) return "";
	const { component, raw } = records[0];
	return `BEGIN:${component}\n${raw}\nEND:${component}\n`;
}

/** Delete one resource. */
export async function deleteResource(href: string): Promise<WebDavResult> {
	return webdav("DELETE", href);
}

/** Fields a `VEVENT` always carries when rebuilt; rules say where each value comes from. */
export const EVENT_PATCH: ICalPatchTemplate = {
	component: "VEVENT",
	fields: {
		UID:         { kind: "from-record" },
		SUMMARY:     { kind: "from-params", param: "summary", fallback: "record" },
		DTSTART:     { kind: "from-params", param: "start", format: "iso", fallback: "record" },
		DTEND:       { kind: "from-params", param: "end", format: "iso", fallback: "record" },
		DESCRIPTION: { kind: "from-params", param: "description", fallback: "record" },
		LOCATION:    { kind: "from-params", param: "location", fallback: "record" },
		STATUS:      { kind: "from-params", param: "status" },
	},
};

/** Fields a `VTODO` always carries when rebuilt; rules say where each value comes from. */
export const TODO_PATCH: ICalPatchTemplate = {
	component: "VTODO",
	fields: {
		UID:         { kind: "from-record" },
		SUMMARY:     { kind: "from-params", param: "summary", fallback: "record" },
		DUE:         { kind: "from-params", param: "due", format: "iso", fallback: "record" },
		DESCRIPTION: { kind: "from-params", param: "description", fallback: "record" },
		STATUS:      { kind: "from-params", param: "status" },
	},
};

/** Tool handlers — each is a thin params→updateResource wrapper. */
export const writeHandlers = {
	calendar_create_event: executeCreateEvent,
	task_create:         executeTaskCreate,
	task_update_status:  executeTaskUpdateStatus,
	task_delete:         executeTaskDelete,
	event_update:        executeEventUpdate,
	event_delete:        executeEventDelete,
};

/** Create an event on a calendar (PUT) — no existing resource to read. */
async function executeCreateEvent(params: {
	calendar: string; summary: string; start: string; end: string; description?: string; location?: string;
}): Promise<ToolResult> {
	if (!params.start || !params.end) throw new Error(`calendar_create_event requires a start and an end date`);
	const collection = await resolveCalendar(params.calendar);
	const uid = `${Math.random().toString(36).slice(2)}-pi-caldav`;
	return finishUpdate({
		href: `${collection.replace(/\/$/, "")}/${uid}.ics`,
		template: EVENT_PATCH,
		values: { ...params, UID: uid },
		fresh: true, // no existing resource to read — build from the template and values
	}, (res) => res.code === 201 || res.code === 204
		? `Event created on ${params.calendar} (HTTP ${res.code})`
		: `Event created on ${params.calendar} (${JSON.stringify(res.headers)})`);
}

/** Create a task in a task list collection (PUT) — no existing resource to read. */
async function executeTaskCreate(params: { calendar: string; summary: string; due?: string; description?: string }): Promise<ToolResult> {
	if (!params.summary) throw new Error(`task_create requires a summary`);
	const collection = await resolveTaskCollection(params.calendar);
	const uid = `${Math.random().toString(36).slice(2)}-pi-caldav`;
	return finishUpdate({
		href: `${collection.replace(/\/$/, "")}/${uid}.ics`,
		template: TODO_PATCH,
		values: { ...params, UID: uid },
		fresh: true, // no existing resource to read — build from the template and values
	}, (res) => res.code === 201 || res.code === 204
		? `Task created on ${params.calendar} (HTTP ${res.code})`
		: `Task created on ${params.calendar} (${JSON.stringify(res.headers)})`);
}

/** Update a VTODO's status (PUT). */
async function executeTaskUpdateStatus(params: { href?: string; uid?: string; calendar?: string; status: string }): Promise<ToolResult> {
	if (!params.status) throw new Error(`task_update_status requires a status`);
	const href = await resolveResource({ ...params, component: "VTODO" });
	if (!href) throw new Error(`task_update_status requires an href, or a calendar and uid`);
	const res = await finishUpdate({ href, template: TODO_PATCH, values: { ...params } },
		(res) => `Task ${res.uid} status updated to ${params.status} (HTTP ${res.code})`);
	return { ...res, details: { href, status: params.status, uid: res.uid, calendar: params.calendar } };
}

/** Delete a task resource (DELETE). */
async function executeTaskDelete(params: { href?: string; uid?: string; calendar?: string }): Promise<ToolResult> {
	const href = await resolveResource(params);
	if (!href) throw new Error(`task_delete requires an href, or a calendar and uid`);
	const res = await deleteResource(href);
	return {
		content: [
			{ type: "text", text: res.code === 204 || res.code === 200
				? `Task ${href} deleted`
				: `Task ${href} deleted (${JSON.stringify(res.headers)})` },
		],
		details: { href, status: res.code },
	};
}

/** Update a VEVENT (PUT). */
async function executeEventUpdate(params: {
	href?: string; uid?: string; calendar?: string; summary?: string; start?: string; end?: string;
	description?: string; location?: string; status?: string;
}): Promise<ToolResult> {
	const href = await resolveResource({ ...params, component: "VEVENT" });
	if (!href) throw new Error(`event_update requires an href, or a calendar and uid`);
	const res = await finishUpdate({ href, template: EVENT_PATCH, values: { ...params } },
		(res) => `Event ${res.uid} updated (HTTP ${res.code})`);
	return { ...res, details: { href, status: res.code } };
}

/** Delete an event resource (DELETE). */
async function executeEventDelete(params: { href?: string; uid?: string; calendar?: string }): Promise<ToolResult> {
	const href = await resolveResource(params);
	if (!href) throw new Error(`event_delete requires an href, or a calendar and uid`);
	const res = await deleteResource(href);
	return {
		content: [
			{ type: "text", text: res.code === 204 || res.code === 200
				? `Event ${href} deleted`
				: `Event ${href} deleted (${JSON.stringify(res.headers)})` },
		],
		details: { href, status: res.code },
	};
}

/** Run the read-patch-PUT and shape the response — shared by the update/create tools. */
async function finishUpdate(
	req: { href: string; template: ICalPatchTemplate; values: FieldValues; fresh?: boolean },
	message: MessageFn,
): Promise<ToolResult & WebDavResult> {
	const res = await updateResource({ ...req, ical: req.fresh ? "" : undefined });
	// `webdav` throws on any non-2xx response, so a successful result is a real PUT.
	return {
		...res, // code, headers, body, uid — needed to shape the message and details
		content: [
			{
				type: "text",
				text: res.code === 201 || res.code === 204 ? message(res) : `${message(res)} (${JSON.stringify(res.headers)})`,
			},
		],
		details: { href: req.href, status: res.code },
	};
}
