/** Return shape of every tool, as the API defines it. */
export interface ToolResult {
	content: Array<{ type: string; text: string }>;
	details: Record<string, unknown>;
}

/** A tool handler: `pi` calls it with the call id, the params and an optional abort signal. */
export type ToolHandler = (toolCallId: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<ToolResult>;

/** Fields a write tool may carry, keyed by iCal property name. */
export interface FieldValues { [field: string]: string | undefined; }

/** Fixed per-component rebuild template. The request only supplies values, never the template. */
export interface ICalPatchTemplate {
	/** VEVENT / VTODO — determines which iCal properties are rebuilt. */
	component: "VEVENT" | "VTODO";
	/** Fields emitted for this component; each rule says where its value comes from. */
	fields: Record<string, FieldRule>;
}

export type FieldRule =
	| { kind: "from-record"; format?: "iso" }                                    // keep the parsed iCal value
	| { kind: "from-params"; param: string; fallback?: FieldFallback; format?: "iso" }; // tool param, else drop

/** A static default (`"record"` means the parsed iCal value of this field). */
export type FieldFallback = string | "record";

/** The one thing every write tool needs to build on: a resource URL and what to PUT. */
export interface WriteRequest {
	/** Resource URL to PUT (a `href`, or resolved from `calendar`+`uid` by the caller). */
	href: string;
	/** Per-component rebuild template for the resource. */
	template: ICalPatchTemplate;
	/** Values to apply on top of the parsed iCal record. */
	values: FieldValues;
}
