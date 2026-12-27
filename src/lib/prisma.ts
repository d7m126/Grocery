import { PrismaPg } from "@prisma/adapter-pg";

import { databasePoolMax } from "@/auth/config";
import { PrismaClient } from "@/generated/prisma/client";

// Kept on globalThis so that hot reload in development reuses one client.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * The shared database client. It is created on first use, so importing this
 * module (for example during `next build`) does not need DATABASE_URL.
 */
export function getPrisma(): PrismaClient {
  if (!globalForPrisma.prisma) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set");
    }

    const adapter = new PrismaPg({
      connectionString,
      max: databasePoolMax(),
      // Without these, an unreachable database can make requests hang.
      connectionTimeoutMillis: 5_000,
      query_timeout: 10_000,
    });
    globalForPrisma.prisma = new PrismaClient({ adapter });
  }

  return globalForPrisma.prisma;
}
