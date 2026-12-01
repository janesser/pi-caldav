/** The read domain: resolve a collection, run the REPORT, parse the records. */
import { propfind, parseReport, reportEvents, resolveCalendar } from "../discovery.ts";
import { resolveCredentials } from "../credentials.ts";

/** Task list collections live under `/remote.php/dav/calendars/<user>/tasks` (Nextcloud's Tasks app). */
const TASK_LIST_ROOT = "/remote.php/dav/calendars/";

/** `calendar_list_events` — resolve collection → REPORT → parseReport. */
export async function listEvents(params: { calendar: string; from?: string; to?: string }): Promise<ToolResult> {
	const calendar = await resolveCalendar(params.calendar);
	const res = await reportEvents(calendar, params.from, params.to);
	const events = parseReport(res);
	return {
		content: [
			{
				type: "text",
				text: events.length
					? `Events for ${params.calendar} (${events.length} found)\n${events
							.map((e) => `${e.start ? e.start : ""} | ${e.summary || "(no summary)"} | end: ${e.end} | href: ${e.href}`)
							.join("\n")}`
					: `No events found for ${params.calendar}`,
			},
		],
		details: {
			events,
			href: calendar,
			raw_ical: events.map((e) => e.raw).join("\n\n"),
			count: events.length,
		},
	};
}

/** `task_list` — resolve task collection → REPORT (VTODO) → parseReport. */
export async function taskList(params: { calendar: string }): Promise<ToolResult> {
	let path = params.calendar;
	if (!/^https?:\/\//.test(path) && !path.startsWith("/remote.php")) {
		// A bare name resolves to the user's task list collection.
		path = `${TASK_LIST_ROOT}${params.calendar.replace(/\/+$/, "")}/tasks`;
	}

	const collections = await propfind(path);
	let target = "";
	for (const c of collections) {
		if (/tasks/i.test(c.href)) {
			target = `${c.href.replace(/\/+$/, "")}/`;
			break;
		}
	}
	if (!target && collections.length) target = `${collections[0].href.replace(/\/+$/, "")}/`;
	const res = await reportEvents(target, undefined, undefined, "VTODO");
	const tasks = parseReport(res);
	return {
		content: [
			{
				type: "text",
				text: tasks.length
					? `Tasks for ${params.calendar} (${tasks.length} found)\n${tasks.map((t) => `${t.summary || "(no summary)"} | due: ${t.due || "-"} | status: ${t.status || "-"} | href: ${t.href}`).join("\n")}`
					: `No tasks found for ${params.calendar}`,
			},
		],
		details: {
			tasks,
			href: `${resolveCredentials()?.url ?? ""}${target}`,
			raw_ical: tasks.map((t) => t.raw).join("\n\n"),
			count: tasks.length,
		},
	};
}

export const readHandlers = { calendar_list_events: listEvents, task_list: taskList };
