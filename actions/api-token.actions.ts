"use server";

import type { z } from "zod";
import { requireUser } from "@/lib/auth";
import { runAction, type ActionResult } from "@/lib/action-result";
import { revalidateApp } from "@/lib/revalidate-app";
import { idSchema } from "@/schemas/common.schema";
import { createApiTokenSchema } from "@/schemas/api-token.schema";
import { createApiToken, revokeApiToken, type ApiTokenDto } from "@/services/api-token.service";

/** Returns the plaintext token once; it is never retrievable again. */
export async function createApiTokenAction(
  input: z.input<typeof createApiTokenSchema>
): Promise<ActionResult<{ token: string; record: ApiTokenDto }>> {
  return runAction(async () => {
    const user = await requireUser();
    const parsed = createApiTokenSchema.parse(input);
    const result = await createApiToken(user.id, parsed);
    revalidateApp();
    return result;
  });
}

export async function revokeApiTokenAction(tokenId: string): Promise<ActionResult<null>> {
  return runAction(async () => {
    const user = await requireUser();
    const id = idSchema.parse(tokenId);
    await revokeApiToken(user.id, id);
    revalidateApp();
    return null;
  });
}
