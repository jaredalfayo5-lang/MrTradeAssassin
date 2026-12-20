import fs from "node:fs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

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

const aiEndpoint = fs.readFileSync(new URL("../api/assassin-ai.js", import.meta.url), "utf8");
assert.ok(aiEndpoint.includes("host !== 'mrtradeassassin.vercel.app'"), "AI endpoint must reject unapproved hosts");
assert.match(aiEndpoint, /origin !==/, "AI endpoint must enforce same-origin requests");
assert.match(aiEndpoint, /contentLength > 16000/, "AI endpoint must reject oversized requests");
assert.match(aiEndpoint, /x-vercel-forwarded-for/, "AI endpoint must scope its local throttle to the client");

const worker = fs.readFileSync(new URL("../workers/mrtradeassassin-ai/src/index.js", import.meta.url), "utf8");
assert.match(worker, /MAX_BODY_BYTES = 16_000/, "AI Worker must enforce a request-size limit");
assert.match(worker, /ALLOWED_ORIGINS/, "AI Worker must enforce an origin allowlist");
assert.match(worker, /request\.headers\.get\("Authorization"\)/, "AI Worker must require the shared bearer secret");
assert.match(worker, /function validPayload/, "AI Worker must validate the complete signal payload");
assert.match(worker, /env\.AI_ENABLED !== "true"/, "AI Worker must remain disabled unless explicitly enabled");

const workerSyntax = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: worker, encoding: "utf8" });
assert.equal(workerSyntax.status, 0, `AI Worker source must parse as an ES module: ${workerSyntax.stderr || workerSyntax.stdout}`);

const modelReadMigration = fs.readFileSync(new URL("../supabase/migrations/20261220103214_secure_public_model_read_with_rls.sql", import.meta.url), "utf8");
assert.match(modelReadMigration, /security invoker/i, "Public validated-model RPC must execute with caller privileges");
assert.ok(modelReadMigration.includes("to anon, authenticated\nusing (status in ('validated', 'active'));"), "Public model reads must be restricted by RLS to validated models");
assert.ok(modelReadMigration.includes("grant select (model_name, model_version, status, artifact, feature_schema, validation_summary)"), "Public model access must use a narrow column grant");

console.log("Security baseline passed: response headers, OAuth origin/PKCE validation, AI endpoint protections and RLS-backed public model reads.");
