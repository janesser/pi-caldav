/** Shared iCal parsing (used by read, write and status paths). */

/** Normalize an ISO-8601 value the way CalDAV servers emit it. */
export function normalizeIso(raw: string): string {
	return raw ? raw.trim().replace(/Z$/, "") : "";
}

/** Parse one line of a VEVENT/VTODO block into a property. */
function parseICalProperty(line: string): [string, string] | null {
	// The name is everything up to the first `;` (params) or `:` (value). A
	// property always carries its value after the colon, so capture it directly
	// instead of relying on an optional group that greedily swallows it.
	const m = /^([A-Z]+)(?:;[^:]*)?(?::(.+))?/.exec(line);
	if (!m || !m[1]) return null;
	return [m[1], (m[2] || "").trim()];
}

/**
 * Normalize an iCal date the way this extension emits it: UTC datetimes keep their Z,
 * plain dates stay bare (so a VEVENT's DTSTART/DTEND are rebuilt correctly). The value
 * the parser hands back has already lost its Z suffix.
 */
export function formatIsoDate(raw?: string): string {
	return raw ? (/T/.test(raw) ? `${raw.replace(/Z$/, "")}Z` : raw) : "";
}

/**
 * Split iCal content into VEVENT / VTODO blocks and extract the properties of
 * every block. Returns one record per VEVENT/VTODO.
 */
export interface ICalRecord {
	summary: string;
	start: string;
	end: string;
	uid: string;
	description: string;
	location: string;
	due?: string;
	status?: string;
	href?: string;
	component?: string;   // VEVENT / VTODO
	raw: string;
}

export function parseICalBlocks(ical: string): ICalRecord[] {
	const records: ICalRecord[] = [];
	let currentType = "";
	let buffer = "";
	for (const line of ical.split(/\r?\n/)) {
		const upper = line.trim().toUpperCase();
		if (upper.startsWith("BEGIN:") && /VEVENT|VTODO/.test(upper)) {
			currentType = upper.slice(6).replace(/[^A-Z]/g, "");
			buffer = "";
		} else if ((upper === "END:VEVENT" || upper === "END:VTODO") && currentType) {
			const props: Record<string, string> = {};
			for (const l of buffer.split(/\r?\n/)) {
				const p = parseICalProperty(l);
				if (p) props[p[0]] = p[1];
			}
			records.push({
				summary: props["SUMMARY"] || "",
				start: normalizeIso(props["DTSTART"]),
				end: normalizeIso(props["DTEND"]),
				uid: props["UID"] || "",
				description: props["DESCRIPTION"] || "",
				location: props["LOCATION"] || "",
				due: normalizeIso(props["DUE"]),
				status: props["STATUS"],
				// `.raw` is the block's content without its BEGIN:/END: wrapper, so the
				// component name lets callers rebuild a complete record.
				component: currentType,
				raw: buffer.trim(),
			});
			currentType = "";
			buffer = "";
		} else if (currentType) {
			buffer += line + "\n";
		}
	}
	return records;
}
