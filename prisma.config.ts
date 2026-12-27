import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma does not read .env by itself. Variables that are already set win.
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

// Prisma's own message for this does not name the setting.
if (!process.env.DATABASE_URL && process.argv.includes("migrate")) {
  console.error("DATABASE_URL is not set, so the database cannot be prepared. See README.md.");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  // `prisma generate` (and so `npm run build`) must work without DATABASE_URL.
  datasource: process.env.DATABASE_URL
    ? { url: process.env.DATABASE_URL }
    : undefined,
});
