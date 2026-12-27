// Canonical calibration validation shared by browser and Supabase Edge Functions.
export {
  isValidCalibrationTemperature,
  resolveCalibrationTemperature,
} from "../../supabase/functions/shared/model-calibration.ts";
