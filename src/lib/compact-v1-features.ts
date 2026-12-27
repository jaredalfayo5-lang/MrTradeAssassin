// Canonical implementation lives beside the Supabase trainer so both Deno and
// the browser import the exact same 76-feature compact-v1 calculation.
export {
  COMPACT_V1_FEATURE_COUNT,
  buildCompactV1Features,
} from "../../supabase/functions/deriv-model-trainer/compact-v1-features.ts";
