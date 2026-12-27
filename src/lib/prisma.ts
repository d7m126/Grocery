import { readFileSync } from "node:fs";
import { checkServerIdentity, type ConnectionOptions } from "node:tls";

import { PrismaPg } from "@prisma/adapter-pg";
import { parse } from "pg-connection-string";

import { databasePoolMax, databaseTlsName } from "@/auth/config";
import { PrismaClient } from "@/generated/prisma/client";

// Kept on globalThis so that hot reload in development reuses one client.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

// The parameters of an address from which `pg` makes its TLS options.
const TLS_PARAMETERS = [
  "ssl",
  "sslmode",
  "sslrootcert",
  "sslcert",
  "sslkey",
  "sslnegotiation",
  "uselibpqcompat",
];

/**
 * Whether `pg` would take TLS options from the address, read with its own
 * parser. Also true for an address that it cannot read.
 */
function replacesTlsOptions(connectionString: string): boolean {
  try {
    const parsed = parse(connectionString);
    return "ssl" in parsed || "sslnegotiation" in parsed;
  } catch {
    // The parser's own message could name a part of the address.
    return true;
  }
}

/**
 * How to reach the database. With DATABASE_TLS_NAME the connection is always
 * encrypted, and the certificate is checked, against that name. `pg` lets the
 * TLS parameters of an address replace the `ssl` option, so they are taken out
 * of the address. The certificate files that they name are still used.
 */
function connection(address: string): { connectionString: string; ssl?: ConnectionOptions } {
  const name = databaseTlsName();
  if (!name) return { connectionString: address };

  // URL, with which `pg` reads the address, ignores tabs and line breaks.
  const [beforeHash] = address.replace(/[\t\r\n]/g, "").trim().split("#");
  const [base, ...query] = beforeHash.split("?");

  const files = new Map<string, string>();
  const kept = query
    .join("?")
    .split("&")
    .filter((part) => {
      const [[key, value] = ["", ""]] = new URLSearchParams(part);
      if (!TLS_PARAMETERS.includes(key)) return true;
      files.set(key, value);
      return false;
    });
  const connectionString = kept.length ? `${base}?${kept.join("&")}` : base;

  // Fail rather than leave a parameter that would replace the options below.
  if (replacesTlsOptions(connectionString)) {
    throw new Error("DATABASE_URL cannot be used with DATABASE_TLS_NAME. See README.md.");
  }

  const read = (key: string) => {
    const path = files.get(key);
    if (!path) return undefined;
    try {
      return readFileSync(path, "utf8");
    } catch {
      // Node's own message would print the path, which is part of the address.
      throw new Error(`The file named by ${key} in DATABASE_URL cannot be read.`);
    }
  };

  return {
    connectionString,
    ssl: {
      ca: read("sslrootcert"),
      cert: read("sslcert"),
      key: read("sslkey"),
      rejectUnauthorized: true,
      checkServerIdentity: (_host, certificate) => checkServerIdentity(name, certificate),
    },
  };
}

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
      ...connection(connectionString),
      max: databasePoolMax(),
      // Without these, an unreachable database can make requests hang.
      connectionTimeoutMillis: 5_000,
      query_timeout: 10_000,
    });
    globalForPrisma.prisma = new PrismaClient({ adapter });
  }

  return globalForPrisma.prisma;
}
