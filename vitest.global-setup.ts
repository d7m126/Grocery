import { execSync } from "node:child_process";

// Brings the test database up to date before the tests run.
export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;

  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
}
