import { execSync } from "node:child_process";

import { emptyTestDatabase } from "./tests/reset-test-database";

// Brings the test database up to date and empties it before the tests run.
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;

  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
  await emptyTestDatabase();
}
