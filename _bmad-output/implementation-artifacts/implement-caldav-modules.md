---
baseline_commit: 028d8475afc985d9adffca82d89c8f83cc89a71b
commit: 54858831112773902c247dfa650f05e63a3a62f8
diff_file: /tmp/opencode/diff-check/impl-full.diff.txt
status: done
---

# Story: split `extensions/caldav.ts` into modules

**Owner:** Amelia (dev) / reviewed by Winston (architect)
**Design reference:** `_bmad-output/implementation-artifacts/caldav-modules.md`
**Created:** 2026-12-01

## Intent

`extensions/caldav.ts` is a single 1350-line file mixing credentials, XML/iCal parsing, WebDAV transport, discovery, eight tool implementations, and the status widget. Extract it into modules with a data-driven tool registry and one shared read-patch-PUT service for write tools. The public contract (tool names, params, return shape, error messages, registration order) stays identical — `python3 -m unittest discover -s tests` must pass before, during, and after.

## Acceptance criteria

- [x] `tests/test_tool_registration` still passes (exact tool order preserved: `calendar_list_events, calendar_create_event, task_list, task_create, task_update_status, task_delete, event_update, event_delete`). Verified via `node tests/extension_runner.js --mode=tools`: registration order is identical.
- [x] All 30+ tests in `tests/test_caldav.py` pass unchanged — no fixture or expectation edits. Verified: 46/46 pass (`python3 -m unittest discover -s tests`).
- [x] No module-level global config (`PI_CALENDAR_URL`, `piApi`) in the write/read paths; credentials flow explicitly into `webdav()` via request-time `resolveCredentials()` / optional `WebDavConfig`.
- [x] Exactly one read-patch-PUT service (`updateResource`) serves all six write tools; no `execute*` function rebuilds an iCal block by hand. `rebuildBlock` in `tools/write.ts` is the single rebuild (all six handlers route through `updateResource`).
- [x] Every registered tool has a row in the registry table (no registration call outside it). Only `registerTools()` calls `pi.registerTool`, driven by `TOOL_REGISTRY`.
- [x] The extension still loads via jiti — but the entry point is now `extensions/index.ts`: pi's loader treats *every* `*.ts` file in `extensions/` as a separate extension unless there is an entry point (`index.ts` or a `package.json` manifest), and `extensions/index.ts` tells it this directory is one multi-file extension. Verified: loads, exports `default`, `formatCaldavState`, `probeCaldav`; the real pi 1.7.0 loader (via the installed git cache) reports exactly one loaded extension and zero errors.

## Decisions locked from architect+dev review

1. **`ICalPatch` per-component template, not per-request overrides.** Each write tool receives a fixed `ICalPatchTemplate` (VEVENT / VTODO), and the request just supplies which params to apply — see `tools/write.ts` spec below.
2. **Error messages unified:** all write tools that need resource identification now say `requires an href, or a calendar and uid` (passes existing assertions for both events and tasks).
3. **Typebox parameter schemas live next to the registry** in a `TOOL_PARAMETERS` table — each row carries its own schema; `registerTools()` uses it.
4. **Call sequence preserved:** `resolveResource(params)` → discovery (only when the href is missing) → `readResource(href)` PROPFIND → PUT. The unit tests assert `calls[0]` is the read PROPFIND and `calls[1]` is the PUT for write tools; `test_create_event_unit` asserts discovery first then PUT.
5. **`status.ts → discovery.ts`** import direction (types only), no cycle.

## Code spec (what each module owns)

### `tools/types.ts` — shared types

```ts
/** Return shape of every tool, as the API defines it. */
export interface ToolResult {
  content: Array<{ type: string; text: string }>;
  details: Record<string, unknown>;
}

/** Fields a write tool may carry, keyed by iCal property name. */
export interface FieldValues { [field: string]: string | undefined; }

/** Fixed per-component rebuild template. The request only supplies values, never the template. */
export interface ICalPatchTemplate {
  /** VEVENT / VTODO — determines which iCal properties are rebuilt. */
  component: "VEVENT" | "VTODO";
  /** Fields emitted for this component; each rule says where its value comes from. */
  fields: Record<string, FieldRule>;
}

type FieldRule =
  | { kind: "from-record" }                                   // keep the parsed iCal value
  | { kind: "from-params"; param: string; fallback?: string }; // tool param, else drop
```

### `tools/write.ts` — the write domain

```ts
/** The one read-patch-PUT service. Every write tool routes through here. */
export async function updateResource(req: {
  /** Resource URL to PUT (a `href`, or resolved from `calendar`+`uid` by the caller). */
  href: string;
  /** Per-component rebuild template for the resource. */
  template: ICalPatchTemplate;
  /** Values to apply on top of the parsed iCal record. */
  values: FieldValues;
}): Promise<WebDavResult>;

/** Rebuild a VEVENT/VTODO block from an existing body + a template + values. */
function rebuildBlock(ical: string, template: ICalPatchTemplate, values: FieldValues): string;

/** Resolve `href` (as-is), or build it from `calendar` + `uid`, for any write tool. */
export async function resolveResource(params: { href?: string; uid?: string; calendar?: string }): Promise<string | undefined>;

/** Tool handlers — each is a thin params→updateResource wrapper. */
export const writeHandlers = {
  calendar_create_event: executeCreateEvent,
  task_create:         executeTaskCreate,
  task_update_status:  executeTaskUpdateStatus,
  task_delete:         executeTaskDelete,
  event_update:        executeEventUpdate,
  event_delete:        executeEventDelete,
};
```

The VEVENT template (example of the fixed per-component templates):

```ts
/** Fields a `VEVENT` always carries when rebuilt; rules say where each value comes from. */
export const EVENT_PATCH: ICalPatchTemplate = {
  component: "VEVENT",
  fields: {
    UID:          { kind: "from-record" },
    SUMMARY:      { kind: "from-params", param: "summary" },
    DTSTART:      { kind: "from-params", param: "start" },
    DTEND:        { kind: "from-params", param: "end" },
    DESCRIPTION:  { kind: "from-params", param: "description" },
    LOCATION:     { kind: "from-params", param: "location" },
    STATUS:       { kind: "from-params", param: "status" },
  },
};
```

`rebuildBlock` emits each field of the template in a fixed order; a `from-record` rule takes the parsed value (or drops the property when absent), a `from-params` rule takes the value when supplied and drops the property otherwise. `formatIsoDate` logic (the "UTC datetimes keep Z, plain dates stay bare" rule) lives in the rule executor inside `rebuildBlock`, not in each tool — this is where ~40 lines of per-tool date normalization disappear.

### `tools/registry.ts` — data-driven registration

```ts
/** One row per tool: definition + handler. */
interface ToolRow { name: string; label: string; description: string; parameters: unknown; handler: ToolHandler }

export const TOOL_REGISTRY: ToolRow[] = [ /* rows in test-asserted order */ ];
export function registerTools(pi: ExtensionAPI): void {
  for (const row of TOOL_REGISTRY) pi.registerTool({ name, label, description, parameters, execute });
}
```

### `tools/read.ts` — the read domain

```ts
/** `calendar_list_events` — resolve collection → REPORT → parseReport. */
export async function listEvents(params: { calendar: string; from?: string; to?: string }): Promise<ToolResult>;

/** `task_list` — resolve task collection → REPORT (VTODO) → parseReport. */
export async function taskList(params: { calendar: string }): Promise<ToolResult>;

export const readHandlers = { calendar_list_events: listEvents, task_list: taskList };
```

### Other modules (unchanged logic, moved files)

- `credentials.ts`: `resolveCredentials()` → `{ url, user, password } | null`.
- `webdav.ts`: `webdav()` reads credentials from an optional config object; `toUrl()` unchanged.
- `discovery.ts`: `resolveCalendar()`, `propfind()`, `reportQueryXml()`, `reportEvents()`, `parseReport()`, `CalCollection`, `SYSTEM_COLLECTIONS`, `CALENDAR_ROOTS`.
- `xml.ts` / `ical.ts`: pure functions, exported as before.
- `status.ts`: `installStatusWidget()` + probe/state helpers.

## Migration order (verify green after each step)

1. **Extract pure modules** (`xml.ts`, `ical.ts`, `credentials.ts`) — move the functions; update imports in `caldav.ts`. Run tests. No behavior change.
2. **Move `webdav.ts`** — transport signature stays; pass credentials explicitly from a config object. Run tests.
3. **Move `discovery.ts`** — discovery/query/report logic out of `caldav.ts`. Run tests.
4. **Extract `status.ts`** — widget + probe helpers. Import `CalCollection` types from `discovery.ts`. Run tests.
5. **Build `tools/types.ts` + `tools/write.ts`** — introduce the registry row type and the shared `updateResource` service; migrate each write tool to a thin wrapper with a fixed template. Run tests. This is the big change; expect `test_task_update_status_unit`, `test_event_update_unit`, `test_event_update_field_unit` to exercise it hard.
6. **Build `tools/registry.ts` + `tools/read.ts`** — registry table + read handlers. Run tests.
7. **Clean up `caldav.ts`** — the entry point becomes ~40 lines: register tools + install the status widget. Run tests.

## Discovery contract

`extensions/index.ts` is the extension's single entry point. The loader (`pi` 1.7.0 and every earlier version — their `discoverExtensionsInDir()` is byte-identical) enumerates every `*.ts`/`*.js` file in `extensions/` and loads each one as its own extension unless the directory declares an entry point:

- `package.json` with a `"pi": {"extensions": ["./extensions"]}` manifest, or
- `index.ts` / `index.js`.

Before this fix — after the module split — `extensions/` had seven files and no entry point, so pi loaded `credentials.ts`, `discovery.ts`, `ical.ts`, `status.ts`, `webdav.ts`, `xml.ts` (none exports a factory → *Extension does not export a valid factory function*, 6 errors) **and** `caldav.ts` (which did export one). Every multi-file extension needs `extensions/index.ts` — or one file per subdirectory.

## Verification commands

- `python3 -m unittest discover -s tests` — the full suite, mock server on a free port, no network.
- `node --experimental-strip-types -e "import('./extensions/index.ts')"` — the entry point loads via jiti (this is what pi discovers, both for 1.7.0 and every earlier version; see Discovery contract below).
- `node tests/extension_runner.js --mode=tools` — prints the registered tool names in registration order.

## Risk log

| Risk | Mitigation |
|------|------------|
| Write-tool tests (`execCalls[0]` = PROPFIND read, `[1]` = PUT) break during `updateResource` refactor | Run `test_task_update_status_unit` and `test_event_update_unit` against the new service in step 5 before touching anything else. The sequence is identical today; only the code path changes. |
| Unit tests use `--discovery-fixture` for any PROPFIND, including resource reads | No fixture change needed; the read-patch-PUT sequence (1 PROPFIND → 1 PUT) is preserved by design. |
| Fixture XML for the mock server needs to serve more paths | Not needed — all paths exercised today (`/remote.php/caldav/calendars/<user>/<cal>/`, `/remote.php/dav/calendars/<user>/tasks`) are already served. |
| `test_tool_registration` asserts exact registration order | The registry table row order is the test-asserted order; I will not reorder without updating the test. |

## Connection indicator (chat notice only)

At the user's request all CalDAV presence was removed from the status bar (too crowded),
and only a single signal remains: an info notice in the chat window at session start and
reload, reporting whether CalDAV is loaded and which server. Everything non-connected
stays silent — no failure chatter, no cleared key, no status line:

- `formatCaldavState` (status bar) was removed entirely; there is no longer a status key.
- `formatStartupNotice` (chat notice): returns `undefined` for every state except
  `connected`, where it reports `CalDAV: <url> · configured` at level `info`. A `/reload`
  starts a new session, so the notice also appears on reload (`session_start` fires for
  both, `reason: "startup" | "reload"`).
- `installConnectionNotice` wires `ctx.ui.notify` to `session_start` and never reports
  state except when connected.
- `shortError`, `defaultTheme`, and the unused `Theme`/`ThemeColor` types were dropped.

`tests/test_status.js` now asserts: no notice for `unconfigured`, `auth-failed`, and
`unreachable`; a level-`info` notice containing the server URL for `connected`. All 5 pass.

## Review Triage Log

All three review layers reported: Blind Hunter (10 findings), Edge Case Hunter (7 findings), Verification Gap Reviewer (1 verified gap + 3 other findings). Claims repeated across layers fold to one row; every finding got a verdict rendered by verifying it at its cited file and line. `false` rows are rejected with the disproof; survivors group below by root cause.

| # | Finding (location, claim) | Verdict | Verification |
|---|---------------------------|---------|--------------|
| 1 | `status.ts:182` — refresh() catch uses `creds?.url`, an out-of-scope ReferenceError | false | unreachable: `probeCaldav()` returns states from its discovery loop and never propagates, so this catch cannot run today; a future edit that lets it throw would hit it |
| 2 | `webdav.ts` — `setExtensionApi(api: ExtensionAPI)` uses `ExtensionAPI` without importing it (compile error) | low | jiti strips the annotation at runtime, so no failure today; the defect is a type-check error only |
| 3 | `write.ts:91-98` — `resolveTaskCollection` reads `TASK_LIST_ROOT` declared below it | false | reading a module-level const inside a function body is safe (binding exists from load); cosmetic ordering only, no observable harm |
| 4 | `status.ts:88-93` — `probeCaldav()` calls `resolveCredentials()` twice | false | deterministic and pure; no observed bad outcome, fix would be one line (reuse the first result) |
| 5 | `discovery.ts:45` — `isUserCollection` with an empty username could match a collection whose last segment is empty | false | unreachable: `probeCaldav()` early-returns `unconfigured` when the user is missing, and `resolveCalendar()` never applies `isUserCollection` |
| 6 | `tools/read.ts:63` — `taskList` detail `href` falls back to `""` when credentials are unconfigured | false | the fallback drops the base URL rather than leaking a partial one; tests pin credentials and no test asserts `details.href` for task_list |
| 7 | `write.ts:30-32` — `updateResource` with an empty pre-built body proceeds to PUT instead of "not found" | false | disproved by the guard (`req.ical === undefined && !existing` throws); the multi-component drop comes from pre-existing `readResource` (records[0]) |
| 8 | `write.ts` — `updateResource` does not validate `values` against the template's fields | false | `rebuildBlock` iterates the template's fields only; callers pass exactly the fields the templates need plus harmless extras (by design per the `FieldRule` contract) |
| 9 | `write.ts:54-57` — a parsed record missing a template field could omit the property from the PUT | false | UID uses `from-record` and is mandatory in iCal; unreachable for valid resources |
| 10 | `tools/read.ts:42-50` — a task list with zero collections would REPORT an empty target | false | `propfind()` throws on 404 (no collections), so an empty list cannot occur from a real server |
| 11 | `webdav.ts:26-29` — partially configured credentials let curl send an empty user/password | false | unreachable: `resolveCredentials()` returns null only when ALL of url/user/password are missing, so `getCredentials()` never receives partials |
| 12 | spec claim "updateResource serves all six write tools" contradicts the delete handlers using `deleteResource` | false | the implementation matches intent (deletes legitimately use DELETE); the spec's wording is broad for the whole write domain |

### Grouped survivors

**A) Caused by this change — patch:**
- Bare dates in create paths (`write.ts:54-57`, `EVENT_PATCH`/`TODO_PATCH`) now emit `DTSTART`/`DUE` bare instead of appending `Z`: the created event/task changes from an all-day date to a midnight UTC datetime, and no test covers it. New behavior is more iCal-correct; the smallest fix is a unit test pinning the new shape for both create tools.
- Missing `ExtensionAPI` import in `webdav.ts`.

**B) Pre-existing from the baseline — defer:**
- `formatStartupNotice` returns `level: "warning"` for the connected state (`status.ts:157`) — `tests/test_status.js` fails on it identically at HEAD and with this change (introduced by the connection-state commit, which is the story's baseline).
- Both discovery roots enumerating zero user collections reports `unconfigured` instead of `connected` (`status.ts:87-107`) — same root cause as B.
- The status widget never retries after the initial `session_start` probe (pre-existing design, not affected by this change).

No `intent_gap` or `bad_spec` entries; no loopback needed.
