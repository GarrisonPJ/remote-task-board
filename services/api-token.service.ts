/**
 * ApiTokenService — personal access tokens (PATs) for the MCP endpoint.
 * Only sha256(token) and a short display prefix are stored; the plaintext exists solely
 * in the return value of createApiToken and is never logged.
 */

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { AppError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import type { CreateApiTokenInput } from "@/schemas/api-token.schema";

export type ApiTokenAccess = "READ_ONLY" | "READ_WRITE";
export type ApiTokenStatus = "ACTIVE" | "EXPIRED" | "REVOKED";

export type ApiTokenDto = {
  id: string;
  name: string;
  prefix: string;
  access: ApiTokenAccess;
  status: ApiTokenStatus;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export const TOKEN_PREFIX = "rtb_";
export const MAX_ACTIVE_TOKENS = 10;
const DISPLAY_PREFIX_LENGTH = 12;
const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_USED_THROTTLE_MS = 60_000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function statusOf(row: { expiresAt: Date; revokedAt: Date | null }, now: Date): ApiTokenStatus {
  if (row.revokedAt) return "REVOKED";
  if (row.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  return "ACTIVE";
}

type Row = {
  id: string;
  name: string;
  prefix: string;
  access: ApiTokenAccess;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
};

function toDto(row: Row, now: Date): ApiTokenDto {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    access: row.access,
    status: statusOf(row, now),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

const SAFE_SELECT = {
  id: true,
  name: true,
  prefix: true,
  access: true,
  expiresAt: true,
  revokedAt: true,
  lastUsedAt: true,
  createdAt: true,
} as const;

/** Creates a token. The plaintext is returned exactly once; the cap is enforced under a per-user lock. */
export async function createApiToken(
  userId: string,
  input: CreateApiTokenInput,
  now: Date = new Date()
): Promise<{ token: string; record: ApiTokenDto }> {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + input.expiresInDays * DAY_MS);

  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`api-token:${userId}`}))`;
    const active = await tx.apiToken.count({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
    });
    if (active >= MAX_ACTIVE_TOKENS) {
      throw new AppError(
        "TOKEN_LIMIT",
        `You can have at most ${MAX_ACTIVE_TOKENS} active API tokens. Revoke one first.`,
        409
      );
    }
    return tx.apiToken.create({
      data: {
        userId,
        name: input.name,
        access: input.access,
        tokenHash: hashToken(token),
        prefix: token.slice(0, DISPLAY_PREFIX_LENGTH),
        expiresAt,
        createdAt: now,
      },
      select: SAFE_SELECT,
    });
  });

  return { token, record: toDto(row, now) };
}

export async function listApiTokens(userId: string, now: Date = new Date()): Promise<ApiTokenDto[]> {
  const rows = await prisma.apiToken.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: SAFE_SELECT,
  });
  return rows.map((r) => toDto(r, now));
}

/** Revokes the caller's own token. Idempotent; another user's or unknown id is NotFound. */
export async function revokeApiToken(
  userId: string,
  tokenId: string,
  now: Date = new Date()
): Promise<void> {
  const existing = await prisma.apiToken.findFirst({
    where: { id: tokenId, userId },
    select: { id: true },
  });
  if (!existing) throw new NotFoundError("API token");
  await prisma.apiToken.updateMany({
    where: { id: tokenId, userId, revokedAt: null },
    data: { revokedAt: now },
  });
}

/**
 * Authenticates an `Authorization: Bearer rtb_...` header. Every failure throws the same
 * generic UnauthorizedError so callers cannot tell which check failed.
 */
export async function authenticateApiToken(
  authorizationHeader: string | null,
  now: Date = new Date()
): Promise<{ userId: string; tokenId: string; access: ApiTokenAccess }> {
  const match = authorizationHeader ? /^bearer ([^\s]+)$/i.exec(authorizationHeader.trim()) : null;
  const token = match?.[1];
  if (!token || !token.startsWith(TOKEN_PREFIX)) throw new UnauthorizedError();

  const row = await prisma.apiToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, userId: true, access: true, expiresAt: true, revokedAt: true, lastUsedAt: true },
  });
  if (!row || row.revokedAt || row.expiresAt.getTime() <= now.getTime()) {
    throw new UnauthorizedError();
  }

  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS) {
    try {
      await prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: now } });
    } catch {
      // best-effort: never fail authentication on this write
    }
  }

  return { userId: row.userId, tokenId: row.id, access: row.access };
}
