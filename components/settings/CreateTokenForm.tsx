"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { createApiTokenAction } from "@/actions/api-token.actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ACCESS_LABELS } from "@/components/settings/token-labels";

const EXPIRY_LABELS = {
  "7": "7 days",
  "30": "30 days",
  "90": "90 days",
  "365": "1 year",
} as const;

type Access = keyof typeof ACCESS_LABELS;
type Expiry = keyof typeof EXPIRY_LABELS;

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error("Could not copy. Select the text and copy it manually.");
  }
}

export function CreateTokenForm() {
  const [name, setName] = useState("");
  const [access, setAccess] = useState<Access>("READ_ONLY");
  const [expiry, setExpiry] = useState<Expiry>("30");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);

  async function handleSubmit(e: { preventDefault(): void }) {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await createApiTokenAction({
        name,
        access,
        expiresInDays: Number(expiry) as 7 | 30 | 90 | 365,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setRevealed(result.data.token);
      setName("");
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const command = revealed
    ? `claude mcp add --transport http remote-task-board ${window.location.origin}/api/mcp --header "Authorization: Bearer ${revealed}"`
    : "";

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-4" aria-label="Create API token">
        <div className="space-y-1">
          <label htmlFor="token-name" className="text-sm font-medium">
            Token name
          </label>
          <Input
            id="token-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            required
            placeholder="e.g. Claude Code on laptop"
            className="w-64"
          />
        </div>
        <div className="space-y-1">
          <label id="token-access-label" className="text-sm font-medium">
            Access
          </label>
          <Select items={ACCESS_LABELS} value={access} onValueChange={(v) => setAccess((v ?? "READ_ONLY") as Access)}>
            <SelectTrigger className="min-w-[150px]" aria-labelledby="token-access-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="READ_ONLY">{ACCESS_LABELS.READ_ONLY}</SelectItem>
              <SelectItem value="READ_WRITE">{ACCESS_LABELS.READ_WRITE}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <label id="token-expiry-label" className="text-sm font-medium">
            Expires in
          </label>
          <Select items={EXPIRY_LABELS} value={expiry} onValueChange={(v) => setExpiry((v ?? "30") as Expiry)}>
            <SelectTrigger className="min-w-[120px]" aria-labelledby="token-expiry-label">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(EXPIRY_LABELS) as Expiry[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {EXPIRY_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" disabled={isSubmitting || name.trim().length === 0}>
          {isSubmitting ? "Creating..." : "Create token"}
        </Button>
      </form>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {revealed && (
        <section
          aria-label="New API token"
          className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-4"
        >
          <p role="status" className="text-sm font-medium">
            Copy your new token now. You won&apos;t see this again.
          </p>
          <div className="flex items-center gap-2">
            <code data-testid="new-token" className="flex-1 break-all rounded bg-muted px-2 py-1 text-xs">
              {revealed}
            </code>
            <Button type="button" variant="outline" size="sm" onClick={() => copyText(revealed, "Token")}>
              <Copy className="h-3.5 w-3.5" /> Copy token
            </Button>
          </div>
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">Add it to Claude Code:</p>
            <div className="flex items-start gap-2">
              <code data-testid="claude-command" className="flex-1 break-all rounded bg-muted px-2 py-1 text-xs">
                {command}
              </code>
              <Button type="button" variant="outline" size="sm" onClick={() => copyText(command, "Command")}>
                <Copy className="h-3.5 w-3.5" /> Copy command
              </Button>
            </div>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => setRevealed(null)}>
            Done
          </Button>
        </section>
      )}
    </div>
  );
}
