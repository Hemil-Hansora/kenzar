import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies `X-Hub-Signature-256` against the raw request bytes
 * (docs/GITHUB_INTEGRATION.md §4). Constant-time comparison; any mismatch in
 * shape, length, or value is a rejection. Never parse JSON before this runs.
 */
export function verifyGithubSignature(
  rawBody: Buffer,
  signatureHeader: string,
  secret: string,
): boolean {
  const expected = signatureHeader.match(/^sha256=([0-9a-f]{64})$/)?.[1];
  if (!expected) {
    return false;
  }

  const computed = createHmac("sha256", secret).update(rawBody).digest("hex");

  const expectedBuf = Buffer.from(expected, "hex");
  const computedBuf = Buffer.from(computed, "hex");
  // Lengths are both 32 bytes by construction, but guard anyway: the inputs
  // are external and timingSafeEqual throws on length mismatch.
  if (expectedBuf.length !== computedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, computedBuf);
}
