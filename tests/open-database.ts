// A database of its own for open mode tests: the hourly limit for new accounts
// counts every user, and other tests make many.
import { execSync } from "node:child_process";
import { Client } from "pg";

/** TEST_DATABASE_URL with another database name on the same server. */
export function openDatabaseUrl(suffix: "open_unit" | "open_e2e") {
  const test = process.env.TEST_DATABASE_URL;
  if (!test) throw new Error("TEST_DATABASE_URL is not set. See README.md.");
  const url = new URL(test);
  url.pathname = `${url.pathname}_${suffix}`;
  return url.toString();
}

/** Creates the database if needed and brings it up to date. */
export function migrate(url: string) {
  execSync("npx prisma migrate deploy", {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: url },
  });
}

export async function run(url: string, sql: string, values: unknown[] = []) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql, values)).rows;
  } finally {
    await client.end();
  }
}

/** Every other table hangs off these. */
export const empty = (url: string) =>
  run(url, 'TRUNCATE "User", "Household", "SignInCode" CASCADE');
