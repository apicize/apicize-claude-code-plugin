---
name: apicize
description: Automate Apicize HTTP testing tool operations — create/edit Apicize workbooks, private parameter files (.apicize-priv), and global parameters (globals.json), including listing and searching entries; import OpenAPI specs into workbooks; add tests to requests; and run workbooks and report results. Use when the user mentions Apicize, an .apicize/.apicize-priv file, importing an OpenAPI spec into Apicize, or running Apicize tests.
---

# Apicize Skill

Apicize is an HTTP API testing tool. This skill automates working with its files and CLI.

## What this skill covers

1. **Create and edit** Apicize workbooks, private parameter files, and global parameters — including listing and searching for entries.
2. **Import an OpenAPI specification** and generate default requests and tests.
3. **Add tests** to existing requests.
4. **Run** workbooks (optionally filtered) and report results.

## Files and locations

| File | Extension / name | Purpose | Encrypted at rest |
|---|---|---|---|
| Workbook | `*.apicize` | Requests, groups, and all parameter sections | No |
| Private parameters | `*.apicize-priv` | Scenarios/Authorizations/Certificates/Proxies/Data only (no requests) | Optionally |
| Global parameters | `globals.json` | Same parameter sections, shared across workbooks | Optionally |

- Default workbook location: the user's Documents folder under `apicize/` (e.g. `~/Documents/apicize/<name>.apicize`).
- Default global parameters location: the user's config dir at `~/.config/apicize/globals.json`.
- The CLI runner is `apicize-run`. If it is not on `PATH`, ask the user for its location.

All three file types use the **same JSON schema** (see `apicize-schema.json` in this skill directory for the authoritative definition). Private and global parameter files never contain Requests or Request Groups.

## Workbook structure (summary)

Read `apicize-schema.json` for the full schema. Top level:

```json
{
  "version": 1.0,
  "requests": [],        // RequestEntry[] — Requests and RequestGroups (required)
  "scenarios": [],       // Scenario[] — named variable sets
  "authorizations": [],  // Authorization[] — Basic | OAuth2Client | OAuth2Pkce | ApiKey
  "certificates": [],    // Certificate[] — PKCS12 | PKCS8_PEM | PEM
  "proxies": [],         // Proxy[]
  "data": [],            // DataSet[] — JSON | FILE-JSON | FILE-CSV
  "defaults": {}         // WorkbookDefaults — default selections
}
```

Conventions:
- **`version`**: new files default to `1.0`. Do not change it manually on existing files.
- **IDs**: every Request, RequestGroup, Scenario, Authorization, Certificate, Proxy, and DataSet needs a unique **UUID v4** (`xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`, where `y` is one of `8,9,a,b`). Generate with `node -e "console.log(crypto.randomUUID())"` or `python3 -c "import uuid;print(uuid.uuid4())"`.
- **Variable substitution**: `{{variable_name}}` in URLs, headers, query params, and bodies, resolved from the active Scenario / DataSet.
- **Selections**: `selectedScenario`, `selectedAuthorization`, `selectedCertificate`, `selectedProxy`, `selectedData` are `{ "id": "...", "name": "..." }` references to entries by id. Setting one on a Request/Group overrides the workbook `defaults`.
- Body types: `{type:"Text", data}`, `{type:"JSON", data, formatted}`, `{type:"XML", formatted}`, `{type:"Form", data:[{name,value}]}`, `{type:"Raw", data:"<base64>"}`.

Always read the target file before editing, write JSON with 2-space indentation, and keep `additionalProperties:false` in mind — only emit properties defined in the schema.

## Authoring tests

Tests are JavaScript using the [Chai](https://www.chaijs.com/) assertion library, stored in a Request's `test` field. A RequestGroup may have `setup` JS that runs before the group.

Available in the test environment:
- `response.status` — HTTP status code; `response.statusText`.
- `response.body.type` — `BodyType.JSON`, `BodyType.XML`, `BodyType.Text`, etc.
- `response.body.data` — parsed body for JSON/XML responses.
- `response.body.text` — raw text body.
- `response.headers` — response headers, e.g. `response.headers['content-type']`.
- `output('key', value)` — pass a value to later requests in the group.
- `console.info(...)` / `console.log(...)` — logging.
- `expect`, `assert`, `should` — Chai assertion styles.

**Default test** (status is 200) — generated for every request unless told otherwise:

```js
describe('status', () => {
   it('equals 200', () => {
      expect(response.status).to.equal(200)
   })
})
```

**Inspecting a JSON body** and exporting a value for the next request:

```js
describe('response', () => {
   it('includes an ID', () => {
      const data = (response.body.type == BodyType.JSON)
         ? response.body.data
         : expect.fail('Response body is not JSON')
      const id = data.id
      expect(id).not.to.be.empty
      output('id', id)
      console.info(`ID is ${id}`)
   })
})
```

**Text body:**

```js
describe('response', () => {
    it('equals 4', () => {
        if (response.body.type !== BodyType.Text) {
            expect.fail('response not text')
        }
        expect(response.body.text).equals('4')
    })
})
```

**Headers:**

```js
describe('response', () => {
    it('has foo header set to bar', () => {
        expect(response.headers['foo']).to.equal('bar')
    })
})
```

---

## Operation: Create / edit workbooks and parameter files

Use this for "create an .apicize file", "add an authorization", "list the scenarios", "search requests", "edit a variable", etc.

1. **Locate the file.** Use the path the user gives. Otherwise check the default locations (Documents `apicize/` for workbooks, `~/.config/apicize/globals.json` for globals). If multiple `.apicize` files exist and the target is ambiguous, list them and ask.
2. **Read and parse** the JSON. For parameter files, see "Working with encrypted entries" below before reading values.
3. **List / search.** Walk `requests` (recursing into `RequestGroup.children`) for requests and groups; walk `scenarios` / `authorizations` / `certificates` / `proxies` / `data` for parameters. Match on `name` (and `id`) case-insensitively. Present a concise table (name, type, id).
4. **Add / edit entries.** Generate a UUID for new entries. Preserve existing ids. Keep selections (`selected*`) and `defaults` consistent — if you rename or remove an entry, update any `Selection` that references its id/name.
5. **Write** the file with 2-space indentation. Do not alter `version`.

When adding credentials to a **workbook**, prefer putting them in `authorizations` (with a `selectedAuthorization` on the request/defaults) rather than hardcoding an `authorization` header — Apicize injects it automatically. Sensitive values can instead live in a `.apicize-priv` or `globals.json` entry with the same `id`.

### Working with encrypted entries

Private (`.apicize-priv`) and global (`globals.json`) files **may** be encrypted at rest. When a file is encrypted it carries a top-level `"encryption": "Aes256Gcm"` field, and each encrypted entry appears as `{ "id", "name", "data" }`. The `id` and `name` stay in the clear on this wrapper (so listing/searching by name works without the password); the `data` is a Base64 blob that decodes to the **rest** of the entry's plaintext JSON — i.e. the entry's fields **excluding** `id` and `name`.

When re-encrypting an entry: strip `id` and `name` from the entry object, encrypt the remaining JSON into `data`, and keep `id`/`name` on the wrapper. When decrypting for display/edit, merge the wrapper's `id`/`name` back with the decrypted fields.

To read or write the encrypted `data`, use the helper at `scripts/crypto.mjs` (AES-256-GCM + PBKDF2-HMAC-SHA256, matching Apicize). It reads the value from **stdin** and the password from the **`APICIZE_CRYPTO_PWD`** environment variable:

```sh
# Decrypt an entry's data to plaintext JSON
printf '%s' "<base64-data>" | APICIZE_CRYPTO_PWD="$PW" node scripts/crypto.mjs decrypt

# Encrypt plaintext JSON back into an entry's data
printf '%s' '<plaintext-json>' | APICIZE_CRYPTO_PWD="$PW" node scripts/crypto.mjs encrypt
```

- For `.apicize-priv` use the **private** password; for `globals.json` use the **vault** password. The user may also have these in env vars `APICIZE_PRIVATE_PWD` / `APICIZE_VAULT_PWD` — read the appropriate one and pass it through as `APICIZE_CRYPTO_PWD`.
- Ask the user for the password if it is not available; never guess it.
- A freshly written, unencrypted parameter file may simply contain plaintext entries — only encrypt when the user wants the file encrypted, and encrypt each entry's `data` individually.

---

## Operation: Import an OpenAPI specification

1. **Gather inputs** (ask if not provided): OpenAPI file path (JSON or YAML, OpenAPI 3.x or Swagger 2.x); output `.apicize` path (default: spec filename with `.apicize`); optional base-URL override; grouping strategy (by tag — default / by path prefix / flat).
2. **Parse the spec.** Extract `info.title`, base URL (`servers[0].url` for 3.x, or `schemes[0]`+`host`+`basePath` for 2.x; resolve server-variable defaults), `paths`, and `tags`.
3. **Build requests** — one per path+operation:
   - **Name**: `operationId` if present, else derive from method + path.
   - **URL**: base URL + path, converting OpenAPI `{param}` to Apicize `{{param}}`.
   - **Method**: uppercase.
   - **Headers / query params**: map from the operation's `parameters` (value as `{{param_name}}`).
   - **Body**: JSON `requestBody` → `JSON` body with a placeholder object; `x-www-form-urlencoded` → `Form`; `text/plain` → `Text`.
   - **Test**: the default status test (see above).
   - **Defaults**: `timeout: 30000`, `runs: 1`, `multiRunExecution: "SEQUENTIAL"`, `numberOfRedirects: 10`.
4. **Group** per the chosen strategy (by tag: one RequestGroup per tag, untagged → "Untagged" group; by path prefix: one group per first segment; flat: top-level).
5. **Classify variables** into the right container:
   - **Credentials/tokens** → an `authorizations` entry (`ApiKey` for bearer/API keys with `header:"authorization"`, `value:"Bearer <token>"`; `Basic` for username/password). Set the request/defaults `selectedAuthorization`; do not add a manual auth header.
   - **Environment/static config** (base URLs, account/tenant ids, regions) → a `scenarios` entry named "Default".
   - **Per-call test data** (ids, payload fields that vary per run) → a `data` DataSet of `type:"JSON"` whose `source` is a JSON string array of row objects; set the request's `selectedData`.
6. **Write** the workbook (2-space indent, `version: 1.0`), wiring `defaults` to the Default scenario and primary authorization.
7. **Report**: counts of requests/groups created; authorizations created and which fields need values; scenario variables needing values; datasets populated; output path; and a reminder to review/refine tests.

---

## Operation: Add tests to existing requests

1. Locate and read the workbook; find the target request(s) by name/id (recurse into groups).
2. Confirm what to assert (status, body fields, headers, exported `output` values). If unclear, ask.
3. Write Chai test code into the request's `test` field using the patterns above. Append to any existing test rather than silently overwriting unless asked to replace.
4. Write the file. Offer to validate with `apicize-run --validate <file>`.

---

## Operation: Run tests and report results

1. **Find the workbook.** Use the given path, else search (`find . -name "*.apicize" -not -path "*/node_modules/*"`). One match → use it; several → ask; none → say so.
2. **Gather run options** from the request: filter by request/group name or id (`-f/--filter`), number of runs (`--runs`), default scenario/authorization/certificate/proxy (`--default-*`), data set (`-d`), and any private/vault passwords (`--private-password` / `--vault-password`, or via env `APICIZE_PRIVATE_PWD` / `APICIZE_VAULT_PWD`).
3. **Run**, writing a JSON report:

   ```sh
   apicize-run <file> --no-color --report-json <results.json> [-f "name"] [--runs N] [--default-scenario "name"] [--default-authorization "name"]
   ```

   Use `--validate` to check the workbook and arguments without sending requests. `--info` prints configuration.
4. **Parse `<results.json>`** and report. The report is an object keyed by run number; each value is an array of top-level entries. Each entry (group or request) has `name`, `executedAt`, `duration`, `output`, and `success`; requests also have `method`, `url`, `status`, `statusText`; groups have `children`. The `success` value is one of:
   - **SUCCESS** — request succeeded and all tests passed.
   - **FAILURE** — request succeeded but one or more tests failed.
   - **ERROR** — the request itself failed (bad URL, timeout) or the test JavaScript was invalid.

   Report:
   1. A summary table: Request | Method | Status | Duration | Result.
   2. Every `FAILURE`/`ERROR` node, including any error/test detail present in the node.
   3. Totals: count by result and overall duration.
   4. If `apicize-run` itself errored (not a test failure), show stderr and suggest fixes (file not found, bad format, missing password).

---

## Notes

- Use `Read`/`Write`/`Edit` for files and `Bash` for `apicize-run`, UUID/crypto helpers, and searches.
- Never invent or log passwords; pass them via environment variables, not command-line arguments where avoidable.
- The crypto helper mirrors Apicize's format exactly; if decryption reports a checksum/auth failure, the password is wrong or the blob is corrupted.
