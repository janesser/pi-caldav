import { readFileSync } from "node:fs";

/** Well-known locations of a KEY=VALUE config file, checked in order. */
export const CONFIG_FILES = [
	"$PI_CODING_AGENT_DIR/.env-caldav",
	"$HOME/.pi/agent/.env-caldav",
	"~/.pi/agent/.env-caldav",
];

/** Read a KEY=VALUE file, ignoring blank lines and comments. Null when unreadable. */
function readEnvFile(path: string): Record<string, string> | null {
	try {
		const content = readFileSync(path, "utf8");
		const config: Record<string, string> = {};
		for (const line of content.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#")) continue;
			const idx = trimmed.indexOf("=");
			if (idx === -1) continue;
			config[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
		}
		return config;
	} catch (_err) {
		return null;
	}
}

/** Expand $VARS and ~ in a path spec. */
function resolvePathSpec(spec: string): string {
	const expanded = spec.replace(/\$([A-Z_0-9]+)\b/g, (_, name) => process.env[name] || "");
	if (!expanded.startsWith("~")) return expanded;
	return `${process.env.HOME}/${expanded.slice(2)}`;
}

/** Read one credential from the config file, if present. */
function readCredentialFromFile(key: string): string {
	for (const spec of CONFIG_FILES) {
		const config = readEnvFile(resolvePathSpec(spec));
		if (!config || !config[key]) continue;
		return config[key];
	}
	return "";
}

/** Resolve one credential key from an env var, falling back to a config file. */
function resolveConfigValue(key: string): string {
	return process.env[key] || readCredentialFromFile(key);
}

export interface Credentials { url: string; user: string; password: string }

/**
 * Resolve the credentials used by the extension (env vars win over the config file).
 * Null when any credential is missing.
 */
export function resolveCredentials(): Credentials | null {
	const url = resolveConfigValue("PI_CALENDAR_URL");
	const user = resolveConfigValue("PI_CALENDAR_USER");
	const password = resolveConfigValue("PI_CALENDAR_PASSWORD");
	if (!url || !user || !password) return null;
	return { url, user, password };
}
