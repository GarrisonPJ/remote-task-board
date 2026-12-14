import { z } from "zod";

/** Opaque record id passed to Server Actions (cuid/uuid — only non-emptiness is asserted). */
export const idSchema = z.string().min(1);
