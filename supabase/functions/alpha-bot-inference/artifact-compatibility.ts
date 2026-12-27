export type RuntimeFeatureSchema = {
  features?: number;
  feature_version?: string;
  horizon?: number;
  decimals?: number;
  pip_size?: number;
};

export function isRuntimeFeatureSchemaCompatible(
  schema: RuntimeFeatureSchema | null | undefined,
  expectedDecimals: number,
  expectedPipSize: number,
): boolean {
  if (!schema || !Number.isInteger(expectedDecimals) || expectedDecimals < 0 || expectedDecimals > 10 ||
      !Number.isFinite(expectedPipSize) || expectedPipSize <= 0) return false;
  if (schema.features !== 76 || schema.feature_version !== "compact-v1" ||
      schema.horizon !== 1 || schema.decimals !== expectedDecimals) return false;
  const trainedPipSize = Number(schema.pip_size);
  return Number.isFinite(trainedPipSize) && trainedPipSize > 0 &&
    Math.abs(trainedPipSize - expectedPipSize) <= Math.max(1e-12, expectedPipSize * 1e-8);
}
