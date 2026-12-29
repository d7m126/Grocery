import { empty, openDatabaseUrl } from "../tests/open-database";
import { emptyTestDatabase } from "../tests/reset-test-database";

// Runs once, after the servers have migrated the databases and before any test.
export default async function setup() {
  await emptyTestDatabase();
  await empty(openDatabaseUrl("open_e2e"));
}
