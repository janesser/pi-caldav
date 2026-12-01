/** The one source of truth for every registered tool: definition + handler. */
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readHandlers } from "./read.ts";
import { writeHandlers } from "./write.ts";
import type { ToolHandler, ToolResult } from "./types.ts";

/** A tool handler: pi hands the call id, the params and an optional abort signal. */
export type { ToolHandler };

/** One row per tool: definition + handler — in test-asserted registration order. */
export interface ToolRow {
	name: string; label: string; description: string; parameters: unknown; execute: ToolHandler;
}

/** The read tools: resolve a collection, run the REPORT, parse the records. */
const readTools: ToolRow[] = [
	{
		name: "calendar_list_events",
		label: "Calendar Events",
		description:
			"List events from a CalDAV calendar. Pass `calendar` (name or URL), plus optional `from`/`to` ISO-8601 dates to bound the query. Returns event summary, start and end times.",
		parameters: Type.Object({
			calendar: Type.String({
				description:
					"The calendar name or full href, e.g. JanEsser or /remote.php/caldav/calendars/JanEsser/Familie-Esser/",
			}),
			from: Type.Optional(Type.String({ description: "Start bound (ISO 8601). Defaults to today." })),
			to: Type.Optional(Type.String({ description: "End bound (ISO 8601)." })),
		}),
		execute: (_toolCallId: string, params, _signal?: AbortSignal) => readHandlers.calendar_list_events(params as { calendar: string; from?: string; to?: string }),
	},
	{
		name: "task_list",
		label: "Calendar Tasks",
		description:
			"List VTODO tasks from a CalDAV task list. Pass `calendar` (name or URL) for the calendar that holds the task lists.",
		parameters: Type.Object({ calendar: Type.String({ description: "The calendar name or full href." }) }),
		execute: (_toolCallId: string, params, _signal?: AbortSignal) => readHandlers.task_list(params as { calendar: string }),
	},
];

/** The write tools: create, update and delete VEVENT/VTODO resources. */
const writeTools: ToolRow[] = [
	{
		name: "calendar_create_event",
		label: "Create Calendar Event",
		description:
			"Create an event on a CalDAV calendar. Pass `calendar` (name or URL), plus `summary`, `start` and `end` ISO-8601 dates, and optional `description`/`location`.",
		parameters: Type.Object({
			calendar: Type.String({ description: "The calendar name or full href." }),
			summary: Type.String({ description: "Event title." }),
			start: Type.String({ description: "Start time (ISO 8601)." }),
			end: Type.String({ description: "End time (ISO 8601)." }),
			description: Type.Optional(Type.String({ description: "Event body." })),
			location: Type.Optional(Type.String({ description: "Event location." })),
		}),
		execute: (_toolCallId: string, params, _signal?: AbortSignal) => writeHandlers.calendar_create_event(params as { calendar: string; summary: string; start: string; end: string }),
	},
	{
		name: "task_create",
		label: "Create Calendar Task",
		description:
			"Create a task in a CalDAV task list. Pass `calendar` (name or URL) for the calendar that holds the task lists, plus `summary` and optional `due`/`description`.",
		parameters: Type.Object({
			calendar: Type.String({ description: "The task list name or full href." }),
			summary: Type.String({ description: "Task title." }),
			due: Type.Optional(Type.String({ description: "Due date (ISO-8601)." })),
			description: Type.Optional(Type.String({ description: "Task body." })),
		}),
		execute: (_toolCallId: string, params, _signal?: AbortSignal) => writeHandlers.task_create(params as { calendar: string; summary: string; due?: string; description?: string }),
	},
	{
		name: "task_update_status",
		label: "Update Calendar Task Status",
		description:
			"Mark a CalDAV task done (or change its status). Pass `href` (the task's resource URL) or `calendar` + `uid`, plus the new `status`.",
		parameters: Type.Object({
			href: Type.Optional(Type.String({ description: "The task's resource URL, e.g. from `task_list` details." })),
			uid: Type.Optional(Type.String({ description: "Task UID (used with `calendar`)." })),
			calendar: Type.Optional(Type.String({ description: "The task list name or href (used with `uid`)." })),
			status: Type.String({ description: "New status, e.g. COMPLETED." }),
		}),
		execute: (_toolCallId: string, params, _signal?: AbortSignal) => writeHandlers.task_update_status(params as { href?: string; uid?: string; calendar?: string; status: string }),
	},
	{
		name: "task_delete",
		label: "Delete Calendar Task",
		description:
			"Delete a CalDAV task resource. Pass `href` (the task's resource URL) or `calendar` + `uid`.",
		parameters: Type.Object({
			href: Type.Optional(Type.String({ description: "The task's resource URL, e.g. from `task_list` details." })),
			uid: Type.Optional(Type.String({ description: "Task UID (used with `calendar`)." })),
			calendar: Type.Optional(Type.String({ description: "The task list name or href (used with `uid`)." })),
		}),
		execute: (_toolCallId: string, params, _signal?: AbortSignal) => writeHandlers.task_delete(params as { href?: string; uid?: string; calendar?: string }),
	},
	{
		name: "event_update",
		label: "Update Calendar Event",
		description:
			"Update a CalDAV event (VEVENT). Pass `href` (the event's resource URL, e.g. from `calendar_list_events` details) or `calendar` + `uid`, plus the fields to change.",
		parameters: Type.Object({
			href: Type.Optional(Type.String({ description: "The event's resource URL, e.g. from `calendar_list_events` details." })),
			uid: Type.Optional(Type.String({ description: "Event UID (used with `calendar`)." })),
			calendar: Type.Optional(Type.String({ description: "The calendar name or href (used with `uid`)." })),
			summary: Type.Optional(Type.String({ description: "New event title." })),
			start: Type.Optional(Type.String({ description: "New start time (ISO-8601)." })),
			end: Type.Optional(Type.String({ description: "New end time (ISO-8601)." })),
			description: Type.Optional(Type.String({ description: "New event body." })),
			location: Type.Optional(Type.String({ description: "New event location." })),
			status: Type.Optional(Type.String({ description: "New status, e.g. CONFIRMED." })),
		}),
		execute: (_toolCallId: string, params, _signal?: AbortSignal) => writeHandlers.event_update(params as { href?: string; uid?: string; calendar?: string; summary?: string; start?: string; end?: string; description?: string; location?: string; status?: string }),
	},
	{
		name: "event_delete",
		label: "Delete Calendar Event",
		description:
			"Delete a CalDAV event resource. Pass `href` (the event's resource URL, e.g. from `calendar_list_events` details) or `calendar` + `uid`.",
		parameters: Type.Object({
			href: Type.Optional(Type.String({ description: "The event's resource URL, e.g. from `calendar_list_events` details." })),
			uid: Type.Optional(Type.String({ description: "Event UID (used with `calendar`)." })),
			calendar: Type.Optional(Type.String({ description: "The calendar name or href (used with `uid`)." })),
		}),
		execute: (_toolCallId: string, params, _signal?: AbortSignal) => writeHandlers.event_delete(params as { href?: string; uid?: string; calendar?: string }),
	},
];

/** Every registered tool, in test-asserted registration order. */
export const TOOL_REGISTRY: ToolRow[] = [
	...readTools.slice(0, 1), // calendar_list_events (first read tool)
	...writeTools.slice(0, 1), // the event create tool lands right after it
	...readTools.slice(1), // task_list (the only remaining read tool)
	...writeTools.slice(1), // the task family, then the event write family
];

/** Register the extension's tools — every row is a `registerTool` call, nothing outside this table. */
export function registerTools(pi: ExtensionAPI): void {
	for (const row of TOOL_REGISTRY) {
		pi.registerTool({
			name: row.name,
			label: row.label,
			description: row.description,
			parameters: row.parameters,
			execute: row.execute,
		});
	}
}
