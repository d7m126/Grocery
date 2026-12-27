// Run on its own by database-tls.test.ts, because Node reads
// NODE_EXTRA_CA_CERTS only when it starts. Connects with the app's client and
// prints "connected" or the error.
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  root,
  configFile: false,
  logLevel: "silent",
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
});
let client;
try {
  const { getPrisma } = await vite.ssrLoadModule("/src/lib/prisma.ts");
  client = getPrisma();
  await client.$queryRaw`SELECT 1`;
  console.log("connected");
} catch (error) {
  console.log(`refused: ${error.message}`);
} finally {
  await client?.$disconnect();
  await vite.close();
}
