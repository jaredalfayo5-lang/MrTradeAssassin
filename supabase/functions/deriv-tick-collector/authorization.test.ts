import { extractCollectorBearerToken } from "./authorization";

describe("collector bearer authorization parsing", () => {
  it("extracts a token from the scheduled Bearer header", () => {
    expect(extractCollectorBearerToken("Bearer cron-secret-123")).toBe("cron-secret-123");
  });

  it("accepts case-insensitive scheme and trims surrounding whitespace", () => {
    expect(extractCollectorBearerToken("  bEaReR   cron-secret-123  ")).toBe("cron-secret-123");
  });

  it("rejects missing, blank, or non-Bearer authorization values", () => {
    expect(extractCollectorBearerToken(null)).toBe("");
    expect(extractCollectorBearerToken("")).toBe("");
    expect(extractCollectorBearerToken("   ")).toBe("");
    expect(extractCollectorBearerToken("cron-secret-123")).toBe("");
  });
});
