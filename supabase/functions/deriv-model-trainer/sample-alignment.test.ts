import { buildOneTickSampleIndices } from "./sample-alignment.ts";

Deno.test("one-tick sample indices are contiguous and cover the final available target", () => {
  const indices = buildOneTickSampleIndices(25, 20, 1);
  const expected = [20, 21, 22, 23];
  if (JSON.stringify(indices) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(indices)}`);
  }
  if (indices.some((value, index) => index > 0 && value !== indices[index - 1] + 1)) {
    throw new Error("One-tick sample indices must be contiguous");
  }
  if (indices[indices.length - 1] + 1 !== 24) {
    throw new Error("The final available quote must be included as a target");
  }
});

Deno.test("one-tick sample alignment handles short histories and rejects invalid inputs", () => {
  if (buildOneTickSampleIndices(20, 20, 1).length !== 0) {
    throw new Error("History without a forward target must produce no samples");
  }
  if (buildOneTickSampleIndices(22, 20, 1).length !== 1) {
    throw new Error("Exactly one available forward target must produce one sample");
  }
  let rejected = false;
  try {
    buildOneTickSampleIndices(20, 0, 1);
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Invalid lookback must be rejected");
});
