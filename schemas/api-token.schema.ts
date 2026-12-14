import { z } from "zod";

export const API_TOKEN_EXPIRY_DAYS = [7, 30, 90, 365] as const;

export const createApiTokenSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(60, "Name must be at most 60 characters"),
  access: z.enum(["READ_ONLY", "READ_WRITE"]),
  expiresInDays: z
    .union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)])
    .default(30),
});

export type CreateApiTokenInput = z.output<typeof createApiTokenSchema>;
