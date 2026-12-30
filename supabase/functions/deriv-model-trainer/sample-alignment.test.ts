import { buildOneTickSampleIndices } from "./sample-alignment.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};

const assertEqual = (actual: unknown, expected: unknown, message: string) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message + ` Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}.`);
  }
};

registerTest("keeps contiguous one-tick samples and includes the final eligible target", () => {
  const epochs = Array.from({ length: 25 }, (_, index) => 1_800_000_000 + index);
  const result = buildOneTickSampleIndices(epochs, 20, 1);
  assertEqual(result.indices, [20, 21, 22, 23], "Incorrect contiguous sample indices.");
  assertEqual(result.expectedIntervalSeconds, 1, "Incorrect inferred one-second cadence.");
  assertEqual(result.maximumGapSeconds, 3, "Incorrect maximum permitted gap.");
});

registerTest("excludes feature/target windows that cross a collection outage", () => {
  const epochs = Array.from({ length: 25 }, (_, index) => 1_800_000_000 + index);
  for (let index = 13; index < epochs.length; index++) epochs[index] += 10_000;

  const result = buildOneTickSampleIndices(epochs, 3, 1);
  assertEqual(
    result.indices,
    [3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23],
    "Incorrect sample indices around the collection outage."
  );
  assertEqual(result.skippedGapWindows, 4, "Incorrect number of skipped gap-crossing windows.");
});

registerTest("handles short histories and rejects invalid timestamps", () => {
  assertEqual(buildOneTickSampleIndices([], 20, 1).indices, [], "Empty history should produce no samples.");
  assertEqual(
    buildOneTickSampleIndices([1_800_000_000, 1_800_000_001], 1, 1).indices,
    [],
    "History without a forward target should produce no samples."
  );
  let rejected = false;
  try {
    buildOneTickSampleIndices([1_800_000_001, 1_800_000_000], 1, 1);
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Non-increasing epochs must be rejected.");
});

registerTest("rejects invalid lookback and horizon values", () => {
  let lookbackRejected = false;
  try { buildOneTickSampleIndices([1_800_000_000], 0, 1); } catch { lookbackRejected = true; }
  if (!lookbackRejected) throw new Error("A zero lookback must be rejected.");

  let horizonRejected = false;
  try { buildOneTickSampleIndices([1_800_000_000], 1, 0); } catch { horizonRejected = true; }
  if (!horizonRejected) throw new Error("A zero horizon must be rejected.");
});
