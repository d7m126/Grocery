import { describe, expect, it } from "vitest";

import { databaseToEmpty } from "./reset-test-database";

const dev = "postgresql://grocery:grocery@127.0.0.1:5432/grocery";
const test = "postgresql://grocery:grocery@127.0.0.1:5432/grocery_test";

describe("emptying the test database", () => {
  it("is only ever done to TEST_DATABASE_URL", () => {
    expect(databaseToEmpty({ DATABASE_URL: dev, TEST_DATABASE_URL: test })).toBe(test);
    expect(databaseToEmpty({ TEST_DATABASE_URL: test })).toBe(test);
    for (const url of [undefined, ""]) {
      expect(() => databaseToEmpty({ DATABASE_URL: dev, TEST_DATABASE_URL: url })).toThrow("not set");
    }
  });

  it.each([
    ["the same address", dev],
    ["another spelling of the host", "postgres://grocery:grocery@localhost:5432/grocery"],
    ["another user and no port", "postgresql://other@127.0.0.1/grocery?sslmode=disable"],
  ])("is refused when it is the development database: %s", (_what, url) => {
    expect(() => databaseToEmpty({ DATABASE_URL: dev, TEST_DATABASE_URL: url })).toThrow("Refusing");
  });
});
