import { extractCollectorBearerToken } from "./authorization";

describe("collector bearer authorization parsing", () => {
  it("extracts a token from the scheduled Bearer header", () => {
    expect(extractCollectorBearerToken("Bearer cron-secret-123")).toBe("cron-secret-123");
  });

  it("accepts case-insensitive scheme and trims surrounding whitespace", () => {
    expect(extractCollectorBearerToken("  bEaReR   cron_secret.123+/=  ")).toBe("cron_secret.123+/=");
  });

  it("rejects missing, blank, or non-Bearer authorization values", () => {
    expect(extractCollectorBearerToken(null)).toBe("");
    expect(extractCollectorBearerToken("")).toBe("");
    expect(extractCollectorBearerToken("   ")).toBe("");
    expect(extractCollectorBearerToken("cron-secret-123")).toBe("");
    expect(extractCollectorBearerToken("Basic cron-secret-123")).toBe("");
  });

  it("rejects embedded whitespace and trailing authorization material", () => {
    expect(extractCollectorBearerToken("Bearer token extra")).toBe("");
    expect(extractCollectorBearerToken("Bearer token\textra")).toBe("");
    expect(extractCollectorBearerToken("Bearer token!")).toBe("");
  });
});
