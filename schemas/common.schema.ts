import { z } from "zod";

/** Opaque record id passed to Server Actions (cuid/uuid — only non-emptiness is asserted). */
export const idSchema = z.string().min(1);

/** Emails are stored and looked up trimmed and lowercase. */
export const emailSchema = z.string().trim().toLowerCase().email();
