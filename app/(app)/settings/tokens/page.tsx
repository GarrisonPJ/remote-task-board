/** API tokens settings page — Server Component listing the caller's personal access tokens. */

import Link from "next/link";
import { redirect } from "next/navigation";
import { getUserFromSession } from "@/lib/auth";
import { listApiTokens } from "@/services/api-token.service";
import { Badge } from "@/components/ui/badge";
import { CreateTokenForm } from "@/components/settings/CreateTokenForm";
import { ACCESS_LABELS } from "@/components/settings/token-labels";
import { RevokeTokenButton } from "@/components/settings/RevokeTokenButton";

const fmt = (iso: string) => iso.slice(0, 16).replace("T", " ") + " UTC";

export default async function ApiTokensPage() {
  const user = await getUserFromSession();
  if (!user) redirect("/login");

  const tokens = await listApiTokens(user.id);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href="/dashboard" className="hover:underline">Dashboard</Link>
          {" / "}
          <span>Settings</span>
        </p>
        <h1 className="text-2xl font-bold mt-1">API tokens</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Personal access tokens let tools such as Claude Code use the MCP endpoint on your behalf.
          A token can never do more than your workspace roles allow.
        </p>
      </div>

      <CreateTokenForm />

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <caption className="sr-only">Your API tokens</caption>
          <thead className="bg-muted/50 text-left">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Name</th>
              <th scope="col" className="px-3 py-2 font-medium">Token</th>
              <th scope="col" className="px-3 py-2 font-medium">Access</th>
              <th scope="col" className="px-3 py-2 font-medium">Created</th>
              <th scope="col" className="px-3 py-2 font-medium">Last used</th>
              <th scope="col" className="px-3 py-2 font-medium">Expires</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {tokens.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">
                  No API tokens yet.
                </td>
              </tr>
            )}
            {tokens.map((t) => (
              <tr key={t.id} className="border-t" data-testid="token-row">
                <td className="px-3 py-2 font-medium">{t.name}</td>
                <td className="px-3 py-2 font-mono text-xs">{t.prefix}…</td>
                <td className="px-3 py-2">{ACCESS_LABELS[t.access]}</td>
                <td className="px-3 py-2">{fmt(t.createdAt)}</td>
                <td className="px-3 py-2">{t.lastUsedAt ? fmt(t.lastUsedAt) : "Never"}</td>
                <td className="px-3 py-2">{fmt(t.expiresAt)}</td>
                <td className="px-3 py-2">
                  <Badge variant={t.status === "ACTIVE" ? "default" : t.status === "REVOKED" ? "destructive" : "secondary"}>
                    {t.status === "ACTIVE" ? "Active" : t.status === "REVOKED" ? "Revoked" : "Expired"}
                  </Badge>
                </td>
                <td className="px-3 py-2 text-right">
                  {t.status === "ACTIVE" && <RevokeTokenButton tokenId={t.id} tokenName={t.name} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
