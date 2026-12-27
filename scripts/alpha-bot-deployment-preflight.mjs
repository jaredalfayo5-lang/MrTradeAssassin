#!/usr/bin/env node
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const requiredFiles = [
  "supabase/config.toml",
  "supabase/migrations/20261227092500_add_alpha_bot_demo_session_and_trade_ledger.sql",
  "supabase/migrations/20261227113000_add_alpha_bot_atomic_trade_reservations.sql",
  "supabase/migrations/20261227134000_batch_model_training_by_contract_family.sql",
  "supabase/tests/batched_training_schedule_assertions.sql",
  "supabase/tests/alpha_bot_reservations.sql",
  "supabase/functions/alpha-bot-session/index.ts",
  "supabase/functions/alpha-bot-inference/index.ts",
  "supabase/functions/alpha-bot-proposal-check/index.ts",
  "supabase/functions/alpha-bot-reconcile/index.ts",
  "supabase/functions/alpha-bot-execute/index.ts",
  "supabase/functions/deriv-model-trainer/index.ts",
  "supabase/functions/shared/compact-v1-features.ts",
  "supabase/functions/shared/model-calibration.ts",
  "supabase/functions/shared/compact-v1-inference.ts",
  "supabase/functions/deriv-model-trainer/shared/compact-v1-features.ts",
  "supabase/functions/alpha-bot-inference/shared/compact-v1-features.ts",
  "supabase/functions/alpha-bot-inference/shared/model-calibration.ts",
  "supabase/functions/alpha-bot-inference/shared/compact-v1-inference.ts",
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
  if (!allEdgeSource.includes('Deno.env.get("DERIV_APP_ID")')) {
    errors.push("Expected optional Deriv configuration reference not found: DERIV_APP_ID");
  }

  const executor = read("supabase/functions/alpha-bot-execute/index.ts");
  const reservationMigration = read("supabase/migrations/20261227113000_add_alpha_bot_atomic_trade_reservations.sql");
  const reservationTests = read("supabase/tests/alpha_bot_reservations.sql");
  const replayPreservesCeiling =
    /'idempotent_replay',\s*true/.test(reservationMigration) &&
    /'original_price_ceiling',\s*v_existing\.buy_price/.test(reservationMigration) &&
    /different signal or risk parameters/.test(reservationMigration);
  if (!replayPreservesCeiling) {
    errors.push("Reservation replay must preserve the original approved price ceiling and reject changed signal/risk parameters");
  }
  if (!/askPrice > Number\(trade\.buy_price\)/.test(executor)) {
    errors.push("Executor must reject refreshed quotes above the stored reservation price ceiling");
  }
  if (!/idempotent_replay/.test(reservationTests) ||
      !/original_price_ceiling/.test(reservationTests) ||
      !/changed stake/.test(reservationTests)) {
    errors.push("PostgreSQL tests must cover refreshed-quote replay, preserved price ceiling and changed-risk rejection");
  }

  const gateDeclaration = 'Deno.env.get("ALPHA_BOT_DEMO_EXECUTION_ENABLED") === "true"';
  if (!executor.includes(gateDeclaration)) {
    errors.push("Demo execution flag must use an exact, fail-closed true comparison");
  }
  const gateGuard = executor.indexOf("if (!DEMO_EXECUTION_ENABLED)");
  const otpRequest = executor.indexOf("/otp");
  const buySubmission = executor.indexOf("buy: proposalId");
  if (gateGuard < 0 || otpRequest < 0 || buySubmission < 0 ||
      gateGuard > otpRequest || gateGuard > buySubmission) {
    errors.push("Demo execution gate must block the path before OTP acquisition and the single buy submission");
  }
  if (!/body\.environment !== "demo"[\s\S]*?body\.confirmDemoExecution !== true/.test(executor)) {
    errors.push("Executor must require explicit demo environment and user confirmation");
  }
  if (!/item\.account_type === "demo" && item\.status === "active"/.test(executor)) {
    errors.push("Executor must independently verify an active Deriv demo account");
  }
  if (!/buy:\s*proposalId,\s*price:\s*askPrice/.test(executor)) {
    errors.push("Executor must retain the single proposal-ID purchase with an explicit price ceiling");
  }
  if (!/retryAllowed:\s*false/.test(executor)) {
    errors.push("Executor responses must not permit purchase retries");
  }

  const session = read("supabase/functions/alpha-bot-session/index.ts");
  if (!/executionEnabled:\s*false/.test(session)) {
    errors.push("Session controller must continue reporting executionEnabled:false");
  }
  const trainer = read("supabase/functions/deriv-model-trainer/index.ts");
  if (!/const RUNTIME_FEATURE_SCHEMA_READY = false;/.test(trainer)) {
    errors.push("Model trainer must keep registry activation disabled until the deployed runtime feature schema is independently verified");
  }
  if (!/buildOneTickSampleIndices\(epochs, LOOKBACK, HORIZON\)/.test(trainer) ||
      !/contiguous_one_tick_targets_without_collection_gaps/.test(trainer)) {
    errors.push("Model trainer must exclude training and target windows that cross collection outages");
  }
  if (!/walkforward-logistic-v16-batched-family-contiguous-one-tick/.test(trainer)) {
    errors.push("Model trainer must use the current contiguous one-tick validation candidate");
  }
  if (!/const TRAINING_TICK_LIMIT = 3000;/.test(trainer) ||
      !/selectedFamilies/.test(trainer) ||
      !/body\.families/.test(trainer)) {
    errors.push("Model trainer must bound per-call work and support explicit contract-family batching");
  }

  const ui = read("src/pages/alpha-bot/alpha-bot.tsx");
  const uiKeepsExecutionLocked =
    /automated purchases stay blocked until approved models/.test(ui) &&
    /execution remains subject to server-side approval gates/.test(ui) &&
    /EXECUTION LOCKED/.test(ui);
  if (!uiKeepsExecutionLocked) {
    errors.push("Alpha Bot UI must expose demo-only operation while keeping automated purchases locked behind server-side model approval");
  }
}

if (errors.length) {
  console.error("Alpha Bot deployment preflight: FAILED");
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log("Alpha Bot deployment preflight: PASS");
  console.log("Validated: required migrations, five Edge Functions, Supabase function config, server-side secret references, demo-account verification, explicit demo confirmation, and execution-gate ordering.");
  console.log("Required Supabase secrets (configure through Supabase secrets; never commit values): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.");
  console.log("Optional Deriv configuration: DERIV_APP_ID.");
  console.log("Optional execution gate: ALPHA_BOT_DEMO_EXECUTION_ENABLED. Keep unset/false; this preflight does not enable it.");
  console.log("No network calls, Supabase mutations, deployments, or trading actions were performed.");
}
