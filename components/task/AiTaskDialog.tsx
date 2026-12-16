"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useObject } from "@ai-sdk/react";
import { Sparkles, ArrowRight, Check, Undo2, Square } from "lucide-react";
import { createTasksAction } from "@/actions/task.actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { PRIORITY_LABELS } from "@/lib/constants";
import { salvageDrafts } from "@/lib/ai/salvage-drafts";
import {
  draftTasksResponseSchema,
  toTaskDraft,
  type DraftAdjustment,
  type DraftResponseItem,
} from "@/schemas/ai.schema";

type Member = { id: string; name: string };

type Props = {
  projectId: string;
  /** Workspace members offered as assignees (loaded by the page). */
  members?: Member[];
};

const UNASSIGNED_VALUE = "__UNASSIGNED__";

const MAX_TEXT = 2000;
type DraftItem = DraftResponseItem;

type EditableDraft = {
  title: string;
  description: string;
  priority: DraftItem["priority"];
  dueDate: string;
  assigneeId: string;
  /** Title of the existing task this draft may duplicate (from the server). */
  duplicateOfTitle: string | null;
  include: boolean;
};

/** Error thrown by the custom fetch for non-2xx responses from the draft route. */
class AiRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryAfterSeconds: number | null
  ) {
    super(message);
  }
}

async function aiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.ok) return res;
  let code = "UNKNOWN";
  let message = "";
  try {
    const json = await res.json();
    code = json?.error?.code ?? code;
    message = json?.error?.message ?? "";
  } catch {
    // non-JSON body
  }
  const retry = Number(res.headers.get("Retry-After"));
  throw new AiRequestError(code, message, Number.isFinite(retry) && retry > 0 ? retry : null);
}

function formatWait(seconds: number | null): string {
  if (!seconds) return "a little while";
  if (seconds < 90) return `${seconds} sec`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `${minutes} min`;
  return `${Math.ceil(minutes / 60)} h`;
}

const BAD_OUTPUT = "The AI returned an unusable draft — try rephrasing";

/** Maps an API error code (HTTP error body or the stream's terminal `error`) to the text shown to the user. */
function messageForCode(code: string, message: string, retryAfterSeconds: number | null = null): string {
  switch (code) {
    case "RATE_LIMITED":
      return `AI limit reached — try again in ${formatWait(retryAfterSeconds)}`;
    case "AI_NOT_CONFIGURED":
      return "AI drafting is not configured on this server.";
    case "AI_TIMEOUT":
      return "The AI took too long to respond — try again.";
    case "AI_UNAVAILABLE":
      return "The AI service is unavailable right now — try again shortly.";
    case "AI_BAD_OUTPUT":
      return BAD_OUTPUT;
    default:
      return message || "AI drafting failed.";
  }
}

function friendlyError(error: Error): string {
  if (error instanceof AiRequestError) return messageForCode(error.code, error.message, error.retryAfterSeconds);
  return "AI drafting failed. Check your connection and try again.";
}

function toEditable(item: DraftItem): EditableDraft {
  return {
    title: item.title,
    description: item.description ?? "",
    priority: item.priority,
    dueDate: item.dueDate ?? "",
    assigneeId: item.assigneeId ?? "",
    duplicateOfTitle: item.duplicateOfTitle ?? null,
    include: !item.duplicateOfTitle,
  };
}

/** Plain-language summary of what the server changed after generation. */
function adjustmentNotices(adjustments: DraftAdjustment[]): string[] {
  const count = (reason: DraftAdjustment["reason"]) =>
    new Set(adjustments.filter((a) => a.reason === reason).map((a) => a.taskIndex)).size;
  const notices: string[] = [];
  const past = count("PAST_DUE_DATE");
  if (past > 0) notices.push(`Removed ${past} due date${past === 1 ? "" : "s"} in the past`);
  const unknown = count("UNKNOWN_ASSIGNEE");
  if (unknown > 0) notices.push(`Couldn't match an assignee for ${unknown} task${unknown === 1 ? "" : "s"}`);
  return notices;
}

export function AiTaskDialog({ projectId, members = [] }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [step, setStep] = useState<"text" | "drafts">("text");
  const [streaming, setStreaming] = useState(false);
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const latestTasks = useRef<unknown[] | undefined>(undefined);

  const { object, submit, stop, clear } = useObject({
    api: "/api/ai/draft-tasks",
    schema: draftTasksResponseSchema,
    fetch: aiFetch as typeof fetch,
    onError: (err) => fail(friendlyError(err)),
    onFinish: ({ object: final }) => {
      setStreaming(false);
      if (final) {
        // The server only streams finished items, so all of them are kept even after a terminal error.
        setDrafts(final.tasks.map(toEditable));
        setNotices(adjustmentNotices(final.adjustments ?? []));
        if (!final.error) return;
        const message = messageForCode(final.error.code, final.error.message);
        if (final.tasks.length === 0) fail(message);
        else setError(message);
        return;
      }
      const salvaged = salvageDrafts(latestTasks.current, false);
      if (salvaged.length > 0) {
        setDrafts(salvaged.map(toEditable));
        setError(BAD_OUTPUT);
      } else {
        fail(BAD_OUTPUT);
      }
    },
  });

  useEffect(() => {
    latestTasks.current = object?.tasks;
  }, [object]);

  function fail(message: string) {
    setStreaming(false);
    setStep("text");
    setError(message);
    toast.error(message);
  }

  function reset() {
    stop();
    clear();
    setText("");
    setStep("text");
    setStreaming(false);
    setDrafts([]);
    setError(null);
    setCreating(false);
    setNotices([]);
  }

  function handleDraft() {
    if (!text.trim() || streaming) return;
    setError(null);
    setNotices([]);
    setDrafts([]);
    setStep("drafts");
    setStreaming(true);
    submit({
      projectId,
      text: text.trim(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  }

  function handleStop() {
    stop();
    setStreaming(false);
    setNotices([]);
    const salvaged = salvageDrafts(latestTasks.current, false);
    if (salvaged.length > 0) setDrafts(salvaged.map(toEditable));
    else setStep("text");
  }

  function handleBack() {
    stop();
    clear();
    setStreaming(false);
    setDrafts([]);
    setStep("text");
  }

  function update(index: number, patch: Partial<EditableDraft>) {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  }

  const selected = drafts.filter((d) => d.include);
  const canCreate =
    !streaming && !creating && selected.length > 0 && selected.every((d) => d.title.trim());

  async function handleCreate() {
    if (!canCreate) return;
    setCreating(true);
    try {
      const tasks = [];
      for (const d of selected) {
        tasks.push(
          toTaskDraft({
            title: d.title.trim(),
            description: d.description.trim() || null,
            priority: d.priority,
            dueDate: d.dueDate || null,
            assigneeId: d.assigneeId || null,
          })
        );
      }
      const result = await createTasksAction({ projectId, tasks });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(`Created ${tasks.length} task${tasks.length === 1 ? "" : "s"}`);
      setOpen(false);
      reset();
    } catch {
      toast.error("Network error.");
    } finally {
      setCreating(false);
    }
  }

  const partialTasks = object?.tasks ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) reset();
      }}
    >
      <DialogTrigger
        render={
          <Button variant="outline" className="gap-2 border-dashed border-primary/30 bg-primary/5 hover:bg-primary/10 hover:border-primary/50 transition-all">
            <Sparkles className="h-4 w-4 text-primary" />
            AI Create
          </Button>
        }
      />

      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            AI Task Drafts
          </DialogTitle>
        </DialogHeader>

        {step === "text" ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground leading-relaxed">
              Describe one or more tasks in natural language. The AI drafts them for you to review before anything is created.
              <span className="block mt-2 text-xs text-muted-foreground/60">
                Example: <em>&quot;fix login timeout bug, high priority, due next Friday; write release notes&quot;</em>
              </span>
            </p>

            {error && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            <div className="relative">
              <textarea
                aria-label="Describe your tasks"
                className="w-full min-h-[120px] rounded-lg border border-input bg-background px-4 py-3 text-sm placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary/60 transition-all resize-none"
                placeholder="Describe your tasks..."
                maxLength={MAX_TEXT}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    handleDraft();
                  }
                }}
                autoFocus
              />
              <div className="absolute bottom-2 right-2 flex items-center gap-2 text-[10px] text-muted-foreground">
                <span>{text.length}/{MAX_TEXT}</span>
                <kbd className="inline-flex items-center gap-0.5 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono">
                  ⌘↵
                </kbd>
              </div>
            </div>

            <Button onClick={handleDraft} disabled={!text.trim()} className="w-full gap-2">
              <ArrowRight className="h-4 w-4" />
              Draft tasks
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2">
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                {streaming ? (
                  <>
                    <Sparkles className="h-4 w-4 animate-pulse text-primary" />
                    Drafting tasks...
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4 text-primary" />
                    Review and edit the drafts before creating
                  </>
                )}
              </p>
              {streaming && (
                <Button size="sm" variant="outline" onClick={handleStop} className="gap-1">
                  <Square className="h-3 w-3" />
                  Stop
                </Button>
              )}
            </div>

            {error && !streaming && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            {notices.length > 0 && !streaming && (
              <p data-testid="ai-draft-notices" className="rounded-lg border border-border bg-secondary/50 px-3 py-2 text-xs text-muted-foreground">
                {notices.join(" · ")}
              </p>
            )}

            <div aria-live="polite" aria-busy={streaming} className="space-y-3">
              {streaming
                ? partialTasks.map((t, i) => (
                    <div key={i} data-testid="ai-draft-streaming" className="rounded-lg border border-border p-3 text-sm animate-slide-up">
                      <p className="font-medium">{t?.title ?? "…"}</p>
                      {t?.description && (
                        <p className="mt-1 text-xs text-muted-foreground">{t.description}</p>
                      )}
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t?.priority ? (PRIORITY_LABELS[t.priority] ?? t.priority) : "…"}
                        {t?.dueDate ? ` · due ${t.dueDate}` : ""}
                      </p>
                    </div>
                  ))
                : drafts.map((d, i) => (
                    <div
                      key={i}
                      data-testid="ai-draft"
                      className={`space-y-2 rounded-lg border p-3 ${d.include ? "border-border" : "border-border/50 opacity-60"}`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={`Include task ${i + 1}`}
                          checked={d.include}
                          onChange={(e) => update(i, { include: e.target.checked })}
                          className="h-4 w-4 accent-primary"
                        />
                        <Input
                          aria-label={`Title ${i + 1}`}
                          value={d.title}
                          maxLength={120}
                          onChange={(e) => update(i, { title: e.target.value })}
                          aria-invalid={d.include && !d.title.trim()}
                        />
                      </div>
                      <Input
                        aria-label={`Description ${i + 1}`}
                        value={d.description}
                        maxLength={2000}
                        placeholder="No description"
                        onChange={(e) => update(i, { description: e.target.value })}
                      />
                      {d.duplicateOfTitle && (
                        <p data-testid="ai-draft-duplicate" className="inline-block rounded-md bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                          Possible duplicate of “{d.duplicateOfTitle}”
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-3">
                        <Select
                          items={PRIORITY_LABELS}
                          value={d.priority}
                          onValueChange={(v) =>
                            update(i, { priority: (v ?? "MEDIUM") as DraftItem["priority"] })
                          }
                        >
                          <SelectTrigger aria-label={`Priority ${i + 1}`} className="min-w-[130px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                              <SelectItem key={value} value={value}>
                                {label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Input
                          type="date"
                          aria-label={`Due date ${i + 1}`}
                          value={d.dueDate}
                          onChange={(e) => update(i, { dueDate: e.target.value })}
                          className="accent-primary [color-scheme:light]"
                        />
                        {members.length > 0 && (
                          <Select
                            items={{
                              [UNASSIGNED_VALUE]: "Unassigned",
                              ...Object.fromEntries(members.map((m) => [m.id, m.name])),
                            }}
                            value={d.assigneeId || UNASSIGNED_VALUE}
                            onValueChange={(v) =>
                              update(i, { assigneeId: v && v !== UNASSIGNED_VALUE ? v : "" })
                            }
                          >
                            <SelectTrigger aria-label={`Assignee ${i + 1}`} className="min-w-[130px]">
                              <SelectValue placeholder="Unassigned" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={UNASSIGNED_VALUE}>Unassigned</SelectItem>
                              {members.map((m) => (
                                <SelectItem key={m.id} value={m.id}>
                                  {m.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </div>
                    </div>
                  ))}
            </div>

            <div className="flex gap-2 pt-2">
              <Button variant="outline" onClick={handleBack} className="flex-1 gap-2">
                <Undo2 className="h-4 w-4" />
                Back
              </Button>
              <Button onClick={handleCreate} disabled={!canCreate} className="flex-1 gap-2">
                {creating
                  ? "Creating..."
                  : `Create ${selected.length} task${selected.length === 1 ? "" : "s"}`}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
