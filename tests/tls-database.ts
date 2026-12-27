// Stands in front of the test database as a server that speaks TLS, with
// certificates that are made when the tests run and deleted afterwards.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";

export type Certificate = { certPath: string; keyPath: string; cert: string; key: string };

/**
 * A directory for certificates. Each one is self-signed and is its own
 * authority, as the database's at Tarout is, for the names given.
 */
export function certificates() {
  const directory = mkdtempSync(join(tmpdir(), "grocery-tls-"));
  let count = 0;
  return {
    directory,
    make(altNames: string): Certificate {
      const certPath = join(directory, `${++count}.pem`);
      const keyPath = join(directory, `${count}.key`);
      execFileSync(
        "openssl",
        [
          ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"],
          ...["-keyout", keyPath, "-out", certPath, "-subj", `/CN=test-${count}`],
          ...["-addext", `subjectAltName=${altNames}`],
        ],
        { stdio: "pipe" },
      );
      return { certPath, keyPath, cert: readFileSync(certPath, "utf8"), key: readFileSync(keyPath, "utf8") };
    },
    remove: () => rmSync(directory, { recursive: true, force: true }),
  };
}

export type Server = {
  port: number;
  /** Connections accepted. */
  connections: number;
  /** Those that began with TLS, as with sslnegotiation=direct. */
  direct: number;
  /** Start-up messages received: the client has accepted the server. */
  startups: Record<string, string>[];
  /** What was sent without encryption after the server refused TLS. */
  plaintext: Buffer[];
  /** Passwords received by a server started with `askPassword`. */
  passwords: string[];
  /** The names in the client certificates received. */
  clients: string[];
  close(): Promise<void>;
};

type Options = {
  /** Without it the server says that it does not speak TLS. */
  certificate?: Certificate;
  /** Where the database is. Not needed with `askPassword`. */
  upstream?: { host: string; port: number };
  /** Ask for the password, note it and refuse, in place of the database. */
  askPassword?: boolean;
};

const SSL_REQUEST = 80877103;

function startupParameters(message: Buffer) {
  const parts = message.subarray(8).toString("utf8").split("\0");
  const parameters: Record<string, string> = {};
  for (let i = 0; i + 1 < parts.length && parts[i]; i += 2) parameters[parts[i]] = parts[i + 1];
  return parameters;
}

export async function startServer({ certificate, upstream, askPassword }: Options): Promise<Server> {
  const sockets = new Set<net.Socket>();
  const track = <T extends net.Socket>(socket: T) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
    return socket;
  };

  /** The client's side once the handshake is done. */
  function session(client: tls.TLSSocket) {
    const peer = client.getPeerCertificate();
    if (peer?.subject) server.clients.push(String(peer.subject.CN));

    client.once("data", (first: Buffer) => {
      server.startups.push(startupParameters(first));
      if (askPassword) {
        // AuthenticationCleartextPassword.
        client.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 3]));
        client.once("data", (answer: Buffer) => {
          server.passwords.push(answer.subarray(5, answer.length - 1).toString("utf8"));
          const fields = Buffer.from("SFATAL\0C28P01\0Mrefused by the test server\0\0");
          const header = Buffer.from([0x45, 0, 0, 0, 0]);
          header.writeUInt32BE(fields.length + 4, 1);
          client.end(Buffer.concat([header, fields]));
        });
        return;
      }
      const database = track(net.connect(upstream!.port, upstream!.host));
      database.write(first);
      client.pipe(database).pipe(client);
    });
  }

  function encrypt(socket: net.Socket) {
    const secured = new tls.TLSSocket(socket, {
      isServer: true,
      cert: certificate!.cert,
      key: certificate!.key,
      ALPNProtocols: ["postgresql"],
      requestCert: true,
      rejectUnauthorized: false,
    });
    track(secured);
    secured.once("secure", () => session(secured));
  }

  const listener = net.createServer((socket) => {
    server.connections++;
    track(socket);
    socket.once("readable", () => {
      const first = socket.read() as Buffer | null;
      if (!first) return;
      if (first[0] === 0x16 && certificate) {
        // TLS straight away (sslnegotiation=direct).
        server.direct++;
        socket.unshift(first);
        encrypt(socket);
      } else if (first.length === 8 && first.readUInt32BE(4) === SSL_REQUEST) {
        if (certificate) {
          socket.write("S");
          encrypt(socket);
        } else {
          socket.write("N");
          socket.on("data", (data: Buffer) => server.plaintext.push(data));
        }
      } else {
        server.plaintext.push(first);
        socket.destroy();
      }
    });
  });

  await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
  const server: Server = {
    port: (listener.address() as net.AddressInfo).port,
    connections: 0,
    direct: 0,
    startups: [],
    plaintext: [],
    passwords: [],
    clients: [],
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        listener.close(() => done());
      }),
  };
  return server;
}
