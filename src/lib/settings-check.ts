// Says in the server log, at start-up, which settings are missing or wrong.
// Only names are printed, never values. It does not stop the server.
import {
  databasePoolMax,
  databaseTlsName,
  firebaseWebConfig,
  getAuthSecret,
  sendLimits,
  signInMode,
  trustedProxyHops,
} from "@/auth/config";

export function checkSettings() {
  let tlsName: string | null = null;
  try {
    tlsName = databaseTlsName();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
  checkDatabaseUrl(tlsName !== null);

  // These say so themselves when a value is wrong.
  databasePoolMax();
  trustedProxyHops();
  const mode = signInMode();
  if (mode === "firebase") firebaseWebConfig();
  if (mode === "code") checkCodeSettings();
  if (mode === "open") {
    console.warn(
      "WARNING: SIGN_IN_MODE=open lets anyone sign in as anyone, with only a phone number. It is for testing: never use it with real people's data. See README.md.",
    );
  }
}

function checkDatabaseUrl(tlsNameSet: boolean) {
  const value = process.env.DATABASE_URL;
  if (!value) {
    console.error("DATABASE_URL is not set. Nothing can be saved or read. See README.md.");
    return;
  }
  // "user:password@/db?host=/socket" has no host, which URL does not accept.
  const address = value.replace("@/", "@localhost/");
  const url = URL.canParse(address) ? new URL(address) : null;
  if (url?.protocol !== "postgresql:" && url?.protocol !== "postgres:") {
    console.error("DATABASE_URL is not a PostgreSQL address. See README.md.");
    return;
  }

  // Without sslmode there is no warning: inside one network that can be right.
  const mode = url.searchParams.get("sslmode");
  const unchecked =
    mode === "no-verify" ||
    // As libpq reads them, unless a certificate authority is named.
    (url.searchParams.get("uselibpqcompat") === "true" &&
      (mode === "require" || mode === "prefer") &&
      !url.searchParams.get("sslrootcert"));
  // With DATABASE_TLS_NAME the app does not use sslmode; the migration command does.
  const only = tlsNameSet
    ? " This applies only to the migration command, as DATABASE_TLS_NAME is set."
    : "";
  if (mode === "disable") {
    console.warn(
      `DATABASE_URL has sslmode=disable: the connection to the database is not encrypted.${only} See README.md.`,
    );
  } else if (unchecked) {
    console.warn(
      `DATABASE_URL has sslmode=${mode}, with which the database's certificate is not checked.${only} See README.md.`,
    );
  }
}

function checkCodeSettings() {
  sendLimits();
  try {
    getAuthSecret();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
  if (process.env.SMS_PROVIDER === "console") {
    console.warn(
      "WARNING: SMS_PROVIDER=console writes sign-in codes to this log, so anyone who can read it can sign in as anyone. Never use it on a real server. See README.md.",
    );
  } else {
    console.error("SMS_PROVIDER is not set to a way of sending codes, so nobody can sign in. See README.md.");
  }
}
