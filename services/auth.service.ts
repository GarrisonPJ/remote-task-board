import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors";
import { sha256Hex } from "@/lib/hash";
import { RATE_LIMITS } from "@/lib/constants";
import { hitRateLimit, peekRateLimit } from "@/services/rate-limit.service";
import type { RegisterInput, LoginInput } from "@/schemas/auth.schema";
import type { UserDTO } from "@/types/domain";

/**
 * bcrypt hash (cost 12) of a throwaway string. Compared against when the email is unknown so that
 * both failure paths cost the same. Generated once and pasted in; hashing at import would slow cold starts.
 */
const DUMMY_PASSWORD_HASH = "$2b$12$5EukOoYscQUX.ar//Jm3fuw0IOFiV7jG70yzvPKd2NLjl8Ostdp8S";

export interface AuthResult {
  user: UserDTO;
  /** Raw cookie value. Only its sha256 is stored (Session.id), see ADR 0001 amendment. */
  sessionToken: string;
}

const newSessionToken = () => randomBytes(32).toString("base64url");

export async function register(input: RegisterInput, ip: string): Promise<AuthResult> {
  cleanupExpiredSessions().catch(() => {}); // Naturally throttled by low frequency of registrations
  const { limit, windowMs } = RATE_LIMITS.registerIp;
  await hitRateLimit(`register-ip:${ip}`, limit, windowMs);
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
  });
  if (existing) {
    throw new AppError("EMAIL_TAKEN", "This email is already registered.", 409);
  }

  const passwordHash = await bcrypt.hash(input.password, 12);
  const sessionToken = newSessionToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const user = await prisma.$transaction(async (tx) => {
    const createdUser = await tx.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
      },
      select: {
        id: true,
        name: true,
        email: true,
      },
    });

    await tx.session.create({
      data: {
        id: sha256Hex(sessionToken),
        userId: createdUser.id,
        expiresAt,
      },
    });

    return createdUser;
  });

  return { user, sessionToken };
}

export async function login(input: LoginInput, ip: string): Promise<AuthResult> {
  cleanupExpiredSessions().catch(() => {}); // Naturally throttled by low frequency of logins
  await hitRateLimit(`login-ip:${ip}`, RATE_LIMITS.loginIp.limit, RATE_LIMITS.loginIp.windowMs);
  // Only failures count (ADR 0010): the shared demo account's password is public.
  const failureKey = `login-fail:${input.email}:${ip}`;
  const failures = RATE_LIMITS.loginFailure;
  await peekRateLimit(failureKey, failures.limit, failures.windowMs);

  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, name: true, email: true, passwordHash: true },
  });

  // Compare even for an unknown email so both failures take equally long.
  const passwordMatch = await bcrypt.compare(
    input.password,
    user?.passwordHash ?? DUMMY_PASSWORD_HASH
  );
  if (!user || !passwordMatch) {
    await hitRateLimit(failureKey, failures.limit, failures.windowMs);
    throw new AppError("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  const sessionToken = newSessionToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await prisma.session.create({
    data: {
      id: sha256Hex(sessionToken),
      userId: user.id,
      expiresAt,
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- omit passwordHash from the DTO
  const { passwordHash: _, ...userDTO } = user;
  return { user: userDTO, sessionToken };
}

export async function logout(sessionToken: string): Promise<void> {
  await prisma.session.deleteMany({ where: { id: sha256Hex(sessionToken) } });
}

export async function getCurrentUser(sessionToken: string): Promise<UserDTO | null> {
  const session = await prisma.session.findUnique({
    where: { id: sha256Hex(sessionToken) },
    include: {
      user: {
        select: { id: true, name: true, email: true },
      },
    },
  });
  if (!session || session.expiresAt < new Date()) return null;

  return session.user;
}

let lastCleanup = 0;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export async function cleanupExpiredSessions(): Promise<void> {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;

  await prisma.session.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  // Rate-limit windows are at most an hour long; a day of history is far more than needed.
  await prisma.rateLimit.deleteMany({
    where: { windowStart: { lt: new Date(now - 24 * 60 * 60 * 1000) } },
  });
}
