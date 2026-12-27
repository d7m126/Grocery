// DATABASE_TLS_NAME: a database at an address other than the name in its
// certificate. A TLS server in front of the test database stands for it.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { format, inspect, promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { databaseTlsName } from "@/auth/config";

import { requireTestDatabaseUrl, resetSharedClient } from "./test-database";
import { certificates, startServer, type Certificate, type Server } from "./tls-database";

const NAME = "db.example.test";

let store: ReturnType<typeof certificates>;
let right: Certificate; // For NAME, and trusted where the address names it.
let other: Certificate; // For another name.
let forIp: Certificate; // For the address, not for NAME.
let untrusted: Certificate; // For NAME, but from another authority.
const servers: Server[] = [];

beforeAll(() => {
  store = certificates();
  right = store.make(`DNS:${NAME}`);
  other = store.make("DNS:other.example.test");
  forIp = store.make("IP:127.0.0.1,DNS:localhost");
  untrusted = store.make(`DNS:${NAME}`);
}, 60_000);

afterAll(() => store.remove());

beforeEach(() => {
  vi.stubEnv("DATABASE_TLS_NAME", NAME);
});

afterEach(async () => {
  await resetSharedClient();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  vi.restoreAllMocks();
  vi.doUnmock("@prisma/adapter-pg");
  vi.unstubAllEnvs();
});

function database() {
  const url = new URL(requireTestDatabaseUrl());
  return { url, upstream: { host: url.hostname, port: Number(url.port || 5432) } };
}

async function server(certificate?: Certificate, askPassword = false) {
  const started = await startServer({ certificate, upstream: database().upstream, askPassword });
  servers.push(started);
  return started;
}

/** The test database's address, but through `port` on this computer. */
function address(port: number, query = "", host = "127.0.0.1") {
  const { username, password, pathname } = database().url;
  return `postgresql://${username}:${password}@${host}:${port}${pathname}${query && `?${query}`}`;
}

/** An address that asks for TLS and trusts `authority`. */
function trusting(authority: Certificate, port: number, more = "sslmode=require") {
  return address(port, `${more}&sslrootcert=${encodeURIComponent(authority.certPath)}`);
}

async function client(url: string) {
  await resetSharedClient();
  vi.stubEnv("DATABASE_URL", url);
  vi.resetModules();
  const { getPrisma } = await import("@/lib/prisma");
  return getPrisma();
}

async function query(url: string) {
  const prisma = await client(url);
  return prisma.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
}

/** The error of a connection that must fail, with everything inside it. */
async function refusal(url: string) {
  const error = await query(url).then(
    () => expect.fail("the connection was accepted"),
    (reason: unknown) => reason,
  );
  return inspect(error, { depth: 10 });
}

const databaseName = () => database().url.pathname.slice(1);
const NAME_MISMATCH = /altnames|ERR_TLS_CERT_ALTNAME_INVALID/i;
const UNTRUSTED = /self.signed|unable to verify|DEPTH_ZERO/i;
// What database-tls-child.mjs prints: the refusal must be about the certificate.
const CHILD_NAME_MISMATCH = /^refused: [\s\S]*does not match certificate's altnames/;
const CHILD_UNTRUSTED = /^refused: [\s\S]*self.signed certificate/;

describe("databaseTlsName", () => {
  it.each([undefined, "", "   "])("is null when the setting is %j", (value) => {
    vi.stubEnv("DATABASE_TLS_NAME", value);
    expect(databaseTlsName()).toBeNull();
  });

  it.each(["db.tarout.app", "localhost", "DB-1.Example.COM", "db1"])("accepts %j", (value) => {
    vi.stubEnv("DATABASE_TLS_NAME", `  ${value} `);
    expect(databaseTlsName()).toBe(value);
  });

  const MALFORMED = [
    "127.0.0.1",
    "10.0.0.5",
    "::1",
    "[::1]",
    "db.example.com:5432",
    "https://db.example.com",
    "db.example.com/path",
    "user@db.example.com",
    "db example.com",
    "db..example.com",
    ".example.com",
    "db.example.com.",
    "*.example.com",
    '"db.example.com"',
    "db.example.com\nother",
  ];

  it.each(MALFORMED)("throws for %j, without printing it", (value) => {
    vi.stubEnv("DATABASE_TLS_NAME", value);
    expect(() => databaseTlsName()).toThrow(
      /^DATABASE_TLS_NAME is not a host name\. See README\.md\.$/,
    );
  });

  it.each(["127.0.0.1", "db.example.com:5432"])("with %j nothing connects", async (value) => {
    const fake = await server(right);
    vi.stubEnv("DATABASE_TLS_NAME", value);

    // Also where the address alone would connect.
    for (const url of [trusting(right, fake.port), address(database().upstream.port)]) {
      await expect(query(url)).rejects.toThrow("DATABASE_TLS_NAME is not a host name");
    }
    expect(fake.connections).toBe(0);
    expect(globalThis).not.toHaveProperty("prisma");
  });
});

describe("with DATABASE_TLS_NAME", () => {
  it.each(["127.0.0.1", "localhost"])(
    "connects to %s when the certificate is for the name and trusted",
    async (host) => {
      const fake = await server(right);
      const url = trusting(right, fake.port).replace("@127.0.0.1:", `@${host}:`);

      expect((await query(url))[0].name).toBe(databaseName());
      expect(fake.startups.length).toBeGreaterThan(0);
      expect(fake.plaintext).toEqual([]);
    },
  );

  it.each([
    "",
    "sslmode=require",
    "sslmode=disable",
    "sslmode=no-verify",
    "sslmode=prefer",
    "sslmode=verify-ca",
    "sslmode=verify-full",
    "ssl=0",
    "ssl=false",
    "uselibpqcompat=true&sslmode=require",
    "uselibpqcompat=true&sslmode=disable",
    "ssl%6Dode=disable",
    "sslmode=require&sslmode=disable",
    "sslm\node=disable",
    "sslmode=disable#fragment",
  ])("with %j in the address still uses TLS and checks the certificate", async (part) => {
    const [parameters, hash] = part.split("#");
    const tail = hash ? `#${hash}` : "";

    const good = await server(right);
    expect((await query(trusting(right, good.port, parameters) + tail))[0].name).toBe(
      databaseName(),
    );
    expect(good.plaintext).toEqual([]);

    const wrong = await server(other);
    expect(await refusal(trusting(other, wrong.port, parameters) + tail)).toMatch(NAME_MISMATCH);
    expect(wrong.startups).toEqual([]);

    const stranger = await server(untrusted);
    expect(await refusal(trusting(right, stranger.port, parameters) + tail)).toMatch(UNTRUSTED);
    expect(stranger.startups).toEqual([]);

    const plain = await server();
    await refusal(trusting(right, plain.port, parameters) + tail);
    expect(plain.plaintext).toEqual([]);
  }, 30_000);

  it("refuses a trusted certificate for the address but not for the name", async () => {
    const fake = await server(forIp);

    expect(await refusal(trusting(forIp, fake.port))).toMatch(NAME_MISMATCH);
    expect(fake.startups).toEqual([]);
  });

  // `pg` makes TLS options of its own for sslnegotiation=direct.
  it("checks the name with sslnegotiation=direct in the address", async () => {
    const good = await server(right);
    const url = (authority: Certificate, port: number) =>
      trusting(authority, port, "sslmode=require&sslnegotiation=direct");
    expect((await query(url(right, good.port)))[0].name).toBe(databaseName());
  });

  it("refuses another name with sslnegotiation=direct, even with checks switched off for Node", async () => {
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    const fake = await server(other);

    // Trusted, so that only the name can be what is refused.
    const url = trusting(other, fake.port, "sslmode=require&sslnegotiation=direct");
    expect(await refusal(url)).toMatch(NAME_MISMATCH);
    expect(fake.startups).toEqual([]);
  });

  it("takes sslnegotiation out of the address", async () => {
    const fake = await server(right);

    await query(trusting(right, fake.port, "sslnegotiation=direct"));

    expect(fake.connections).toBeGreaterThan(0);
    expect(fake.direct).toBe(0);
  });

  it.each([
    "postgresql://u:SECRETpassword@127.0.0.1:notaport/db",
    "postgresql://u:SECRETpassword@[bad/db?sslmode=require",
  ])("refuses an address that it cannot check, without printing it (%#)", async (url) => {
    const error = await refusal(url);

    expect(error).toContain("DATABASE_URL cannot be used with DATABASE_TLS_NAME. See README.md.");
    expect(error).not.toContain("SECRET");
    expect(error).not.toContain("127.0.0.1");
    expect(globalThis).not.toHaveProperty("prisma");
  });

  it("checks the certificate even with NODE_TLS_REJECT_UNAUTHORIZED=0", async () => {
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    const fake = await server(untrusted);

    expect(await refusal(address(fake.port, "sslmode=no-verify"))).toMatch(UNTRUSTED);
    expect(fake.startups).toEqual([]);
  });

  it("does not connect to the test database itself, which has no TLS", async () => {
    await refusal(address(database().upstream.port, "sslmode=disable"));
  });

  it("sends nothing to a server that says it has no TLS", async () => {
    const plain = await server();

    await refusal(address(plain.port, "sslmode=require"));
    expect(plain.connections).toBeGreaterThan(0);
    expect(plain.plaintext).toEqual([]);
  });

  it("still sends the client certificate that the address names", async () => {
    const fake = await server(right);
    const own = store.make("DNS:client.example.test");
    const files = new URLSearchParams({ sslcert: own.certPath, sslkey: own.keyPath });

    await query(`${trusting(right, fake.port)}&${files}`);

    expect(fake.clients[0]).toMatch(/^test-\d+$/);
  });

  it.each(["sslrootcert", "sslcert", "sslkey"])(
    "names %s, not the path, when its file cannot be read",
    async (key) => {
      const fake = await server(right);
      const path = `${store.directory}/no-such-SECRETPATH.pem`;

      const error = await refusal(address(fake.port, `${key}=${encodeURIComponent(path)}`));

      expect(error).toContain(`The file named by ${key} in DATABASE_URL cannot be read.`);
      expect(error).not.toContain("SECRETPATH");
      expect(fake.connections).toBe(0);
    },
  );
});

describe("what reaches the server from the address", () => {
  // Percent-encoded, and written as they are where `pg` allows that.
  const PASSWORDS = [
    encodeURIComponent("p@ss:w/rd?#&=%+ é;'\"\\"),
    encodeURIComponent("sslmode=disable&ssl=0"),
    "a&b=c+d;e",
    "with space",
    "100%zz",
    "p@ss",
    "a!$'()*,~",
  ];

  async function received(password: string, parameters: string) {
    const fake = await server(right, true);
    const url = `postgresql://us%40er:${password}@127.0.0.1:${fake.port}/d%C3%A9?${parameters}`;
    await refusal(url);
    return { password: fake.passwords[0], startup: fake.startups[0] };
  }

  it.each(PASSWORDS)("is the same password with and without the setting: %s", async (password) => {
    // Trusted for the run with the setting; without it, nothing is checked.
    // Not percent-encoded: `pg` encodes "%" again where the address has a space.
    const ca = right.certPath;
    const parameters = `application_name=a%26b%3Dc%23d%3Fe&sslmode=no-verify&sslrootcert=${ca}`;

    const changed = await received(password, parameters);
    vi.stubEnv("DATABASE_TLS_NAME", undefined);
    const unchanged = await received(password, parameters);

    expect(unchanged.password).toBeTruthy();
    expect(changed.password).toBe(unchanged.password);
    expect(changed.startup).toEqual(unchanged.startup);
    expect(changed.startup.user).toBe("us@er");
    // With a space or a stray "%" in the address, `pg` leaves other escapes as
    // they are, with the setting or without it.
    if (password !== "with space" && password !== "100%zz") {
      expect(changed.startup).toMatchObject({ database: "dé", application_name: "a&b=c#d?e" });
    }
  });

  it("is the password given as a parameter", async () => {
    const fake = await server(right, true);
    await refusal(
      trusting(right, fake.port, "password=x%26y%23z%25").replace(/:[^:@/]*@/, "@"),
    );
    expect(fake.passwords[0]).toBe("x&y#z%");
  });
});

// `pg` also reads this from the environment, which the address cannot show.
describe("with DATABASE_TLS_NAME and PGSSLNEGOTIATION=direct", () => {
  beforeEach(() => {
    vi.stubEnv("PGSSLNEGOTIATION", "direct");
  });

  it.each(["127.0.0.1", "localhost"])("connects to %s with the right name", async (host) => {
    const fake = await server(right);
    const url = trusting(right, fake.port).replace("@127.0.0.1:", `@${host}:`);

    expect((await query(url))[0].name).toBe(databaseName());
    expect(fake.direct).toBeGreaterThan(0);
    expect(fake.plaintext).toEqual([]);
  });

  it.each([
    ["for another name", () => other],
    ["for the address but not the name", () => forIp],
  ])("refuses a trusted certificate %s", async (_title, certificate) => {
    const fake = await server(certificate());

    expect(await refusal(trusting(certificate(), fake.port))).toMatch(NAME_MISMATCH);
    expect(fake.direct).toBeGreaterThan(0);
    expect(fake.startups).toEqual([]);
  });

  it("refuses another authority, even with checks switched off for Node", async () => {
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    const fake = await server(untrusted);

    expect(await refusal(trusting(right, fake.port, "sslmode=no-verify"))).toMatch(UNTRUSTED);
    expect(fake.direct).toBeGreaterThan(0);
    expect(fake.startups).toEqual([]);
  });
});

describe("without DATABASE_TLS_NAME", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_TLS_NAME", undefined);
  });

  it("gives the adapter the address exactly as it is, and no TLS options", async () => {
    const given: Record<string, unknown>[] = [];
    vi.doMock("@prisma/adapter-pg", () => ({
      PrismaPg: class {
        provider = "postgres";
        adapterName = "test";
        constructor(config: Record<string, unknown>) {
          given.push(config);
        }
      },
    }));
    const url = "postgresql://u:p w#@127.0.0.1:1/db?sslmode=disable&ssl%6Dode=x#f";

    await client(url);

    expect(given).toEqual([
      { connectionString: url, max: 10, connectionTimeoutMillis: 5_000, query_timeout: 10_000 },
    ]);
  });

  it("connects without TLS as before", async () => {
    expect((await query(requireTestDatabaseUrl()))[0].name).toBe(databaseName());
  });

  it("leaves sslmode to the address", async () => {
    vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    const fake = await server(other);

    expect((await query(address(fake.port, "sslmode=no-verify")))[0].name).toBe(databaseName());
    // The address itself is checked, as `pg` does.
    await refusal(trusting(other, fake.port, "sslmode=verify-full"));
    const ip = await server(forIp);
    expect((await query(trusting(forIp, ip.port, "sslmode=verify-full")))[0].name).toBe(
      databaseName(),
    );
  });
});

describe("with the authority in NODE_EXTRA_CA_CERTS, as on the server", () => {
  async function started(url: string, authority: Certificate) {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [fileURLToPath(new URL("./database-tls-child.mjs", import.meta.url))],
      {
        env: {
          ...process.env,
          DATABASE_URL: url,
          DATABASE_TLS_NAME: NAME,
          NODE_EXTRA_CA_CERTS: authority.certPath,
        },
        timeout: 30_000,
      },
    );
    return stdout + stderr;
  }

  it.each(["require", "disable", "no-verify"])("connects with sslmode=%s", async (mode) => {
    const fake = await server(right);
    expect(await started(address(fake.port, `sslmode=${mode}`), right)).toBe("connected\n");
  }, 40_000);

  it("refuses another name, and another authority", async () => {
    const wrong = await server(other);
    expect(await started(address(wrong.port, "sslmode=require"), other)).toMatch(CHILD_NAME_MISMATCH);
    const stranger = await server(untrusted);
    expect(await started(address(stranger.port, "sslmode=require"), right)).toMatch(CHILD_UNTRUSTED);
    expect([...wrong.startups, ...stranger.startups]).toEqual([]);
  }, 60_000);

  it("checks the name with PGSSLNEGOTIATION=direct", async () => {
    vi.stubEnv("PGSSLNEGOTIATION", "direct");
    const good = await server(right);
    expect(await started(address(good.port), right)).toBe("connected\n");
    const wrong = await server(forIp);
    expect(await started(address(wrong.port), forIp)).toMatch(CHILD_NAME_MISMATCH);
    expect(good.direct).toBeGreaterThan(0);
    expect(wrong.direct).toBeGreaterThan(0);
    expect(wrong.startups).toEqual([]);
  }, 60_000);

  it("refuses a trusted certificate for the address with sslnegotiation=direct", async () => {
    const fake = await server(forIp);
    const url = address(fake.port, "sslmode=require&sslnegotiation=direct");

    expect(await started(url, forIp)).toMatch(CHILD_NAME_MISMATCH);
    expect(fake.startups).toEqual([]);
  }, 40_000);
});

describe("what a failed connection logs", () => {
  const SECRET = "SECRETpassword";

  async function health(url: string) {
    const said: string[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        said.push(format(...args));
      });
    }
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, "write").mockImplementation((chunk) => {
        said.push(String(chunk));
        return true;
      });
    }
    await client(url);
    const { GET } = await import("@/app/api/health/route");
    const response = await GET();
    const body = await response.text();
    vi.restoreAllMocks();
    expect(response.status).toBe(503);
    expect(body).toBe('{"status":"error"}');
    return said.join("\n");
  }

  it.each([
    ["the name is wrong", () => other, () => other],
    ["the authority is not trusted", () => untrusted, () => right],
    ["the server has no TLS", () => undefined, () => right],
    ["the password is refused", () => right, () => right],
  ])("has no password or address when %s", async (title, certificate, authority) => {
    const fake = await server(certificate(), title === "the password is refused");
    const url = trusting(authority(), fake.port).replace(/:[^:@/]*@/, `:${SECRET}@`);

    const lines = await health(url);

    expect(lines).toContain("Health check failed:");
    for (const hidden of [SECRET, "127.0.0.1", String(fake.port), "postgresql://", store.directory]) {
      expect(lines).not.toContain(hidden);
    }
  });

  it.each([
    `postgresql://u:${SECRET}@127.0.0.1:notaport/db`,
    `postgresql://u:${SECRET}@[bad/db?sslmode=require`,
    `${SECRET}@127.0.0.1 nonsense://`,
  ])("has no password or address for an address that cannot be read (%#)", async (url) => {
    vi.stubEnv("DATABASE_URL", url);
    vi.resetModules();
    const said: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => {
      said.push(format(...args));
    });
    const { GET } = await import("@/app/api/health/route");

    expect((await GET()).status).toBe(503);
    expect(said.join("\n")).not.toContain(SECRET);
    expect(said.join("\n")).not.toContain("127.0.0.1");
  });
});
