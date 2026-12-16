import { describe, it, expect } from "vitest";
import { salvageDrafts } from "@/lib/ai/salvage-drafts";

const tasks = [{ title: "Write report" }, { title: "Book flights" }, { title: "Fix lo" }];

describe("salvageDrafts", () => {
  it("drops the last item while the stream is not cleanly finished, since a cut-off title still parses", () => {
    expect(salvageDrafts(tasks, false).map((t) => t.title)).toEqual(["Write report", "Book flights"]);
  });

  it("keeps every item after a clean finish", () => {
    expect(salvageDrafts(tasks, true)).toHaveLength(3);
  });

  it("skips invalid items and tolerates a missing array", () => {
    expect(salvageDrafts([{ title: "" }, { title: "ok" }, { title: "last" }], false).map((t) => t.title)).toEqual(["ok"]);
    expect(salvageDrafts(undefined, false)).toEqual([]);
    expect(salvageDrafts([{ title: "only one" }], false)).toEqual([]);
  });
});
