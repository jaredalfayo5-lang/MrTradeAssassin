import {
  buildDigitTransitionV1Features,
  DIGIT_TRANSITION_V1_FEATURE_COUNT,
} from "./digit-transition-v1.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const makeWindow = (digits: number[]) => digits.map(digit => 100 + digit / 100);

registerTest("digit-transition challenger preserves compact-v1 prefix and adds exactly 100 features", () => {
  const window = makeWindow(Array.from({ length: 21 }, (_, index) => index % 10));
  const features = buildDigitTransitionV1Features(window, 2);
  assert(features.length === DIGIT_TRANSITION_V1_FEATURE_COUNT, "unexpected challenger feature count");
  assert(features.slice(0, 76).every(Number.isFinite), "compact-v1 prefix must remain finite");
});

registerTest("each source-digit transition row is a normalized probability distribution", () => {
  const window = makeWindow([1, 2, 1, 2, 1, 3, 1, 2, 1, 3, 1, 2, 1, 4, 1, 2, 1, 3, 1, 2, 1]);
  const features = buildDigitTransitionV1Features(window, 2);
  const transitionFeatures = features.slice(76);
  for (let source = 0; source < 10; source++) {
    const row = transitionFeatures.slice(source * 10, source * 10 + 10);
    const total = row.reduce((sum, value) => sum + value, 0);
    assert(Math.abs(total - 1) < 1e-12, "transition row " + source + " must sum to one");
  }
});

registerTest("unobserved source digits receive a neutral uniform prior", () => {
  const window = makeWindow(Array(21).fill(7));
  const features = buildDigitTransitionV1Features(window, 2);
  const row = features.slice(76, 86);
  assert(row.every(value => Math.abs(value - 0.1) < 1e-12), "unobserved states must remain uniform");
});

registerTest("challenger rejects malformed windows and unsupported precision", () => {
  let shortRejected = false;
  try { buildDigitTransitionV1Features([100, 101], 2); } catch { shortRejected = true; }
  assert(shortRejected, "short windows must be rejected");

  let precisionRejected = false;
  try { buildDigitTransitionV1Features(makeWindow(Array(21).fill(1)), 11); } catch { precisionRejected = true; }
  assert(precisionRejected, "unsupported precision must be rejected");

  let valueRejected = false;
  try { buildDigitTransitionV1Features(makeWindow(Array(21).fill(1)).map((value, index) => index ? value : Number.NaN), 2); } catch { valueRejected = true; }
  assert(valueRejected, "non-finite quotes must be rejected");
});
