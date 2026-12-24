import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma does not read .env by itself. Variables that are already set win.
if (existsSync(".env")) {
  process.loadEnvFile(".env");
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
