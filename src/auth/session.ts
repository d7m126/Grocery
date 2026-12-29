import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { getPrisma } from "@/lib/prisma";

import { signInPath, welcomePath } from "./return-path";
import { SESSION_SECONDS, sessionCookie, sessionCookieOptions } from "./session-cookie";

// The database expiry moves forward at most this often.
const EXTEND_AFTER_MS = 24 * 60 * 60_000;

/** Whoever is signed in. New users have no name yet. */
export type SessionUser = { id: string; phone: string; name: string | null };

/** A signed-in user with a complete profile. */
export type CurrentUser = SessionUser & { name: string };

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const newExpiry = () => new Date(Date.now() + SESSION_SECONDS * 1000);

/** The signed-in user, checked against the database, or null. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(sessionCookie)?.value;
  if (!token) return null;

  const tokenHash = hashToken(token);
  const session = await getPrisma().session.findUnique({
    where: { tokenHash },
    select: { expiresAt: true, user: { select: { id: true, phone: true, name: true } } },
  });
  if (!session || session.expiresAt.getTime() <= Date.now()) return null;

  const unused = session.expiresAt.getTime() - Date.now();
  if (unused < SESSION_SECONDS * 1000 - EXTEND_AFTER_MS) {
    // updateMany: signing out at the same moment is not an error.
    await getPrisma().session.updateMany({
      where: { tokenHash },
      data: { expiresAt: newExpiry() },
    });
  }

  return session.user;
});

/**
 * A signed-in user who may still lack a name. Only for giving the name; other
 * pages and actions use requireUser.
 */
export async function requireSession(returnTo: string): Promise<SessionUser> {
  return (await getCurrentUser()) ?? redirect(signInPath(returnTo));
}

/**
 * For every page and action that needs a signed-in user. It also makes sure
 * they have a name. `returnTo` is the path to come back to afterwards.
 */
export async function requireUser(returnTo: string): Promise<CurrentUser> {
  const user = await requireSession(returnTo);
  if (user.name === null) redirect(welcomePath(returnTo));
  return { ...user, name: user.name };
}

/** Only in server actions and route handlers: it sets the cookie. */
export async function startSession(userId: string): Promise<void> {
  const store = await cookies();
  const previous = store.get(sessionCookie)?.value;
  if (previous) {
    await getPrisma().session.deleteMany({ where: { tokenHash: hashToken(previous) } });
  }

  const token = randomBytes(32).toString("base64url");
  await getPrisma().session.create({
    data: { tokenHash: hashToken(token), userId, expiresAt: newExpiry() },
  });
  store.set(sessionCookie, token, sessionCookieOptions());
}

/** Signs a user out everywhere but their `keep` newest sign-ins. */
export async function keepNewestSessions(userId: string, keep: number): Promise<void> {
  const older = await getPrisma().session.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    skip: keep,
    select: { tokenHash: true },
  });
  if (!older.length) return;
  await getPrisma().session.deleteMany({
    where: { tokenHash: { in: older.map(({ tokenHash }) => tokenHash) } },
  });
}

export async function endSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(sessionCookie)?.value;
  if (token) {
    await getPrisma().session.deleteMany({ where: { tokenHash: hashToken(token) } });
  }
  store.delete(sessionCookie);
}
