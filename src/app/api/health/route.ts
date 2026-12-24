import { getPrisma } from "@/lib/prisma";

// Always check the database now; never serve a cached answer.
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 3_000;

export async function GET() {
  let timer: NodeJS.Timeout | undefined;

  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`No answer within ${TIMEOUT_MS} ms`)),
        TIMEOUT_MS,
      );
    });
    await Promise.race([getPrisma().$queryRaw`SELECT 1`, timeout]);

    return respond("ok", 200);
  } catch (error) {
    console.error("Health check failed:", error);
    return respond("error", 503);
  } finally {
    clearTimeout(timer);
  }
}

function respond(status: "ok" | "error", httpStatus: number) {
  return Response.json(
    { status },
    { status: httpStatus, headers: { "Cache-Control": "no-store" } },
  );
}
