import { Client } from "pg";

/** Host, port and name: two spellings of one database give the same answer. */
function identity(url: string) {
  const { hostname, port, pathname } = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]", ""].includes(hostname);
  return `${local ? "local" : hostname.toLowerCase()}:${port || 5432}${decodeURIComponent(pathname)}`;
}

/** The only database that may be emptied, or an error. */
export function databaseToEmpty(env: Record<string, string | undefined> = process.env): string {
  const url = env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set. See README.md.");
  if (env.DATABASE_URL && identity(env.DATABASE_URL) === identity(url)) {
    throw new Error("Refusing to empty the database: TEST_DATABASE_URL is the same as DATABASE_URL.");
  }
  return url;
}

/**
 * Empties every table of the TEST database, so that rows of earlier runs cannot
 * disturb a run. It takes no address: only TEST_DATABASE_URL can be emptied.
 */
export async function emptyTestDatabase() {
  const client = new Client({ connectionString: databaseToEmpty() });
  await client.connect();
  try {
    const { rows } = await client.query<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
       WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    );
    if (rows.length) await client.query(`TRUNCATE ${rows.map((r) => r.name).join(", ")} CASCADE`);
  } finally {
    await client.end();
  }
}
