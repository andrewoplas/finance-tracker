import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { financialOperation } from "../lib/finance/operation-service";
import { createClient } from "@supabase/supabase-js";

const body = { request_id: randomUUID(), operation: { action: "reverse", id: randomUUID(), expected_revision: 1 } };
async function commit(error: { code: string; message: string } | null) {
  const { digest } = await (await financialOperation("preview", body, null, async () => assert.fail("preview never saves"))).json();
  const response = await financialOperation("commit", body, digest, async () => ({ data: null, error }));
  return { status: response.status, error: (await response.json()).error as string };
}

test("a save with no answer from the database is a 503 that says to resend, never a refusal", async () => {
  // "" is what supabase-js reports when the connection fails; the rest are the database or its API going away.
  for (const code of ["", "rpc", "shape", "08006", "53300", "57P01", "57014", "XX000", "PGRST000", "PGRST003"]) {
    const result = await commit({ code, message: "private detail" });
    assert.equal(result.status, 503, code);
    assert.match(result.error, /Send the same request again: it won’t save twice/);
  }
});

test("a refused save stays a 422 or 409, because nothing was saved", async () => {
  assert.deepEqual(await commit({ code: "P0001", message: "Budget unavailable" }), { status: 422, error: "Budget unavailable" });
  assert.deepEqual(await commit({ code: "40001", message: "Entry changed" }), { status: 409, error: "Entry changed" });
  for (const code of ["23503", "23514", "22003", "42501", "PGRST202"]) {
    const result = await commit({ code, message: "private detail" });
    assert.equal(result.status, 422, code);
    assert.match(result.error, /^Operation rejected/);
  }
});

test("a real dropped connection through supabase-js is the 503 case", async () => {
  const { error } = await createClient("http://127.0.0.1:1", "test", { auth: { persistSession: false } }).rpc("api_request");
  assert.equal((await commit({ code: error!.code, message: error!.message })).status, 503);
});
