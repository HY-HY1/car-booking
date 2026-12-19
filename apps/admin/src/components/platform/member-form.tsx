"use client";

import { useActionState } from "react";
import { addMemberAction, type AddMemberState } from "@/app/admin/businesses/[slug]/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CopyText } from "./copy-text";
import { Select } from "@/components/ui/select";
import { ROLE_KEYS, ROLES } from "@leadgen/core/team/access";

export function MemberForm({ slug }: { slug: string }) {
  const [state, formAction, pending] = useActionState<AddMemberState, FormData>(addMemberAction.bind(null, slug), {});

  return (
    <div className="grid gap-3">
      <form action={formAction} className="flex flex-wrap items-end gap-2">
        <div className="grid min-w-56 flex-1 gap-1.5">
          <label htmlFor="member-email" className="text-sm font-medium">
            Add a person
          </label>
          <Input id="member-email" name="email" type="email" placeholder="name@example.com" required />
        </div>
        <Select name="role" defaultValue="admin" aria-label="Role" className="w-32">
          {ROLE_KEYS.map((key) => (
            <option key={key} value={key}>
              {ROLES[key].label}
            </option>
          ))}
        </Select>
        <Button type="submit" disabled={pending}>
          {pending ? "Adding…" : "Add"}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">Adding someone as Owner hands them the business; the current owner becomes an Admin.</p>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      {state.added && (
        <div className="grid gap-2 rounded-lg border p-3 text-sm">
          <p>
            {state.added.alreadyMember ? `${state.added.email} was already on this business.` : `${state.added.email} added.`}
          </p>
          {state.added.tempPassword ? (
            <>
              <p className="text-xs text-muted-foreground">
                New login created. Temporary password, shown only now:
              </p>
              <CopyText value={state.added.tempPassword} label="temporary password" />
            </>
          ) : (
            <p className="text-xs text-muted-foreground">They already had an account, so their password is unchanged.</p>
          )}
        </div>
      )}
    </div>
  );
}
