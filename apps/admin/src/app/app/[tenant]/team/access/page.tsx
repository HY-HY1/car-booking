import type { Metadata } from "next";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import {
  assignableRoles,
  can,
  canRemoveMember,
  canTransferOwnership,
  ROLE_KEYS,
  ROLE_SUMMARY,
  ROLES,
} from "@leadgen/core/team/access";
import { listTeam } from "@leadgen/core/team/members";
import { AddMemberForm, MemberRow } from "@/components/dashboard/settings/team-forms";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireAccess } from "@/lib/auth";
import { addMemberAction } from "./actions";
import { appUrl } from "@/lib/urls";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@leadgen/core/dates";

export const metadata: Metadata = { title: "Logins & access" };

const lastSeen = (iso: string | null) =>
  iso ? formatDate(iso) : null;

export default async function TeamAccessPage({ params }: PageProps<"/app/[tenant]/team/access">) {
  const { tenant: slug } = await params;
  const { tenant, user, role: myRole, can: allowed } = await requireAccess(slug, "settings.view");
  const canInvite = allowed("team.invite");
  // RLS limits the read to this business.
  const supabase = await createClient();
  const [team, staffResult] = await Promise.all([
    listTeam(tenant.id),
    supabase.from("staff").select("id, name, active").eq("tenant_id", tenant.id).order("sort_order").order("created_at"),
  ]);
  if (staffResult.error) throw staffResult.error;
  const staff = staffResult.data.map((s) => ({ id: s.id as string, name: s.name as string, active: s.active as boolean }));

  return (
    <div className="grid max-w-3xl gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Who can log in</CardTitle>
          <CardDescription>
            Everyone has their own login and password, and sees only what their access level allows.{" "}
            {myRole === "owner"
              ? "Change a level or remove someone at any time; it applies on their next click."
              : canInvite
                ? "You can give people access and move them between Manager and Employee. Only the owner can remove someone."
                : "Only the owner and admins can change these."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-3">
            {team.map((m) => (
              <MemberRow
                key={m.userId}
                slug={slug}
                member={{ ...m, lastSeen: lastSeen(m.lastSignInAt) }}
                isYou={m.userId === user.id}
                levels={assignableRoles(myRole, m.role)}
                canRemove={canRemoveMember(myRole, m.role)}
                canMakeOwner={canTransferOwnership(myRole, m.role)}
                canLinkStaff={canInvite}
                staff={staff}
              />
            ))}
          </ul>
        </CardContent>
      </Card>

      {canInvite && (
        <Card>
          <CardHeader>
            <CardTitle>Give someone access</CardTitle>
            <CardDescription>
              They get their own login. If they already use this app (for another business, say), they keep their
              password. Adding an employee? Put them on the{" "}
              <Link href={appUrl(`/${slug}/team`)} className="underline underline-offset-4">
                Staff
              </Link>{" "}
              list too, then pick that entry next to their name above, so they see the jobs given to them.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AddMemberForm
              action={addMemberAction.bind(null, slug)}
              loginUrl={appUrl("/login", { absolute: true })}
              levels={assignableRoles(myRole, null)}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>What each level can do</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead>
              <tr className="text-muted-foreground">
                <th className="py-2 pr-3 font-medium" />
                {ROLE_KEYS.map((r) => (
                  <th key={r} className="px-2 py-2 text-center font-medium">
                    {ROLES[r].label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROLE_SUMMARY.map((row) => (
                <tr key={row.label} className="border-t">
                  <td className="py-2 pr-3">{row.label}</td>
                  {ROLE_KEYS.map((r) => (
                    <td key={r} className="px-2 py-2 text-center">
                      {can(r, row.permission) ? (
                        <Check className="mx-auto size-4 text-emerald-600 dark:text-emerald-400" aria-label="Yes" />
                      ) : (
                        <Minus className="mx-auto size-4 text-muted-foreground" aria-label="No" />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted-foreground">
            Managers can see settings and prices but not change them. Employees see only the jobs assigned to the
            staff entry linked to their login (pick it next to their name above), and can mark them done or a no-show;
            cancelling a job is for a manager.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
