import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveCredentials } from "./credentials.ts";

/** The transport's response to one WebDAV request. */
export interface WebDavResult {
	code: number;
	headers: Record<string, string>;
	body: string;
}

/** Credentials passed explicitly to the transport — they win over env/config file. */
export interface WebDavConfig {
	url?: string;
	user?: string;
	password?: string;
}

/** The pi API object handed to the extension factory — wired once, used by the transport. */
let piApi: ExtensionAPI | undefined;

/** Wire the pi API object (executed tools through `pi.exec`). */
export function setExtensionApi(api: ExtensionAPI): void {
	piApi = api;
}

/** Resolve credentials for one request — explicit config wins over env/config file. */
function getCredentials(config?: WebDavConfig): { url: string; user: string; password: string } {
	const creds = resolveCredentials() || {};
	return { ...creds, ...config };
}

/** Build the curl argument list for one WebDAV round trip. */
function buildCurlArgs(method: string, url: string, body?: string, headers?: string[], config?: WebDavConfig): string[] {
	const { user, password } = getCredentials(config);
	const args = [
		"-s",
		"--basic",
		"-u",
		`${user}:${password}`,
		"-D",
		"-", // dump headers to stdout (before the body)
		"-w",
		"\n%{http_code}", // status code as the last line of stdout
		"-X",
		method,
		"--max-time",
		"30",
		url,
	];
	for (const header of headers ?? []) args.push("-H", header);
	if (body) args.push("--data-raw", body);
	return args;
}

/** Turn a bare path into a full URL using the configured base, leaving URLs intact. */
export function toUrl(path: string, config?: WebDavConfig): string {
	if (/^https?:\/\//.test(path)) return path;
	const { url } = getCredentials(config);
	const base = normalizeBase(url);
	return base ? `${base}/${path.replace(/^\//, "")}` : path;
}

/** Strip a trailing slash so URLs can be concatenated safely. */
function normalizeBase(base: string): string {
	return base.replace(/\/$/, "");
}

/** Parse the header/body/status stream that `webdav` emits on stdout. */
function parseWebDavResponse(stdout: string): WebDavResult {
	// Trailing newlines come from `-s`/header dumps; strip them so the status
	// code written by `%{http_code}` is always the last line.
	const trimmed = stdout.replace(/\s+$/, "");
	const lines = trimmed.split("\n");
	let code = 0;
	// The last line is the status code written by `%{http_code}`.
	const tail = lines[lines.length - 1] || "";
	if (/^\d+$/.test(tail)) {
		code = parseInt(tail, 10);
		lines.pop();
	}
	const headerAndBody = lines.join("\n");
	// Header dump ends with a blank line (`\r\n\r\n`), everything after is the body.
	const sep = headerAndBody.indexOf("\r\n\r\n");
	let headers: Record<string, string> = {};
	let body = headerAndBody;
	if (sep !== -1) {
		body = headerAndBody.slice(sep + 4);
		headers = {};
		for (const line of headerAndBody.slice(0, sep + 2).split("\n")) {
			const trimmed = line.replace(/\r$/, "");
			if (!trimmed) continue;
			const idx = trimmed.indexOf(":");
			if (idx === -1) continue;
			headers[trimmed.slice(0, idx).trim().toLowerCase()] = trimmed
				.slice(idx + 1)
				.trim();
		}
	}
	return { code, headers, body };
}

async function webdav(
	method: string,
	path: string,
	body?: string,
	headers?: string[],
	config?: WebDavConfig,
): Promise<WebDavResult> {
	const url = toUrl(path, config);
	if (!piApi) {
		throw new Error("webdav called before the extension API was wired");
	}
	const result = await piApi.exec("curl", buildCurlArgs(method, url, body, headers, config), {
		timeout: 40_000,
	});
	// A truncated response (pi's output cap) also sets `killed`, so it has to be reported
	// before the timeout branch -- otherwise it reads like a timeout.
	if (result.truncated) {
		throw new Error(
			`WebDAV ${method} output truncated (${url}): ${result.stderr || "output exceeded the limit"}`,
		);
	}
	if (result.killed) {
		throw new Error(
			`WebDAV ${method} timed out (${url}): ${result.stderr || "request exceeded 30s"}`,
		);
	}
	if (result.code !== 0) {
		throw new Error(
			`WebDAV ${method} failed (${url}): ${result.stderr || result.stdout || "curl exit code " + result.code}`,
		);
	}
	const res = parseWebDavResponse(result.stdout);
	if (res.code === 401) {
		throw new Error(`Calendar collection not accessible: 401 Unauthorized (${url})`);
	}
	if (res.code === 404) {
		throw new Error(`Calendar collection not found: 404 Not Found (${url})`);
	}
	if (res.code < 200 || res.code >= 300) {
		throw new Error(
			`WebDAV ${method} failed: HTTP ${res.code} (${url}): ${JSON.stringify(res.headers)}`,
		);
	}
	return res;
}

export { webdav };
