// The migration for Google sign-in, on a database that already has phone
// accounts: made in a schema of its own inside the test database.
import { readdirSync, readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { requireTestDatabaseUrl } from "./test-database";

const MIGRATION = "20261227090000_google_sign_in";
const schema = `migration_${crypto.randomUUID().replaceAll("-", "")}`;
const sqlOf = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8");

let client: Client;
let before: unknown[];
const userId = crypto.randomUUID();
const unnamed = crypto.randomUUID();

const users = () =>
  client.query(`SELECT * FROM "User" ORDER BY phone`).then((result) => result.rows);
const insert = (phone: string | null, email: string | null, googleId: string | null = null) =>
  client.query(`INSERT INTO "User" (id, phone, email, "googleId") VALUES ($1, $2, $3, $4)`, [
    crypto.randomUUID(),
    phone,
    email,
    googleId,
  ]);

beforeAll(async () => {
  client = new Client({ connectionString: requireTestDatabaseUrl() });
  await client.connect();
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`SET search_path TO ${schema}`);
  const earlier = readdirSync("prisma/migrations")
    .filter((name) => /^\d/.test(name) && name < MIGRATION)
    .sort();
  for (const name of earlier) await client.query(sqlOf(name));
  await client.query(
    `INSERT INTO "User" (id, phone, name) VALUES ($1, '+966500000001', 'Sara'), ($2, '+966500000002', NULL)`,
    [userId, unnamed],
  );
  await client.query(
    `INSERT INTO "Session" ("tokenHash", "userId", "expiresAt") VALUES ('hash', $1, now() + interval '1 day')`,
    [userId],
  );
  before = await users();
  await client.query(sqlOf(MIGRATION));
});

afterAll(async () => {
  await client.query(`DROP SCHEMA ${schema} CASCADE`);
  await client.end();
});

describe("the Google sign-in migration", () => {
  it("leaves the phone accounts and their sessions as they were", async () => {
    expect(await users()).toEqual(
      (before as object[]).map((row) => ({ ...row, email: null, googleId: null })),
    );
    const sessions = await client.query(`SELECT "userId" FROM "Session"`);
    expect(sessions.rows).toEqual([{ userId }]);
  });

  it("still allows one account per number", async () => {
    await expect(insert("+966500000001", null)).rejects.toThrow("User_phone_key");
  });

  it("allows many accounts without a number, each with its own email and Google ID", async () => {
    await insert(null, "one@example.com", "g1");
    await insert(null, "two@example.com", "g2");
    await expect(insert(null, "one@example.com", "g3")).rejects.toThrow("User_email_key");
    await expect(insert(null, "three@example.com", "g1")).rejects.toThrow("User_googleId_key");
  });

  it("refuses an account with neither a number nor an email", async () => {
    await expect(insert(null, null, "g9")).rejects.toThrow("User_phone_or_email");
    await expect(client.query(`UPDATE "User" SET phone = NULL WHERE id = $1`, [userId])).rejects.toThrow(
      "User_phone_or_email",
    );
  });
});
