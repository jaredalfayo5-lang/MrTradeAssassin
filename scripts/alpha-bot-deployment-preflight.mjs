#!/usr/bin/env node
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const requiredFiles = [
  "supabase/config.toml",
  "supabase/migrations/20261227092500_add_alpha_bot_demo_session_and_trade_ledger.sql",
  "supabase/migrations/20261227113000_add_alpha_bot_atomic_trade_reservations.sql",
  "supabase/functions/alpha-bot-session/index.ts",
  "supabase/functions/alpha-bot-inference/index.ts",
  "supabase/functions/alpha-bot-proposal-check/index.ts",
  "supabase/functions/alpha-bot-reconcile/index.ts",
  "supabase/functions/alpha-bot-execute/index.ts",
  "src/pages/alpha-bot/alpha-bot.tsx",
];
const errors = [];
for (const file of requiredFiles) {
  if (!existsSync(resolve(root, file))) errors.push(`Missing required deployment artifact: ${file}`);
}

const read = (file) => readFileSync(resolve(root, file), "utf8");
if (errors.length === 0) {
  const config = read("supabase/config.toml");
  const expectedFunctions = [
    "alpha-bot-session",
    "alpha-bot-inference",
    "alpha-bot-proposal-check",
    "alpha-bot-reconcile",
    "alpha-bot-execute",
  ];
  for (const name of expectedFunctions) {
    const section = new RegExp(`\\[functions\\.${name}\\]\\s*\\nverify_jwt\\s*=\\s*false`);
    if (!section.test(config)) errors.push(`Supabase function config missing or invalid for ${name}`);
  }

  const edgeFiles = expectedFunctions.map(name => read(`supabase/functions/${name}/index.ts`));
  const allEdgeSource = edgeFiles.join("\\n");
  for (const secret of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
    if (!allEdgeSource.includes(`Deno.env.get("${secret}")`)) errors.push(`Expected Edge Function secret reference not found: ${secret}`);
  }
  for (const secret of ["DERIV_APP_ID"]) {
    if (!allEdgeSource.includes(`Deno.env.get("${secret}")`)) errors.push(`Expected optional Deriv configuration reference not found: ${secret}`);
  }

  const executor = read("supabase/functions/alpha-bot-execute/index.ts");
  if (!/Deno\.env\.get\("ALPHA_BOT_DEMO_EXECUTION_ENABLED"\)\s*===\s*"true"/.test(executor)) {
    errors.push("Demo execution must remain fail-closed unless the explicit server-side flag is true");
  }
  const session = read("supabase/functions/alpha-bot-session/index.ts");
  if (!/executionEnabled:\s*false/.test(session)) errors.push("Session controller must continue reporting executionEnabled:false");
  const ui = read("src/pages/alpha-bot/alpha-bot.tsx");
  if (!/Unavailable until all server-side readiness checks pass/.test(ui)) {
    errors.push("Alpha Bot UI readiness lock was not found; review before deployment");
  }
}

if (errors.length) {
  console.error("Alpha Bot deployment preflight: FAILED");
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log("Alpha Bot deployment preflight: PASS");
  console.log("Validated: required migrations, five Edge Functions, Supabase function config, server-side secret references, and fail-closed execution controls.");
  console.log("Required Supabase secrets (configure through Supabase secrets; never commit values): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.");
  console.log("Optional Deriv configuration: DERIV_APP_ID.");
  console.log("Optional execution gate: ALPHA_BOT_DEMO_EXECUTION_ENABLED. Keep unset/false; this preflight does not enable it.");
  console.log("No network calls, Supabase mutations, deployments, or trading actions were performed.");
}
