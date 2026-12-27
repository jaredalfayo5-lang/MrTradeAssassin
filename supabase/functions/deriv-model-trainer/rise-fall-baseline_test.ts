import { compareRiseFallBaselinesWithTies } from "./rise-fall-baseline.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}
function close(actual: number, expected: number, message: string) {
  assert(Math.abs(actual - expected) < 1e-10, message + ": expected " + expected + ", got " + actual);
}

registerTest("Rise/Fall Markov baseline retains unchanged ticks as a third state", () => {
  const result = compareRiseFallBaselinesWithTies(
    [1, 2, 3, 4, 5, 6],
    [100, 101, 101, 100, 100, 101],
    0,
    [4],
    3,
  );
  assert(result.markovTransition.count === 1, "only the non-tie target is scored");
  // The previous state is tie. Its observed transition is tie -> down.
  // Laplace smoothing gives conditional P(down | non-tie)=2/3.
  close(result.markovTransition.brier, 4 / 9, "tie-state conditional Brier score");
  close(result.markovTransition.logLoss, Math.log(3), "tie-state conditional log loss");
  assert(result.markovTransition.accuracy === 0, "the tie-aware Markov forecast predicts down");
});

registerTest("Rise/Fall baseline resets its transition and rolling histories across collection gaps", () => {
  const result = compareRiseFallBaselinesWithTies(
    [1, 2, 3, 4, 5, 100, 101],
    [100, 101, 101, 100, 100, 101, 102],
    0,
    [5],
    3,
  );
  close(result.markovTransition.brier, 0.25, "post-gap Markov fallback Brier score");
  close(result.rollingFrequency.brier, 0.25, "post-gap rolling fallback Brier score");
  close(result.markovTransition.logLoss, Math.log(2), "post-gap Markov fallback log loss");
});

registerTest("Rise/Fall test forecasts do not inspect outcomes after their target tick", () => {
  const epochs = [1, 2, 3, 4, 5, 6, 7];
  const first = compareRiseFallBaselinesWithTies(epochs, [100, 101, 101, 100, 100, 101, 102], 0, [4], 3);
  const changedFuture = compareRiseFallBaselinesWithTies(epochs, [100, 101, 101, 100, 100, 101, 98], 0, [4], 3);
  close(first.markovTransition.brier, changedFuture.markovTransition.brier, "Markov forecast is independent of future ticks");
  close(first.rollingFrequency.logLoss, changedFuture.rollingFrequency.logLoss, "rolling forecast is independent of future ticks");
});


registerTest("Rise/Fall fold baselines exclude observations before the training partition", () => {
  const epochs = [1, 2, 3, 4, 5, 6, 7];
  const original = compareRiseFallBaselinesWithTies(epochs, [100, 101, 101, 100, 100, 101, 102], 2, [4], 3);
  const changedPrefix = compareRiseFallBaselinesWithTies(epochs, [900, 800, 101, 100, 100, 101, 102], 2, [4], 3);
  close(original.markovTransition.brier, changedPrefix.markovTransition.brier, "Markov history begins at the fold training boundary");
  close(original.rollingFrequency.logLoss, changedPrefix.rollingFrequency.logLoss, "rolling history begins at the fold training boundary");
});

registerTest("Rise/Fall tie-aware baseline rejects tie targets and invalid chronology", () => {
  let rejectedTie = false, rejectedEpochs = false;
  try { compareRiseFallBaselinesWithTies([1, 2, 3], [100, 100, 101], 0, [0], 3); } catch { rejectedTie = true; }
  try { compareRiseFallBaselinesWithTies([1, 3, 2], [100, 101, 102], 0, [1], 3); } catch { rejectedEpochs = true; }
  assert(rejectedTie, "tie targets cannot enter binary Rise/Fall scoring");
  assert(rejectedEpochs, "non-monotonic epochs must be rejected");
});
