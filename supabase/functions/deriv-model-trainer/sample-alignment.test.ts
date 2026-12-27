import { buildOneTickSampleIndices } from "./sample-alignment.ts";

Deno.test("one-tick sample indices are contiguous and cover the final available target", () => {
  const epochs = Array.from({ length: 25 }, (_, index) => 1_800_000_000 + index);
  const result = buildOneTickSampleIndices(epochs, 20, 1);
  const expected = [20, 21, 22, 23];
  if (JSON.stringify(result.indices) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(result.indices)}`);
  }
  if (result.expectedIntervalSeconds !== 1 || result.maximumGapSeconds !== 3) {
    throw new Error("One-second market cadence must be inferred correctly");
  }
});

Deno.test("one-tick sample alignment excludes windows that cross a collection outage", () => {
  const epochs = Array.from({ length: 25 }, (_, index) => 1_800_000_000 + index);
  for (let index = 13; index < epochs.length; index++) epochs[index] += 10_000;

  const result = buildOneTickSampleIndices(epochs, 3, 1);
  const expected = [3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23];
  if (JSON.stringify(result.indices) !== JSON.stringify(expected)) {
    throw new Error(`Expected contiguous segments ${JSON.stringify(expected)}, received ${JSON.stringify(result.indices)}`);
  }
  if (result.skippedGapWindows !== 4) {
    throw new Error(`Expected four gap-crossing windows to be skipped, received ${result.skippedGapWindows}`);
  }
});

Deno.test("one-tick sample alignment handles short histories and rejects invalid timestamps", () => {
  if (buildOneTickSampleIndices([], 20, 1).indices.length !== 0) {
    throw new Error("Empty history must produce no samples");
  }
  if (buildOneTickSampleIndices([1_800_000_000, 1_800_000_001], 1, 1).indices.length !== 0) {
    throw new Error("History without a forward target must produce no samples");
  }
  let rejected = false;
  try {
    buildOneTickSampleIndices([1_800_000_001, 1_800_000_000], 1, 1);
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Non-increasing epochs must be rejected");
});
