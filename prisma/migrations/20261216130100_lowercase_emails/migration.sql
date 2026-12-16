-- Emails are now normalized (trim + lowercase) at the schema layer. Fails loudly if two
-- accounts differ only by case; that needs a manual decision.
UPDATE "User" SET "email" = lower(trim("email")) WHERE "email" <> lower(trim("email"));
