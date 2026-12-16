import { rankByTitleMatch, searchTerms, termMatches } from "@/lib/task-search";
import type { DraftContext, MemberMatch, TaskMatch } from "@/lib/ai/draft-tasks";

/** Fixture project for the "tools" eval cases (no DB). Ids are stable fakes. */
export const MEMBER_IDS = {
  linda: "member-linda-chen",
  wanglei: "member-wang-lei",
  bobSmith: "member-bob-smith",
  bobLee: "member-bob-lee",
  alice: "member-alice-wang",
} as const;

export const TASK_IDS = {
  q1Retro: "task-q1-retro",
  pricing: "task-pricing-page",
  loginRedirect: "task-login-redirect",
  onboarding: "task-onboarding-checklist",
} as const;

export const FIXTURE_MEMBERS: MemberMatch[] = [
  { id: MEMBER_IDS.linda, name: "Linda Chen" },
  { id: MEMBER_IDS.wanglei, name: "王磊" },
  { id: MEMBER_IDS.bobSmith, name: "Bob Smith" },
  { id: MEMBER_IDS.bobLee, name: "Bob Lee" },
  { id: MEMBER_IDS.alice, name: "Alice Wang" },
];

export const FIXTURE_TASKS: TaskMatch[] = [
  { id: TASK_IDS.q1Retro, title: "Write Q1 retro doc", status: "TODO" },
  { id: TASK_IDS.pricing, title: "Update pricing page", status: "IN_PROGRESS" },
  { id: TASK_IDS.loginRedirect, title: "Fix login redirect bug", status: "TODO" },
  { id: TASK_IDS.onboarding, title: "Prepare onboarding checklist", status: "TODO" },
];

export const FIXTURE_MEMBER_ID_SET: ReadonlySet<string> = new Set(FIXTURE_MEMBERS.map((m) => m.id));
export const FIXTURE_TASK_ID_SET: ReadonlySet<string> = new Set(FIXTURE_TASKS.map((t) => t.id));

const MAX_MEMBERS = 5;
const MAX_TASKS = 10;

/** Members: every term must match, like listProjectMemberMatches. */
function memberMatches(name: string, query: string): boolean {
  const terms = searchTerms(query);
  return terms.length > 0 && termMatches(name, terms) === terms.length;
}

/** A DraftContext over the fixture project, with the same matching semantics and caps (5/10) as the service. */
export function createFixtureContext(): DraftContext {
  return {
    findMembers: async (query) => FIXTURE_MEMBERS.filter((m) => memberMatches(m.name, query)).slice(0, MAX_MEMBERS),
    searchTasks: async (query) => rankByTitleMatch(FIXTURE_TASKS, searchTerms(query), MAX_TASKS),
  };
}
