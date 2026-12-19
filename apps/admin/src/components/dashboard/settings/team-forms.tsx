"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useUnsavedChanges } from "../unsaved-changes";
import { Crown, Trash2 } from "lucide-react";
import { ROLES, type Role } from "@leadgen/core/team/access";
import {
  changeRoleAction,
  linkStaffAction,
  removeMemberAction,
  transferOwnershipAction,
  type AddMemberState,
} from "@/app/app/[tenant]/team/access/actions";
import { CopyText } from "@/components/platform/copy-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Radio } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/toast";
import { askToConfirm } from "@/components/ui/confirm-dialog";
import { Badge } from "@/components/ui/badge";

// Team → Logins & access.

export function AddMemberForm({
  action,
  loginUrl,
  levels,
}: {
  action: (state: AddMemberState, formData: FormData) => Promise<AddMemberState>;
  loginUrl: string;
  // The levels the person adding may give.
  levels: Role[];
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [role, setRole] = useState<Role>(levels.includes("employee") ? "employee" : levels[0]);
  const e = state.errors ?? {};
  const form = useRef<HTMLFormElement>(null);
  const markSaved = useUnsavedChanges(form);
  useEffect(() => {
    if (!state.errors) markSaved();
  }, [state, markSaved]);

  return (
    <div className="grid gap-4">
      <form ref={form} action={formAction} className="grid gap-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email" name="email" error={e.email}>
            <Input name="email" type="email" autoComplete="off" />
          </Field>
          <Field label="Name (optional)" name="name" error={e.name}>
            <Input name="name" autoComplete="off" />
          </Field>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Access level</legend>
          {levels.map((k) => (
            <Radio
              key={k}
              name="role"
              value={k}
              checked={role === k}
              onChange={() => setRole(k)}
            >
              <span>
                {ROLES[k].label}
                <span className="block text-muted-foreground">{ROLES[k].detail}</span>
              </span>
            </Radio>
          ))}
          {e.role && <p className="text-sm text-destructive">{e.role}</p>}
        </fieldset>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={pending}>
            {pending ? "Adding…" : "Give access"}
          </Button>
          {state.message && <p className="text-sm text-destructive">{state.message}</p>}
        </div>
      </form>

      {state.added && (
        <div role="status" className="grid gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
          {state.added.tempPassword ? (
            <>
              <p>
                {state.added.email} can now sign in at {loginUrl} with this temporary password. It&apos;s shown once:
                send it to them privately, and ask them to change it under Settings → Account.
              </p>
              <CopyText value={state.added.tempPassword} label="temporary password" />
            </>
          ) : (
            <p>
              {state.added.email} already has an account, so they sign in with their own password at {loginUrl}. They&apos;ll
              see this business when they do.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function MemberRow({
  slug,
  member,
  isYou,
  levels,
  canRemove,
  canMakeOwner,
  canLinkStaff,
  staff,
}: {
  slug: string;
  member: { userId: string; email: string; name: string | null; role: Role; lastSeen: string | null; staffId: string | null };
  isYou: boolean;
  // The levels the viewer may move them between (none: shown, not changeable).
  levels: Role[];
  canRemove: boolean;
  canMakeOwner: boolean;
  canLinkStaff: boolean;
  staff: { id: string; name: string; active: boolean }[];
}) {
  const [pending, startTransition] = useTransition();
  const who = member.name ?? member.email;
  const choices = levels.includes(member.role) ? levels : [member.role, ...levels];
  const linked = staff.find((s) => s.id === member.staffId);

  return (
    <li className="grid gap-3 rounded-xl border bg-card p-4">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
        <div className="min-w-0">
          <p className="truncate font-medium">
            {member.name ?? member.email}
            {isYou && <Badge className="ml-2">You</Badge>}
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {member.name && `${member.email} · `}
            {member.lastSeen ? `Last signed in ${member.lastSeen}` : "Hasn't signed in yet"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {levels.length > 0 ? (
            <Select
              aria-label={`Access level for ${who}`}
              defaultValue={member.role}
              disabled={pending}
              onChange={async (e) => {
                const next = e.target.value;
                const select = e.target;
                if (
                  isYou &&
                  !(await askToConfirm({
                    title: "Change your own access?",
                    description: "You may lose some of the controls you have now, including this page.",
                    confirmLabel: "Change access",
                    destructive: true,
                  }))
                ) {
                  select.value = member.role;
                  return;
                }
                startTransition(async () => {
                  const { message } = await changeRoleAction(slug, member.userId, next);
                  if (message) {
                    toast.error(message);
                    select.value = member.role;
                  } else {
                    toast.success("Access level changed");
                  }
                });
              }}
              className="w-auto"
            >
              {choices.map((k) => (
                <option key={k} value={k} disabled={!levels.includes(k)}>
                  {ROLES[k].label}
                </option>
              ))}
            </Select>
          ) : (
            <Badge>{ROLES[member.role]?.label ?? member.role}</Badge>
          )}
          {canMakeOwner && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={async () => {
                const confirmed = await askToConfirm({
                  title: `Make ${who} the owner?`,
                  description:
                    "They'll handle billing, payouts and closing the account, and can remove people. You become an admin, and only they can make you the owner again.",
                  confirmLabel: "Hand over",
                  destructive: true,
                });
                if (!confirmed) return;
                startTransition(async () => {
                  const { message } = await transferOwnershipAction(slug, member.userId);
                  if (message) toast.error(message);
                  else toast.success(`${who} is now the owner`);
                });
              }}
            >
              <Crown /> Make owner
            </Button>
          )}
          {canRemove && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-destructive"
              disabled={pending}
              onClick={async () => {
                const confirmed = await askToConfirm({
                  title: `Remove ${who}'s access?`,
                  description: "They won't be able to open this business any more. Their own account isn't deleted.",
                  confirmLabel: "Remove access",
                  destructive: true,
                });
                if (!confirmed) return;
                startTransition(async () => {
                  const { message } = await removeMemberAction(slug, member.userId);
                  if (message) toast.error(message);
                  else toast.success("Access removed");
                });
              }}
            >
              <Trash2 /> Remove
            </Button>
          )}
        </div>
      </div>
      {member.role === "employee" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Their jobs:</span>
          {canLinkStaff ? (
            <Select
              aria-label={`Staff entry ${who} works as`}
              defaultValue={member.staffId ?? ""}
              disabled={pending}
              onChange={(e) => {
                const select = e.target;
                const next = select.value;
                startTransition(async () => {
                  const { message } = await linkStaffAction(slug, member.userId, next);
                  if (message) {
                    toast.error(message);
                    select.value = member.staffId ?? "";
                  } else {
                    toast.success(next ? "Linked" : "Unlinked");
                  }
                });
              }}
              className="h-8 w-auto"
            >
              <option value="">Not linked: they see no jobs</option>
              {staff
                .filter((s) => s.active || s.id === member.staffId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    Jobs given to {s.name}
                  </option>
                ))}
            </Select>
          ) : (
            <span>{linked ? `Jobs given to ${linked.name}` : "Not linked: they see no jobs"}</span>
          )}
        </div>
      )}
    </li>
  );
}
