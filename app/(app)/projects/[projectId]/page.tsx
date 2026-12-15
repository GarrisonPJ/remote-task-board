import { getUserFromSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getProjectById } from "@/services/project.service";
import { listTasks } from "@/services/task.service";
import { listMembers } from "@/services/workspace.service";
import { TaskList } from "@/components/task/TaskList";
import { CreateTaskDialog } from "@/components/task/CreateTaskDialog";
import { AiTaskDialog } from "@/components/task/AiTaskDialog";
import { PaginationNav } from "@/components/common/PaginationNav";
import { ProjectDeleteButton } from "@/components/project/ProjectDeleteButton";
import { isAiConfigured } from "@/lib/ai/model";
import Link from "next/link";

const PAGE_SIZE = 20;

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const user = await getUserFromSession();
  if (!user) redirect("/login");

  const { projectId } = await params;
  const { page: pageStr } = await searchParams;
  const currentPage = Math.max(1, Number(pageStr) || 1);

  const [{ project, userRole }, tasks] = await Promise.all([
    getProjectById(projectId, user.id),
    listTasks({ projectId, page: currentPage, pageSize: PAGE_SIZE }, user.id),
  ]);
  const aiTaskCreationEnabled = isAiConfigured();
  // Assignee options for the create dialog; viewers cannot create tasks.
  const members =
    userRole !== "VIEWER"
      ? (await listMembers(project.workspaceId, user.id)).map((m) => m.user)
      : [];

  function buildPageUrl(page: number): string {
    return `/projects/${projectId}${page > 1 ? `?page=${page}` : ""}`;
  }

  return (
    <div className="space-y-8">
      <div className="flex justify-between items-start">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link href="/dashboard" className="hover:underline">Dashboard</Link>
            {" / "}
            <Link href={`/workspaces/${project.workspaceId}`} className="hover:underline">
              Workspace
            </Link>
            {" / "}
            <span>{project.name}</span>
          </p>
          <h1 className="text-2xl font-bold mt-1">{project.name}</h1>
          {project.description && (
            <p className="text-muted-foreground mt-1">{project.description}</p>
          )}
        </div>
        {userRole === "OWNER" && (
          <ProjectDeleteButton projectId={projectId} />
        )}
      </div>

      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold">Tasks</h2>
          {userRole !== "VIEWER" && (
            <div className="flex gap-2">
              <CreateTaskDialog projectId={projectId} members={members} />
              {aiTaskCreationEnabled && <AiTaskDialog projectId={projectId} members={members.map(({ id, name }) => ({ id, name }))} />}
            </div>
          )}
        </div>
        <TaskList tasks={tasks.items} />

        <PaginationNav
          className="mt-6"
          currentPage={currentPage}
          totalPages={tasks.meta.totalPages}
          buildHref={buildPageUrl}
        />

        <p className="text-sm text-muted-foreground text-center mt-2">
          {tasks.meta.total} task{tasks.meta.total !== 1 ? "s" : ""}
        </p>
      </section>
    </div>
  );
}
