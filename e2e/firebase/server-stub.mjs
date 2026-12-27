// Loaded only into the e2e tests' Firebase mode server, with `node --import`.
// Serves the tests' own public key where Google's keys would be, refuses other
// connections that leave this computer through fetch or a TCP socket, and copies
// what the server prints into a file that the tests read.
import { appendFileSync } from "node:fs";
import net from "node:net";

const log = process.env.E2E_FIREBASE_LOG;
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    if (log) appendFileSync(log, chunk);
    return write(chunk, ...rest);
  };
}

const local = new Set(["localhost", "127.0.0.1", "::1"]);
const refuse = (host) => {
  process.stderr.write(`E2E_UNEXPECTED_OUTBOUND ${host}\n`);
  return new Error(`e2e: no connection to ${host} may be made`);
};

const KEYS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input?.url ?? input));
  if (url.href === KEYS_URL) {
    return Response.json({ keys: [JSON.parse(process.env.E2E_FIREBASE_PUBLIC_KEY)] });
  }
  if (!local.has(url.hostname)) throw refuse(url.hostname);
  return realFetch(input, init);
};

// For whatever does not go through fetch.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host =
    typeof first === "object" ? first?.host : typeof first === "number" ? args[1] : undefined;
  if (typeof host === "string" && !local.has(host)) throw refuse(host);
  return connect.apply(this, args);
};
