import { z } from "zod";
import { emailSchema } from "./common.schema";

export const registerSchema = z.object({
  name: z.string().min(1).max(50),
  email: emailSchema,
  password: z
    .string()
    .min(8)
    .refine((v) => new TextEncoder().encode(v).length <= 72, "Password must be at most 72 bytes."), // bcrypt ignores the rest
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
