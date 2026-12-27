/**
 * Parse the scheduled collector's Authorization header.
 * Only an explicit Bearer scheme is accepted; the returned value is the token.
 */
export function extractCollectorBearerToken(authorization: string | null): string {
  if (!authorization) return "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim() || "";
}
