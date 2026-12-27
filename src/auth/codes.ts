import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";

import { getAuthSecret, sendLimits } from "./config";
import { getSmsProvider } from "./sms";

export const CODE_LENGTH = 6;
export const CODE_LIFETIME_MS = 5 * 60_000;
export const MAX_ATTEMPTS_PER_CODE = 5;
export const MAX_WRONG_GUESSES_PER_DAY = 20;
export const RESEND_WAIT_SECONDS = 60;
export const MAX_CODES_PER_PHONE_PER_HOUR = 5;

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

export type SendResult =
  | { ok: true; waitSeconds: number }
  | {
      ok: false;
      error: "cooldown" | "tooManyCodes" | "tooManyGuesses" | "sendFailed" | "smsUnavailable";
      /** Seconds until another code may be requested for this number. */
      waitSeconds: number;
      /** An earlier code can still be entered. */
      hasCode: boolean;
    };

export type VerifyResult =
  | { ok: true; userId: string }
  | { ok: false; error: "wrongCode" | "expired" | "tooManyAttempts" | "tooManyGuesses" };

function hashCode(phone: string, code: string): string {
  return createHmac("sha256", getAuthSecret()).update(`${phone}:${code}`).digest("hex");
}

// Database locks, held until the transaction ends, so that parallel requests
// cannot all pass a limit before any of them is counted. Always take the send
// lock before a phone lock.
const lockSending = (tx: Prisma.TransactionClient) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(1, 0)`;
const lockPhone = (tx: Prisma.TransactionClient, phone: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(2, hashtext(${phone}))`;

// Requests queue for the locks, so allow more than the default 2 seconds.
const transactionOptions = { maxWait: 10_000, timeout: 10_000 };

async function wrongGuesses(tx: Prisma.TransactionClient, phone: string, now: number) {
  const { _sum } = await tx.signInCode.aggregate({
    where: { phone, createdAt: { gt: new Date(now - DAY_MS) } },
    _sum: { failedAttempts: true },
  });
  return _sum.failedAttempts ?? 0;
}

/** The account of a number, made on its first sign-in. Call under the phone lock. */
async function findOrCreateUser(tx: Prisma.TransactionClient, phone: string): Promise<string> {
  const { id } = await tx.user.upsert({
    where: { phone },
    create: { phone },
    update: {},
    select: { id: true },
  });
  return id;
}

/** The account of a number that was proven without our own codes. */
export async function userForPhone(phone: string): Promise<string> {
  const id = await getPrisma().$transaction(async (tx) => {
    await lockPhone(tx, phone);
    return findOrCreateUser(tx, phone);
  }, transactionOptions);
  // No codes are created here, so this is where expired sessions are removed.
  await removeExpired();
  return id;
}

/**
 * The account of a Google sign-in, made on the first one. It is found by the
 * Google ID only: an email can pass to someone else. Null if the account would
 * be new but its email is another account's, which is then not taken over.
 */
export async function userForGoogle({
  googleId,
  email,
}: {
  googleId: string;
  email: string;
}): Promise<string | null> {
  const id = await getPrisma().$transaction(async (tx) => {
    // So that sign-ins at the same time make one account.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(6, hashtext(${googleId}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7, hashtext(${email}))`;
    const mine = await tx.user.findUnique({
      where: { googleId },
      select: { id: true, email: true },
    });
    if (mine?.email === email) return mine.id;
    const taken = await tx.user.findUnique({ where: { email }, select: { id: true } });
    if (mine) {
      // Their own account, so they get in; it keeps the old email.
      if (taken) console.warn("A new Google email is another account's and was not saved.");
      else await tx.user.update({ where: { id: mine.id }, data: { email } });
      return mine.id;
    }
    if (taken) {
      console.warn("A Google sign-in was refused: its email is another account's.");
      return null;
    }
    return (await tx.user.create({ data: { googleId, email }, select: { id: true } })).id;
  }, transactionOptions);
  await removeExpired();
  return id;
}

/** Creates a code and sends it, if every limit allows. */
export async function requestCode({
  phone,
  ip,
  message,
}: {
  phone: string;
  ip: string | undefined;
  /** The SMS text, in the user's language. */
  message: (code: string) => string;
}): Promise<SendResult> {
  getAuthSecret(); // Fail before anything is written.
  const provider = getSmsProvider();
  if (!provider) {
    console.error("No code was sent: SMS_PROVIDER is not set. See README.md.");
    return { ok: false, error: "smsUnavailable", waitSeconds: 0, hasCode: false };
  }

  const code = String(randomInt(10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
  const limits = sendLimits();

  const reserved = await getPrisma().$transaction(async (tx) => {
    await lockSending(tx);
    await lockPhone(tx, phone);
    const now = Date.now();
    const hourAgo = { gt: new Date(now - HOUR_MS) };

    const refuse = async (
      error: "cooldown" | "tooManyCodes" | "tooManyGuesses",
      waitSeconds = 0,
    ) => {
      const usable = await tx.signInCode.count({
        where: {
          phone,
          usedAt: null,
          invalidatedAt: null,
          expiresAt: { gt: new Date(now) },
          failedAttempts: { lt: MAX_ATTEMPTS_PER_CODE },
        },
      });
      return { ok: false as const, error, waitSeconds, hasCode: usable > 0 };
    };

    if ((await wrongGuesses(tx, phone, now)) >= MAX_WRONG_GUESSES_PER_DAY) {
      return refuse("tooManyGuesses");
    }

    // A code that could not be sent does not start the wait.
    const latest = await tx.signInCode.findFirst({
      where: { phone, sendFailed: false },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    const wait = latest
      ? Math.ceil((latest.createdAt.getTime() + RESEND_WAIT_SECONDS * 1000 - now) / 1000)
      : 0;
    if (wait > 0) return refuse("cooldown", wait);

    // The hourly limits count failed sends too: a provider may still charge.
    const perPhone = await tx.signInCode.count({ where: { phone, createdAt: hourAgo } });
    const perIp = ip
      ? await tx.signInCode.count({ where: { ip, createdAt: hourAgo } })
      : 0;
    const total = await tx.signInCode.count({ where: { createdAt: hourAgo } });
    if (total >= limits.global) {
      console.warn("The hourly limit for all SMS codes is reached.");
    }
    if (
      perPhone >= MAX_CODES_PER_PHONE_PER_HOUR ||
      (ip && perIp >= limits.perIp) ||
      total >= limits.global
    ) {
      return refuse("tooManyCodes");
    }

    await tx.signInCode.updateMany({
      where: { phone, invalidatedAt: null },
      data: { invalidatedAt: new Date(now) },
    });
    const { id } = await tx.signInCode.create({
      data: {
        phone,
        ip,
        codeHash: hashCode(phone, code),
        createdAt: new Date(now),
        expiresAt: new Date(now + CODE_LIFETIME_MS),
      },
      select: { id: true },
    });
    return { ok: true as const, id };
  }, transactionOptions);

  if (!reserved.ok) return reserved;

  await removeExpired();

  try {
    await provider.send(phone, message(code));
  } catch (error) {
    // Only the name: a provider's error text could hold the number and code.
    console.error(
      "Sending a sign-in code failed:",
      error instanceof Error ? error.name : "unknown error",
    );
    await getPrisma().signInCode.updateMany({
      where: { id: reserved.id },
      data: { sendFailed: true, invalidatedAt: new Date() },
    });
    return { ok: false, error: "sendFailed", waitSeconds: 0, hasCode: false };
  }

  return { ok: true, waitSeconds: RESEND_WAIT_SECONDS };
}

/** Checks a code; the first success for a number creates its user. */
export async function verifyCode(phone: string, code: string): Promise<VerifyResult> {
  const codeHash = hashCode(phone, code);

  return getPrisma().$transaction(async (tx): Promise<VerifyResult> => {
    await lockPhone(tx, phone);
    const now = Date.now();

    if ((await wrongGuesses(tx, phone, now)) >= MAX_WRONG_GUESSES_PER_DAY) {
      return { ok: false, error: "tooManyGuesses" };
    }

    const current = await tx.signInCode.findFirst({
      where: { phone, usedAt: null, invalidatedAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (!current || current.expiresAt.getTime() <= now) {
      return { ok: false, error: "expired" };
    }
    if (current.failedAttempts >= MAX_ATTEMPTS_PER_CODE) {
      return { ok: false, error: "tooManyAttempts" };
    }

    if (!timingSafeEqual(Buffer.from(current.codeHash, "hex"), Buffer.from(codeHash, "hex"))) {
      const { failedAttempts } = await tx.signInCode.update({
        where: { id: current.id },
        data: { failedAttempts: { increment: 1 } },
      });
      return {
        ok: false,
        error: failedAttempts >= MAX_ATTEMPTS_PER_CODE ? "tooManyAttempts" : "wrongCode",
      };
    }

    await tx.signInCode.update({
      where: { id: current.id },
      data: { usedAt: new Date(now) },
    });
    return { ok: true, userId: await findOrCreateUser(tx, phone) };
  }, transactionOptions);
}

/** Simple cleanup, run on sending a code and on signing in with Firebase. */
async function removeExpired(): Promise<void> {
  try {
    const now = Date.now();
    await getPrisma().signInCode.deleteMany({
      where: { createdAt: { lt: new Date(now - DAY_MS) } },
    });
    await getPrisma().session.deleteMany({
      where: { expiresAt: { lt: new Date(now) } },
    });
  } catch (error) {
    console.error("Removing expired sign-in data failed:", error);
  }
}
