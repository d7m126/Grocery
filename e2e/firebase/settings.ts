// The second server of the e2e tests, in Firebase mode, and the throwaway keys
// that stand in for Google's. Imported by playwright.config.ts and the tests.
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const port = 3101;
export const firebaseURL = `http://localhost:${port}`;
/** The same, with sign-in by SMS off. */
export const smsOffPort = 3102;
export const smsOffURL = `http://localhost:${smsOffPort}`;
export const projectId = "demo-grocery";
export const kid = "e2e-key";

// Made anew for each run, and never written to disk. The config is loaded first
// by the runner; its workers inherit these and so use the same ones.
if (!process.env.E2E_FIREBASE_PRIVATE_KEY) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.E2E_FIREBASE_PRIVATE_KEY = JSON.stringify(privateKey.export({ format: "jwk" }));
  process.env.E2E_FIREBASE_PUBLIC_KEY = JSON.stringify({
    ...publicKey.export({ format: "jwk" }),
    kid,
    alg: "RS256",
    use: "sig",
  });
}
/** What the Firebase mode server prints, for the tests to read. */
if (!process.env.E2E_FIREBASE_LOG) {
  const log = join(tmpdir(), `grocery-e2e-${randomUUID()}.log`);
  process.env.E2E_FIREBASE_LOG = log;
  // Only the runner gets here, and it ends after the servers have been stopped.
  process.on("exit", () => rmSync(log, { force: true }));
}

/** Only for the server process: see server-stub.mjs. */
export const stubOptions = () =>
  `--import ${pathToFileURL(resolve("e2e/firebase/server-stub.mjs")).href}`;
