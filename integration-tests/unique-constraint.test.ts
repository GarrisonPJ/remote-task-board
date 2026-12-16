import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import { mapError } from "@/lib/error-mapping";
import * as workspaces from "@/services/workspace.service";
import { register } from "@/services/auth.service";
import { addMembership, createUser, createWorkspace, expectRejection } from "./helpers/factories";

// Own IP per call so these tests never share rate-limit counters.
const ip = () => `test-${randomUUID()}`;

describe("unique constraints through mapError", () => {
  it("adding an existing member hits the (workspaceId,userId) unique index -> P2002 -> 409 CONFLICT", async () => {
    const owner = await createUser();
    const member = await createUser();
    const ws = await createWorkspace();
    await addMembership(ws.id, owner.id, "OWNER");
    await addMembership(ws.id, member.id, "MEMBER");

    const err = await expectRejection(
      workspaces.addMember(ws.id, { email: member.email, role: "MEMBER" }, owner.id)
    );
    expect(err).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((err as Prisma.PrismaClientKnownRequestError).code).toBe("P2002");
    expect(mapError(err)).toEqual({ status: 409, code: "CONFLICT", message: "Resource already exists." });
  });

  it("registering a taken email is EMAIL_TAKEN 409", async () => {
    const existing = await createUser();
    const err = await expectRejection(
      register({ name: "Dup", email: existing.email, password: "password123" }, ip())
    );
    expect(mapError(err)).toMatchObject({ status: 409, code: "EMAIL_TAKEN" });
  });

  it("two concurrent registrations of one email: one succeeds, the other maps to 409", async () => {
    const email = `race-${Date.now()}@example.test`;
    const input = { name: "Race", email, password: "password123" };
    const results = await Promise.allSettled([register(input, ip()), register(input, ip())]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const loser = results.find((r): r is PromiseRejectedResult => r.status === "rejected")!;
    // either the pre-check (EMAIL_TAKEN) or the unique index (P2002) catches it
    expect(mapError(loser.reason).status).toBe(409);
    expect(["EMAIL_TAKEN", "CONFLICT"]).toContain(mapError(loser.reason).code);
  });
});
