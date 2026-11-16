import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyGithubSignature } from "./verify-signature";

const SECRET = "webhook-secret-for-tests";

function sign(body: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

describe("verifyGithubSignature", () => {
  const body = Buffer.from(JSON.stringify({ action: "opened" }));

  it("accepts a valid signature", () => {
    expect(verifyGithubSignature(body, sign(body.toString()), SECRET)).toBe(true);
  });

  it("rejects a tampered body", () => {
    const other = Buffer.from(JSON.stringify({ action: "closed" }));
    expect(verifyGithubSignature(other, sign(body.toString()), SECRET)).toBe(false);
  });

  it("rejects a signature made with a different secret", () => {
    expect(verifyGithubSignature(body, sign(body.toString(), "wrong-secret"), SECRET)).toBe(false);
  });

  it("rejects malformed header shapes", () => {
    expect(verifyGithubSignature(body, "", SECRET)).toBe(false);
    expect(verifyGithubSignature(body, "sha1=deadbeef", SECRET)).toBe(false);
    expect(verifyGithubSignature(body, "sha256=zzzz", SECRET)).toBe(false);
    expect(verifyGithubSignature(body, `sha256=${"a".repeat(63)}`, SECRET)).toBe(false);
  });
});
