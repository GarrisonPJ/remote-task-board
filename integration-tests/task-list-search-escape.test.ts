import { describe, it, expect } from "vitest";
import { listTasks } from "@/services/task.service";
import { createTask, createWorld, listQuery } from "./helpers/factories";

describe("listTasks q wildcard escaping", () => {
  it("treats % and _ as literal characters", async () => {
    const w = await createWorld();
    await createTask(w.project.id, w.owner.id, { title: "100% done" });
    await createTask(w.project.id, w.owner.id, { title: "snake_case" });
    await createTask(w.project.id, w.owner.id, { title: "snakeXcase" });
    await createTask(w.project.id, w.owner.id, { title: "plain" });

    const titles = async (q: string) =>
      (await listTasks(listQuery({ projectId: w.project.id, q }), w.owner.id)).items.map((t) => t.title);

    expect(await titles("%")).toEqual(["100% done"]);
    expect(await titles("_")).toEqual(["snake_case"]);
    expect(await titles("snake_case")).toEqual(["snake_case"]);
  });
});
