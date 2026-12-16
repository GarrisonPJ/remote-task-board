import { describe, it, expect } from "vitest";
import { rankByTitleMatch, searchTerms, termMatches } from "@/lib/task-search";
import { createFixtureContext, TASK_IDS } from "@/evals/draft-tasks/fixture-project";

describe("searchTerms", () => {
  it("splits on whitespace, strips LIKE wildcards and keeps at most 5 terms", () => {
    expect(searchTerms("  fix%login_bug \\ now ")).toEqual(["fix", "login", "bug", "now"]);
    expect(searchTerms("a b c d e f g")).toHaveLength(5);
    expect(searchTerms("%_")).toEqual([]);
  });
});

describe("termMatches / rankByTitleMatch", () => {
  it("counts terms case-insensitively", () => {
    expect(termMatches("Update Pricing Page", ["pricing", "PAGE", "nope"])).toBe(2);
  });

  it("matches ANY term, best first, ties in input order, limited", () => {
    const items = [{ title: "Fix login" }, { title: "Update pricing page" }, { title: "Pricing page redesign" }, { title: "Unrelated" }];
    expect(rankByTitleMatch(items, ["pricing", "page", "update"], 10).map((i) => i.title)).toEqual([
      "Update pricing page",
      "Pricing page redesign",
    ]);
    expect(rankByTitleMatch(items, ["pricing", "login"], 10).map((i) => i.title)).toEqual(["Fix login", "Update pricing page", "Pricing page redesign"]);
    expect(rankByTitleMatch(items, ["pricing"], 1)).toHaveLength(1);
    expect(rankByTitleMatch(items, [], 10)).toEqual([]);
  });
});

describe("eval fixture search", () => {
  it("finds a task when only some query terms match, ranking more matches first", async () => {
    const found = await createFixtureContext().searchTasks("update pricing page copy");
    expect(found.map((t) => t.id)).toEqual([TASK_IDS.pricing]);
    const two = await createFixtureContext().searchTasks("login onboarding checklist");
    expect(two.map((t) => t.id)).toEqual([TASK_IDS.onboarding, TASK_IDS.loginRedirect]);
  });

  it("still requires every term for members", async () => {
    expect((await createFixtureContext().findMembers("bob")).length).toBe(2);
    expect(await createFixtureContext().findMembers("bob smith nothing")).toEqual([]);
  });
});
