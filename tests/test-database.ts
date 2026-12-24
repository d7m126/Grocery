/** The test database address. Fails loudly so database tests never skip. */
export function requireTestDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      "TEST_DATABASE_URL is not set, so this database test cannot run. See README.md.",
    );
  }
  return url;
}

/** Disconnects and forgets the shared client kept on globalThis. */
export async function resetSharedClient(): Promise<void> {
  const shared = globalThis as { prisma?: { $disconnect(): Promise<void> } };
  const client = shared.prisma;
  delete shared.prisma;
  await client?.$disconnect();
}
