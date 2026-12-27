/**
 * Parse the scheduled collector's Authorization header.
 * Accept exactly one RFC 6750-style Bearer credential with no embedded
 * whitespace or trailing material; never pass a scheme or suffix to the RPC.
 */
export function extractCollectorBearerToken(authorization: string | null): string {
  if (!authorization) return "";
  const match = /^Bearer[\t ]+([A-Za-z0-9._~+/-]+=*)[\t ]*$/i.exec(authorization.trim());
  return match?.[1] || "";
}
