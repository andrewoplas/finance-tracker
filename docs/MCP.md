# Finance MCP

The app serves the same seven finance tools over MCP in two separate modes:

| Mode | Route | Who it is for | Auth | Availability |
| --- | --- | --- | --- | --- |
| Local | `/api/mcp` | A client on the same machine as a signed-in app | Cookie session (`auth.getUser()`), bearer rejected | `FINANCE_MCP_LOCAL_ENABLED`, `FINANCE_MCP_LOCAL_ORIGIN` |
| Remote | `/api/mcp/remote` | An assistant such as Claude or Grok | `Authorization: Bearer ft_key_…` API key | Always available with a valid key |

Both use the official `@modelcontextprotocol/server` 2.3.1 SDK, serve modern `2026-07-28` discovery and legacy stateless initialization from one endpoint, build a fresh server per request (no MCP session), disable subscriptions, and cap request bodies at 100,000 bytes. Neither mode uses a service-role client.

## Tools

| Tool | Input | Effect | Remote scope |
| --- | --- | --- | --- |
| `finance_context` | Empty object | Owned accounts, wallets, categories, tags, currency/date context | read |
| `finance_search` | `month` | Complete bounded activity for one report month | read |
| `finance_report` | `month` | Deterministic monthly totals | read |
| `finance_budgets` | `month`, optional `budget` | Spent and left per budget; each one's rule; with `budget`, the entries counted in it ([BUDGETS.md](BUDGETS.md)) | read |
| `finance_audit` | Transaction `id` | Owned audit history for revision-safe corrections | read |
| `finance_preview` | `request_id`, `operation` | Validated canonical operation and digest; no writes | read |
| `finance_commit` | Exact preview payload plus `digest` | Atomic shared financial operation | **write** |

Input schemas come from the existing strict Zod contracts. Amend, reverse, undo, budgets (`save_budget`, `archive_budget`), staged/committed imports, installment/shared workflows and reconciliation use their existing operation variants through preview/commit. Monetary strings and Manila/date-only semantics are unchanged. Financial failures are MCP tool results with `isError`; protocol failures are SDK protocol errors. Unknown keys, including any caller-supplied owner or user ID, are rejected. Tool annotations describe effects; they are not authorization.

## Remote mode (`/api/mcp/remote`)

Remote MCP uses the app's generic **API keys** (`ft_key_…`, Settings → Connections → API keys). Keys, scopes, the database function `public.api_request`, rate limits, the threat model and Drew's manual steps are documented once in [API.md](API.md); the REST API at `/api/v1/app` shares the same handler and write path.

1. The route rejects the request unless a browser `Origin` header (if any) equals the request's own origin (403), and the `Authorization` header is `Bearer ft_key_…` (401 with `WWW-Authenticate: Bearer`; one duplicated `Bearer ` prefix is tolerated).
2. `api_request(key, 'authenticate')` checks the key with the anon key and no session: unknown, revoked or expired → 401, rate limited → 429 with `Retry-After: 60`. Only then does the SDK see the request.
3. Tools dispatch to `apiDispatch` (`lib/api/finance-api.ts`): reads call `api_request(key, 'context' | 'search' | 'report' | 'budgets' | 'audit', args)`; preview and commit run `financialOperation` (Zod validation, digest), and commit then calls `api_request(key, 'commit', …)`, which needs a write key and runs `commit_financial_operation` as the owner with the JWT claims swapped in and restored.

### Claude setup

On <https://claude.ai/customize/connectors>: **Add → Add custom connector**, server URL `https://<app-host>/api/mcp/remote`, **Sign-in method** API key, paste the `ft_key_…` key, **Send as** `Authorization: Bearer` (it adds the prefix). No OAuth is needed. Not yet tried with a live key. The user-facing steps are at `/docs/assistants/connect`.

### Grok setup (placeholders only)

xAI API, in the request's `tools`:

```json
{"type": "mcp", "server_url": "https://<app-host>/api/mcp/remote", "server_label": "finance", "authorization": "Bearer <ft_key_…>"}
```

Grok CLI (`~/.grok/config.toml`); the CLI expands `${VAR}`, so keep the key in the environment, not the file:

```toml
[mcp_servers.finance]
url = "https://<app-host>/api/mcp/remote"
headers = { Authorization = "Bearer ${FINANCE_API_KEY}" }
```

xAI describes `authorization` as the token set in the Authorization header and its example includes `Bearer `; if xAI also prefixes it, the route still accepts `Bearer Bearer ft_key_…`. Confirm with one live call that the seven tools list. Quick check from a terminal (legacy stateless `tools/list`):

```sh
curl -s https://<app-host>/api/mcp/remote \
  -H "Authorization: Bearer $FINANCE_API_KEY" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Local mode (`/api/mcp`)

Both settings are required to opt in:

```
FINANCE_MCP_LOCAL_ENABLED=true
FINANCE_MCP_LOCAL_ORIGIN=http://127.0.0.1:4317
```

Bind the server to localhost. The configured origin must be an exact origin with a loopback hostname; request URL and `Origin` must match it. Missing or foreign Origin is rejected. Bearer headers are explicitly rejected. Every request must pass the app's `auth.getUser()` session check before discovery or execution, and the finance handlers recheck it before touching data. Missing/invalid session returns 401, authentication infrastructure failure 503, disabled endpoint 404. MCP dispatches directly to `/api/finance/[action]` handlers without an outbound request; REST and MCP share `financialOperation`, and RLS plus owner checks stay authoritative.

## Verification

`npm test` (`tests/mcp.test.ts`) runs the official MCP client against both modes with an injected fetch (no TCP listener, no live Supabase):

- Local mode: modern discovery, legacy initialization, preview/commit, wrong digest, idempotent retry without duplicate rows, wrong-owner account rejection, undo, strict arguments, malformed JSON, unknown tools, DELETE, and fail-closed cases (disabled, missing/revoked/unavailable session, hostile Origin, bearer header).
- Remote mode, on a fresh PGlite database with **every** migration, calling `api_request` as the `anon` role with PostgREST-style anon claims in one transaction per call: bearer discovery (modern and legacy), owner-only context, a read key denied commit with nothing written, wrong-digest rejection, preview → commit, idempotent retry and idempotency-conflict without duplicate rows, search/report/audit scoped to the key owner, both directions of cross-owner account use rejected, undo restoring the balance, and the JWT claims restored after every call. Fail-closed cases: missing, malformed, wrong-prefix, unknown, revoked and expired keys (401 + `WWW-Authenticate`), hostile Origin (403), rate limit (429 + `Retry-After`, also on a direct RPC; 150 failing commits leave the counters at 120 and the last 30 return `rate_limited`, with no ledger or request rows), one duplicated `Bearer ` prefix accepted and two rejected, `anon` denied the key table, `manage_api_key` and `commit_financial_operation`, owner IDs in arguments rejected, and the real route module requiring a bearer key without deployment opt-in.

Not covered: a live PostgREST/Supabase Auth stack, Supabase's `auth.uid()` reading the claims in production (the test stub mirrors its definition), a real Grok client, and deployed rate-limit behaviour under concurrency.

References: [SDK protocol versions](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/protocol-versions.md), [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk), [Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).
