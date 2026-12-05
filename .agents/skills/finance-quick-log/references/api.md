# Dot expense HTTP contract

Origin: `https://finance.andrewoplas.com`. Expense requests send `Content-Type: application/json` and `Authorization: Bearer <caller key>`. The helper reads the key from `FINANCE_DOT_CALLER_KEY` or `~/.config/finance-tracker/dot-caller-key`; never print it or ask the user to paste it into chat. No Origin, Idempotency-Key or cookies. The server owns its internal ledger credential. 401 means the caller key is missing or wrong; 503 needs backend maintenance.

`POST /api/v1/chatgpt/preview`: exactly `{"text":"chosun 1100 YYYY-MM-DD Cash"}` (replace the placeholder with a resolved date). Text <=1,000 UTF-8 bytes; JSON <=4,096 bytes. The bundled helper supplies the full Manila date, PHP decimal and account suffix. A preview writes no expense and returns `entry`, `summary`, `persisted:false`, `date`, `digest`, `request_id`, and `retry`.

`POST /api/v1/chatgpt/commit`: send the unchanged `retry` object with exactly `text`, `date`, `digest`, `request_id`. The date/digest bind the preview; the request UUID deduplicates identical retries. Never create your own retry object or add `action`, owner/account IDs, or entry fields.

201 `recorded`, `persisted:true`, UUID `transaction_id` confirms saving. An identical retry returns the same transaction (usually 200, `duplicate:true`). `needs_review`, `persisted:false` is held for review, not recorded spending. Review at https://finance.andrewoplas.com/dashboard?view=transactions.

Errors: 422 requires clarification; 409 `preview_required` after a known rejection requires a fresh preview; 409 `idempotency_conflict` requires reconciliation; 409 `inbox_full` requires app review. 429 requires waiting (normally Retry-After 60) then preserving the exact request. A timeout/503 or uncertain commit must retain the same retry object, retry once, then stop unconfirmed. Never get a new UUID for an uncertain save. 403 can mean an invalid Origin; the helper sends none. 413/415 mean payload/content-type errors. Redirects are refused and TLS certificates verified.

The helper's `prepare` and `status` make no HTTP calls. Test financial writes against mocks/disposable databases; creating the skill does not authorize sample production expenses. The old `quick_log.py` remains only for existing authenticated generic clients and is not used by this skill's workflow.

For curl examples, the project's `docs/DOT-ENDPOINT-SPEC.md` is the full shareable endpoint specification. Installing the folder under `~/.codex/skills/finance-quick-log` enables personal discovery; start a fresh session if its skill list has not refreshed.
