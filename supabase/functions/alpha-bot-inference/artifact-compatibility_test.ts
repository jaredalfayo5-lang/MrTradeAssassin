import { isRuntimeFeatureSchemaCompatible } from "./artifact-compatibility.ts";

const registerTest = (name: string, run: () => void) => {
  const denoTest = (globalThis as any).Deno?.test;
  if (typeof denoTest === "function") denoTest(name, run);
  else (globalThis as any).it(name, run);
};
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}
const schema = () => ({ features: 76, feature_version: "compact-v1", horizon: 1, decimals: 2, pip_size: 0.01 });

registerTest("accepts matching feature schema, quote precision and pip size", () => {
  assert(isRuntimeFeatureSchemaCompatible(schema(), 2, 0.01), "matching trained/runtime metadata should pass");
});

registerTest("rejects a different feature count, version or horizon", () => {
  assert(!isRuntimeFeatureSchemaCompatible({ ...schema(), features: 75 }, 2, 0.01), "wrong feature count");
  assert(!isRuntimeFeatureSchemaCompatible({ ...schema(), feature_version: "other" }, 2, 0.01), "wrong feature version");
  assert(!isRuntimeFeatureSchemaCompatible({ ...schema(), horizon: 2 }, 2, 0.01), "wrong forecast horizon");
});

registerTest("rejects mismatched quote precision and pip size", () => {
  assert(!isRuntimeFeatureSchemaCompatible(schema(), 3, 0.001), "wrong decimal precision");
  assert(!isRuntimeFeatureSchemaCompatible({ ...schema(), pip_size: 0.001 }, 2, 0.01), "wrong pip size");
});

registerTest("rejects missing and invalid market metadata", () => {
  assert(!isRuntimeFeatureSchemaCompatible(undefined, 2, 0.01), "missing schema");
  assert(!isRuntimeFeatureSchemaCompatible(schema(), 2, Number.NaN), "invalid runtime pip size");
  assert(!isRuntimeFeatureSchemaCompatible({ ...schema(), pip_size: 0 }, 2, 0.01), "invalid trained pip size");
});
