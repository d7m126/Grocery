import { emptyTestDatabase } from "../tests/reset-test-database";

// Runs once, after the server has migrated the database and before any test.
export default emptyTestDatabase;
