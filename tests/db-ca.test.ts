// db-ca.pem, which is committed: the certificate of the database at Tarout.
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const text = readFileSync(new URL("../db-ca.pem", import.meta.url), "utf8");

describe("db-ca.pem", () => {
  it("holds one certificate and nothing else, so no private key", () => {
    expect(text.trim()).toMatch(
      /^-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----$/,
    );
    expect(text.match(/-----BEGIN /g)).toHaveLength(1);
    expect(text).not.toContain("PRIVATE KEY");
  });

  it("is for db.tarout.app, signs itself and has not expired", () => {
    const certificate = new X509Certificate(text);

    expect(certificate.checkHost("db.tarout.app")).toBe("db.tarout.app");
    expect(certificate.subjectAltName).toBe("DNS:db.tarout.app");
    expect(certificate.ca).toBe(true);
    expect(certificate.verify(certificate.publicKey)).toBe(true);
    expect(Date.parse(certificate.validFrom)).toBeLessThan(Date.now());
    expect(Date.parse(certificate.validTo)).toBeGreaterThan(Date.now());
  });
});
