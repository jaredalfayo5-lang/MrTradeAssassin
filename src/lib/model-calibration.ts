/**
 * Calibration temperatures are trained from a bounded, explicit candidate set.
 * Reject malformed persisted values rather than allowing NaN to poison softmax.
 * Missing values retain the historical uncalibrated default of 1.
 */
export function isValidCalibrationTemperature(value: unknown): value is number | undefined {
  return value === undefined ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0.5 && value <= 3);
}

export function resolveCalibrationTemperature(value: unknown): number | null {
  if (!isValidCalibrationTemperature(value)) return null;
  return value === undefined ? 1 : value;
}
