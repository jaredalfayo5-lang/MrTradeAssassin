import { buildOneTickSampleIndices } from "./sample-alignment";

describe("buildOneTickSampleIndices", () => {
  it("keeps contiguous one-tick samples and includes the final eligible target", () => {
    const epochs = Array.from({ length: 25 }, (_, index) => 1_800_000_000 + index);
    const result = buildOneTickSampleIndices(epochs, 20, 1);
    expect(result.indices).toEqual([20, 21, 22, 23]);
    expect(result.expectedIntervalSeconds).toBe(1);
    expect(result.maximumGapSeconds).toBe(3);
  });

  it("excludes feature/target windows that cross a collection outage", () => {
    const epochs = Array.from({ length: 25 }, (_, index) => 1_800_000_000 + index);
    for (let index = 13; index < epochs.length; index++) epochs[index] += 10_000;

    const result = buildOneTickSampleIndices(epochs, 3, 1);
    expect(result.indices).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(result.skippedGapWindows).toBe(4);
  });

  it("handles short histories and rejects invalid timestamps", () => {
    expect(buildOneTickSampleIndices([], 20, 1).indices).toEqual([]);
    expect(buildOneTickSampleIndices([1_800_000_000, 1_800_000_001], 1, 1).indices).toEqual([]);
    expect(() => buildOneTickSampleIndices([1_800_000_001, 1_800_000_000], 1, 1)).toThrow(
      "epochs must be strictly increasing with no duplicates"
    );
  });

  it("rejects invalid lookback and horizon values", () => {
    expect(() => buildOneTickSampleIndices([1_800_000_000], 0, 1)).toThrow(
      "lookback must be a positive integer"
    );
    expect(() => buildOneTickSampleIndices([1_800_000_000], 1, 0)).toThrow(
      "horizon must be a positive integer"
    );
  });
});
