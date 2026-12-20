import fs from "node:fs";
import assert from "node:assert/strict";

const config = JSON.parse(fs.readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const globalHeaders = config.headers?.find((entry) => entry.source === "/(.*)")?.headers ?? [];
const headerMap = new Map(globalHeaders.map(({ key, value }) => [key.toLowerCase(), value]));

for (const [name, expected] of [
  ["strict-transport-security", "max-age=31536000; includeSubDomains"],
  ["x-content-type-options", "nosniff"],
  ["x-frame-options", "DENY"],
  ["referrer-policy", "strict-origin-when-cross-origin"],
]) {
  assert.equal(headerMap.get(name), expected, `Missing or incorrect security header: ${name}`);
}

const oauth = fs.readFileSync(new URL("../api/oauth/token.js", import.meta.url), "utf8");
assert.match(oauth, /\[A-Za-z0-9\._~-\]\{43,128\}/, "OAuth PKCE verifier must be length and character constrained");
assert.match(oauth, /requestOriginHeader !== callback\.origin/, "OAuth token exchange must validate the browser Origin");
assert.match(oauth, /!isProductionHost && !isLocalHost/, "OAuth token exchange must reject unknown hosts");
assert.match(oauth, /code\.length > 2048/, "OAuth authorization codes must be size bounded");

const modelReadMigration = fs.readFileSync(new URL("../supabase/migrations/20261220120000_secure_public_model_read_with_rls.sql", import.meta.url), "utf8");
assert.match(modelReadMigration, /security invoker/i, "Public validated-model RPC must execute with caller privileges");
assert.match(modelReadMigration, /create policy[\\s\\S]*?to anon, authenticated[\\s\\S]*?using \\(status in \\('validated', 'active'\\)\\)/i, "Public model reads must be restricted by RLS to validated models");
assert.match(modelReadMigration, /grant select \\(model_name, model_version, status, artifact, feature_schema, validation_summary\\)/i, "Public model access must use a narrow column grant");

console.log("Security baseline passed: response headers, OAuth origin/PKCE validation and RLS-backed public model reads.");
