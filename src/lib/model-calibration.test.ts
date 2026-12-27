import { isValidCalibrationTemperature, resolveCalibrationTemperature } from "./model-calibration.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

registerTest("accepts trainer calibration candidates and legacy missing temperature", () => {
  for (const value of [0.65, 0.8, 1, 1.25, 1.5, 2, 2.5]) {
    assert(isValidCalibrationTemperature(value), "trainer temperature should pass: " + value);
    assert(resolveCalibrationTemperature(value) === value, "temperature should remain unchanged");
  }
  assert(isValidCalibrationTemperature(undefined), "missing legacy temperature should pass");
  assert(resolveCalibrationTemperature(undefined) === 1, "missing temperature defaults to one");
});

registerTest("rejects malformed and out-of-range calibration temperatures", () => {
  for (const value of [null, NaN, Infinity, -Infinity, 0, -1, 0.49, 3.01, "1", true]) {
    assert(!isValidCalibrationTemperature(value), "invalid temperature should fail: " + String(value));
    assert(resolveCalibrationTemperature(value) === null, "invalid temperature must not be used");
  }
  assert(resolveCalibrationTemperature(NaN) === null, "NaN must fail closed");
});
