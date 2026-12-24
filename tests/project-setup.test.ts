import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("project setup", () => {
  it("keeps migrating and generating as separate scripts", () => {
    const { scripts } = JSON.parse(read("package.json"));

    expect(scripts["db:migrate"]).toBe("prisma migrate dev");
    expect(scripts["db:generate"]).toBe("prisma generate");
  });

  it("checks database health over TCP", () => {
    expect(read("docker-compose.yml")).toContain("pg_isready -h 127.0.0.1 ");
  });
});
