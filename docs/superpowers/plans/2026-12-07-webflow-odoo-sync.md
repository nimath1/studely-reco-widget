# Webflow Forms → Odoo Helpdesk Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone Node 22 poller that reads Webflow form submissions and creates idempotent Odoo Helpdesk tickets through XML-RPC.

**Architecture:** New workspace package `packages/webflow-odoo-sync`, no Odoo module and no Internet-facing endpoint. A CLI supports `run-once` for external cron and `start` for internal 5-minute polling. Odoo remains the idempotence store through `x_webflow_submission_id`; a lock prevents overlapping local runs.

**Tech Stack:** TypeScript strict, Node 22 fetch, custom minimal XML-RPC serializer/parser using `fast-xml-parser`, Vitest, esbuild bundle, Docker node:22-alpine.

**Spec:** user-provided specification in session, 2026-12-07 (« Intégration Webflow Forms → Odoo Helpdesk (clé API) », validated 2026-12-03).

## Global Constraints

- No Odoo module: Odoo side is limited to technical user, API key, Studio fields, tag and team configuration.
- No endpoint exposed on Internet; no Webflow Designer change.
- Idempotence key: Webflow submission id stored in `helpdesk.ticket.x_webflow_submission_id`.
- Default forms: `Message Form` only, configurable.
- Default catch-up `START_DATE=2026-12-02T18:18:38Z`.
- Logging must not contain email, phone, names or message content; only ids, counts, timestamps, error classes/messages.
- Node >= 22; TypeScript strict; pnpm workspace + Turbo conventions.
- Docker image target: Node 22 alpine.
- Webflow API scope: `forms:read`; endpoint `GET /v2/sites/{siteId}/form_submissions`, max limit 100.
- Webflow API documents no sort order for submissions: correctness must not depend on response ordering.
- `publishedPath` is not documented in the current official v2 response: read it when present, otherwise store empty string.

## Review Focus

1. Missing `Email`/`email`: ticket still created, no partner created, no crash. Test in Task 2.
2. HTML in message or extra fields: escaped before entering Odoo HTML description. Test in Task 2.
3. API order unstable or ascending: poller filters by date/idempotence and does not skip newer items. Test in Task 5.
4. Odoo failure on one submission: log error, continue others, failed id absent so retried later. Test in Task 5.
5. Concurrent cron invocations: second run skips instead of creating duplicates. Test in Task 5.
6. `localeId=null` means primary locale and maps to configured default locale (`fr`). Test in Task 2.

---

### Task 1: Package scaffold, configuration and logger

**Files:**

- Create: `packages/webflow-odoo-sync/package.json`
- Create: `packages/webflow-odoo-sync/tsconfig.json`
- Create: `packages/webflow-odoo-sync/vitest.config.ts`
- Create: `packages/webflow-odoo-sync/src/types.ts`
- Create: `packages/webflow-odoo-sync/src/config.ts`
- Create: `packages/webflow-odoo-sync/src/logger.ts`
- Test: `packages/webflow-odoo-sync/src/config.spec.ts`
- Test: `packages/webflow-odoo-sync/src/logger.spec.ts`

**Interfaces:**

- Produces:
  - `loadConfig(env: NodeJS.ProcessEnv): SyncConfig`
  - `SyncConfig` with exact env-derived fields used by later tasks
  - `createLogger(stream: Pick<NodeJS.WriteStream,'write'>): Logger`
  - `Logger.info/event/error` methods writing sanitized JSON lines

- [ ] **Step 1: Write failing tests**

`config.spec.ts` assertions:

- parses required values, default `WEBFLOW_SITE_ID=68eaae26b2ec514e9b948550`, `START_DATE=2026-12-02T18:18:38Z`, `POLL_INTERVAL_MS=300000`, `DRY_RUN=false`
- rejects missing `WEBFLOW_TOKEN`, `ODOO_URL`, `ODOO_DB`, `ODOO_USERNAME`, `ODOO_API_KEY`, `ODOO_TEAM_ID`, `ODOO_TAG_ID`
- rejects non-HTTPS `ODOO_URL` except explicit `http://localhost` test URLs
- parses `WEBFLOW_FORM_NAMES="Message Form,AVI Form"` into trimmed array
- parses `WEBFLOW_LOCALE_MAP` JSON object
- rejects invalid JSON and invalid ISO `START_DATE`

`logger.spec.ts` assertions:

- output is newline-delimited JSON
- `error` accepts `Error` but never serializes a configured secret value even if present in error message

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @studely/webflow-odoo-sync test -- src/config.spec.ts src/logger.spec.ts`
Expected: FAIL, package/files missing.

- [ ] **Step 3: Implement scaffold and modules**

Use exact dependency `fast-xml-parser@5.12.1`; runtime otherwise Node stdlib. Package scripts mirror repo: `build`, `typecheck`, `lint`, `test`, `test:coverage`. `loadConfig` performs all validation at startup. Logger redacts configured secrets before writing.

- [ ] **Step 4: Run tests to verify they pass**

Run same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/webflow-odoo-sync package.json pnpm-lock.yaml pnpm-workspace.yaml
git commit -m "feat: scaffold webflow odoo sync config"
```

### Task 2: Submission mapping

**Files:**

- Create: `packages/webflow-odoo-sync/src/mapping.ts`
- Test: `packages/webflow-odoo-sync/src/mapping.spec.ts`

**Interfaces:**

- Consumes: `WebflowSubmission`, `LocaleMapping` from `types.ts`
- Produces:
  - `mapSubmission(submission: WebflowSubmission, options: MappingOptions): MappedSubmission`
  - `MappedSubmission` contains `partner: PartnerInput | null`, `ticket: TicketInput`

- [ ] **Step 1: Write failing tests**

Cases:

- spec-happy path: `firstname`, `lastname`, uppercase `Email`, padded `Phone`, multiline `Message`, `publishedPath`, mapped locale
- exact ticket name `Formulaire site – {firstname} {lastname}`
- email lowercased/trimmed; phone trimmed but not normalized
- HTML `<script>` in message escaped and newlines become `<br>`
- `dateSubmitted` appended as `Soumis le {iso}`
- unknown extra fields (`Service`, `Field`) appended as escaped `clé : valeur`
- canonical keys case/spacing variants (`First Name`, `E-mail` not required; support `First Name`, `Last Name`, `email`, `Email`, `Phone`, `Message`) are not duplicated as extras
- missing email gives `partner=null` but ticket remains creatable
- missing names fallback uses email, then `Visiteur inconnu`
- `localeId=null` maps to default locale `fr`; unknown locale id yields empty locale

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @studely/webflow-odoo-sync test -- src/mapping.spec.ts`
Expected: FAIL, `mapSubmission` missing.

- [ ] **Step 3: Implement `mapSubmission`**

Canonicalize field keys by lowercase Unicode trim and removing non-alphanumerics. Treat scalar values only; object/array extras use stable JSON representation. Build HTML only with escaped content plus `<br>` separators.

- [ ] **Step 4: Run tests to verify they pass**

Run same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/webflow-odoo-sync/src/mapping.ts packages/webflow-odoo-sync/src/mapping.spec.ts
git commit -m "feat: map webflow submissions to helpdesk tickets"
```

### Task 3: Minimal XML-RPC client and Odoo gateway

**Files:**

- Create: `packages/webflow-odoo-sync/src/xmlrpc.ts`
- Create: `packages/webflow-odoo-sync/src/odoo.ts`
- Test: `packages/webflow-odoo-sync/src/xmlrpc.spec.ts`
- Test: `packages/webflow-odoo-sync/src/odoo.spec.ts`

**Interfaces:**

- Consumes: `fast-xml-parser`, Node fetch
- Produces:
  - `callXmlRpc<T>(url: string, method: string, params: XmlRpcValue[], options?: {timeoutMs?: number; fetchFn?: typeof fetch}): Promise<T>`
  - `serializeXmlRpcValue(value: XmlRpcValue): string` for focused tests
  - `class OdooClient implements OdooGateway` with methods `authenticate`, `listProcessedSubmissionIds`, `findPartnerByEmail`, `createPartner`, `createTicket`

- [ ] **Step 1: Write failing tests**

`xmlrpc.spec.ts`:

- serializes strings with XML escaping, booleans, integers, floats, nested arrays and structs
- parses scalar/array/struct method responses
- throws `XmlRpcFaultError` with fault code/string
- aborts through fetch timeout path without leaking request body in error

`odoo.spec.ts` with fake `callXmlRpc` transport injected:

- authenticate calls `/xmlrpc/2/common` method `authenticate` and rejects `false`
- `listProcessedSubmissionIds` calls `search_read` domain `[["x_webflow_submission_id","!=",false]]` and returns string ids
- partner lookup uses `res.partner`, domain `[["email","=ilike",email]]`, limit 1
- create partner/ticket use `create` and return numeric id
- ticket tag command remains `[[4, tagId]]`

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @studely/webflow-odoo-sync test -- src/xmlrpc.spec.ts src/odoo.spec.ts`
Expected: FAIL, modules missing.

- [ ] **Step 3: Implement XML-RPC and Odoo client**

Implement only XML-RPC types needed here: string, int, double, boolean, array, struct. Reject null/undefined explicitly. Use `AbortSignal.timeout`. Parse with `fast-xml-parser` `preserveOrder`. Never log request bodies because they contain the API key. `createTicket` accepts a complete Odoo values object from the poller.

- [ ] **Step 4: Run tests to verify they pass**

Run same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/webflow-odoo-sync/src/xmlrpc.ts packages/webflow-odoo-sync/src/xmlrpc.spec.ts packages/webflow-odoo-sync/src/odoo.ts packages/webflow-odoo-sync/src/odoo.spec.ts
git commit -m "feat: add odoo xml rpc gateway"
```

### Task 4: Webflow client

**Files:**

- Create: `packages/webflow-odoo-sync/src/webflow.ts`
- Test: `packages/webflow-odoo-sync/src/webflow.spec.ts`

**Interfaces:**

- Produces:
  - `class WebflowClient implements WebflowGateway`
  - `listSubmissions({ offset, limit }): Promise<WebflowSubmissionPage>`

- [ ] **Step 1: Write failing tests**

With fake fetch:

- calls `https://api.webflow.com/v2/sites/{siteId}/form_submissions?offset=N&limit=100` with bearer token
- returns typed submissions and pagination
- retries one 429 using `Retry-After`, then succeeds
- throws sanitized `WebflowApiError` on 401/403/409/500 without exposing token
- rate limiter spaces calls by configured interval (inject zero interval in most tests)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @studely/webflow-odoo-sync test -- src/webflow.spec.ts`
Expected: FAIL, module missing.

- [ ] **Step 3: Implement client**

No validation library. Validate only shape required at runtime: array response, pagination numbers. Treat malformed submission entries as errors because silent skips lose leads.

- [ ] **Step 4: Run tests to verify they pass**

Run same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/webflow-odoo-sync/src/webflow.ts packages/webflow-odoo-sync/src/webflow.spec.ts
git commit -m "feat: add webflow forms client"
```

### Task 5: Poller algorithm and file lock

**Files:**

- Create: `packages/webflow-odoo-sync/src/poller.ts`
- Create: `packages/webflow-odoo-sync/src/lock.ts`
- Test: `packages/webflow-odoo-sync/src/poller.spec.ts`
- Test: `packages/webflow-odoo-sync/src/lock.spec.ts`

**Interfaces:**

- Consumes: `WebflowGateway`, `OdooGateway`, `mapSubmission`, `Logger`
- Produces:
  - `runSync(deps: RunSyncDeps): Promise<SyncSummary>`
  - `withFileLock<T>(lockPath: string, fn: () => Promise<T>): Promise<T | {skipped:true}>`

- [ ] **Step 1: Write failing tests**

`poller.spec.ts` with in-memory gateways:

- creates partner when email unknown and ticket with `partner_id`, team/tag/custom fields
- reuses existing partner id
- skips already known submission id on second run
- DRY_RUN counts/plans but performs zero writes
- filters display names case-sensitively against configured inclusion list
- ignores submissions before `START_DATE - 1h`
- scans all pages when order is ascending/unknown; does not depend on ordering
- stops pagination at response end using `pagination.total`
- Odoo error on one item logs sanitized error, continues next item, leaves failed id retryable
- processes eligible submissions oldest-first for deterministic ticket order
- extra form names can be configured
- missing email creates ticket without partner write

`lock.spec.ts`:

- creates/removes lock directory
- second overlapping call returns `{skipped:true}`
- stale lock older than configured TTL is reclaimed

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @studely/webflow-odoo-sync test -- src/poller.spec.ts src/lock.spec.ts`
Expected: FAIL, modules missing.

- [ ] **Step 3: Implement poller and lock**

Algorithm: read all processed ids from Odoo; paginate Webflow until pagination end; collect only submissions after `START_DATE - safety margin`; filter form names; dedupe in-memory; sort eligible oldest-first; write sequentially. This deliberately avoids relying on undocumented Webflow ordering. For the current volume (~5,594) this is about 56 pages on full scan. Later optimization may use a persistent high-watermark, but correctness comes first. Lock uses exclusive lock directory creation plus pid/metadata file and TTL recovery.

- [ ] **Step 4: Run tests to verify they pass**

Run same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/webflow-odoo-sync/src/poller.ts packages/webflow-odoo-sync/src/poller.spec.ts packages/webflow-odoo-sync/src/lock.ts packages/webflow-odoo-sync/src/lock.spec.ts
git commit -m "feat: sync webflow submissions into odoo"
```

### Task 6: CLI, container, env template and repo wiring

**Files:**

- Create: `packages/webflow-odoo-sync/src/cli.ts`
- Create: `packages/webflow-odoo-sync/Dockerfile`
- Create: `packages/webflow-odoo-sync/.env.example`
- Modify: `.env.example`
- Modify: `turbo.json`
- Modify: `README.md` only if a concise package matrix row is required by repo consistency
- Test: `packages/webflow-odoo-sync/src/cli.spec.ts`

**Interfaces:**

- Consumes all previous interfaces
- Produces CLI:
  - `webflow-odoo-sync run-once`
  - `webflow-odoo-sync start`
  - `webflow-odoo-sync validate-config`

- [ ] **Step 1: Write failing tests**

`cli.spec.ts` invokes `main(argv, deps)` with injected factories:

- `validate-config` exits 0 and writes no secrets
- `run-once` invokes one sync
- unknown command exits 2 with usage
- `start` is not unit-tested as infinite loop; factor scheduler into injectable `runForever` and test first scheduling decision only if practical

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @studely/webflow-odoo-sync test -- src/cli.spec.ts`
Expected: FAIL, module missing.

- [ ] **Step 3: Implement CLI and Docker**

`start`: overlapping-safe loop that waits `POLL_INTERVAL_MS` after each run finishes. `run-once`: single sync suitable for host cron. Docker multi-stage install/build using pnpm, esbuild bundle to `dist/cli.cjs`, runtime `node dist/cli.cjs start`. Add package-specific env template with no secrets. Add Turbo env declarations for non-secret config only; secrets remain runtime env.

- [ ] **Step 4: Run verification**

Run:

- `pnpm --filter @studely/webflow-odoo-sync test`
- `pnpm --filter @studely/webflow-odoo-sync build`
- `pnpm lint`
- `pnpm test:coverage`
  Expected: PASS. Coverage target for this package: 85% lines/statements/functions, 80% branches minimum; raise only if natural tests already exceed it.

- [ ] **Step 5: Commit**

```bash
git add packages/webflow-odoo-sync .env.example turbo.json README.md pnpm-lock.yaml
git commit -m "feat: package webflow odoo sync worker"
```

## Self-Review

- Spec coverage: sections 3, 5, 6, 7, 10, 11 covered. Section 4 remains manual Odoo/Webflow admin setup. Section 8 remains rollout runbook; CLI supports DRY_RUN and catch-up. Section 9 hosting decision not forced: package supports container and cron; Vercel cron adaptation intentionally absent because current Vercel project is static.
- Type consistency: interfaces listed above must be copied exactly into `types.ts` before implementation.
- Ordering correction: unlike spec step 2, no undocumented descending-order assumption; full scan + idempotence is correct at current volume.
- Spec inconsistency: `x_webflow_submission_date` is referenced in section 6 but absent from section 4. Not implemented as required field. Optional optimization can be added later after deciding whether to create that Studio field.
