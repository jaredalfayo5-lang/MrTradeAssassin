import { validateContiguousTickWindow } from "./tick-window-validation.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

registerTest("accepts contiguous one-second synthetic tick history", () => {
  const result = validateContiguousTickWindow(Array.from({ length: 21 }, (_, i) => 1000 + i), 21);
  assert(result.valid && result.expectedIntervalSeconds === 1, "regular one-second ticks should pass");
});

registerTest("accepts contiguous two-second synthetic tick history", () => {
  const result = validateContiguousTickWindow(Array.from({ length: 21 }, (_, i) => 1000 + i * 2), 21);
  assert(result.valid && result.expectedIntervalSeconds === 2, "regular two-second ticks should pass");
});

registerTest("rejects a collection outage inside the requested inference window", () => {
  const epochs = Array.from({ length: 21 }, (_, i) => 1000 + i);
  epochs[10] += 100;
  for (let i = 11; i < epochs.length; i++) epochs[i] += 100;
  const result = validateContiguousTickWindow(epochs, 21);
  assert(!result.valid && result.reason === "collection_gap", "outage must invalidate inference window");
});

registerTest("rejects duplicate or out-of-order timestamps", () => {
  const duplicate = Array.from({ length: 21 }, (_, i) => 1000 + i);
  duplicate[10] = duplicate[9];
  const result = validateContiguousTickWindow(duplicate, 21);
  assert(!result.valid && result.reason === "non_increasing_epoch", "duplicate epochs must be rejected");
});

registerTest("rejects invalid timestamps and short histories", () => {
  const invalid = Array.from({ length: 21 }, (_, i) => 1000 + i);
  invalid[5] = Number.NaN;
  assert(validateContiguousTickWindow(invalid, 21).reason === "invalid_epoch", "NaN epoch must fail");
  assert(validateContiguousTickWindow([1, 2], 21).reason === "insufficient_ticks", "short history must fail");
});
