"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { completeStepAction } from "@/app/app/[tenant]/setup/actions";
import { Button } from "@/components/ui/button";
import { askToConfirm } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { hasUnsavedChanges } from "../unsaved-changes";

// One step of the setup wizard, around the dashboard's own forms. Each form on
// the step joins it (SaveForm does, and so does the coverage map), hiding its
// own Save button: the step's Continue saves every form that's changed, in
// page order, and moves on only once they've all saved. A form that turns
// something down stays on the step with its errors showing.

export type WizardEntry = {
  element: () => Element | null;
  // Whether it has anything to save.
  changed: () => boolean;
  // Saves; true once it's saved, false when it couldn't (its errors show).
  save: () => Promise<boolean>;
};

type Wizard = {
  register: (entry: WizardEntry) => () => void;
  // Continue, as the step's button does: what Enter in a form does too.
  next: () => void;
  // Saves every changed form without moving on; true if they all saved.
  saveAll: () => Promise<boolean>;
};

const WizardContext = createContext<Wizard | null>(null);

export const useWizard = () => useContext(WizardContext);

// Joins the step's Continue while `enabled`. The entry is read when Continue
// runs, so it can close over the latest state.
export function useWizardForm(entry: WizardEntry, enabled = true) {
  const wizard = useWizard();
  const latest = useRef(entry);
  useEffect(() => {
    latest.current = entry;
  });
  useEffect(() => {
    if (!wizard || !enabled) return;
    return wizard.register({
      element: () => latest.current.element(),
      changed: () => latest.current.changed(),
      save: () => latest.current.save(),
    });
  }, [wizard, enabled]);
  return Boolean(wizard) && enabled;
}

const inPageOrder = (a: WizardEntry, b: WizardEntry) => {
  const x = a.element();
  const y = b.element();
  if (!x || !y) return 0;
  return x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
};

export function WizardStep({
  slug,
  step,
  nextHref,
  backHref,
  optional,
  continueLabel = "Continue",
  children,
}: {
  slug: string;
  step: string;
  nextHref: string;
  backHref: string | null;
  // Shows Skip beside Continue.
  optional: boolean;
  continueLabel?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const entries = useRef(new Set<WizardEntry>());
  const [busy, setBusy] = useState<"continue" | "skip" | null>(null);
  const running = useRef(false);

  const saveAll = useCallback(async () => {
    for (const entry of [...entries.current].sort(inPageOrder)) {
      if (!entry.changed()) continue;
      if (await entry.save()) continue;
      const el = entry.element();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus({ preventScroll: true });
      return false;
    }
    return true;
  }, []);

  const go = useCallback(
    async (skip: boolean) => {
      if (running.current) return;
      running.current = true;
      setBusy(skip ? "skip" : "continue");
      try {
        if (!skip && !(await saveAll())) return;
        // Anything typed that doesn't save with Continue, like an address
        // not added yet, or everything when skipping.
        if (hasUnsavedChanges()) {
          const leave = await askToConfirm({
            title: skip ? "Skip without saving?" : "Continue without saving everything?",
            description: skip
              ? "What you've changed on this step won't be saved."
              : "Something on this step has its own button and hasn't been saved.",
            confirmLabel: skip ? "Skip" : "Continue anyway",
            cancelLabel: "Stay here",
          });
          if (!leave) return;
        }
        const result = await completeStepAction(slug, step);
        if (result?.message) {
          toast.error(result.message);
          return;
        }
        router.push(nextHref);
      } catch (error) {
        console.error("Setup step failed", error);
        toast.error("Couldn't move on. Check your connection and try again.");
      } finally {
        running.current = false;
        setBusy(null);
      }
    },
    [router, saveAll, slug, step, nextHref],
  );

  const wizard = useMemo<Wizard>(
    () => ({
      register: (entry) => {
        entries.current.add(entry);
        return () => {
          entries.current.delete(entry);
        };
      },
      next: () => void go(false),
      saveAll,
    }),
    [go, saveAll],
  );

  return (
    <WizardContext.Provider value={wizard}>
      <div className="grid gap-8">{children}</div>
      <div className="sticky bottom-0 z-10 -mx-4 mt-10 flex items-center gap-3 border-t bg-background/95 px-4 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:-mx-8 sm:px-8">
        {backHref ? (
          <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Back
          </Link>
        ) : (
          <span />
        )}
        <div className="ml-auto flex items-center gap-2">
          {optional && (
            <Button type="button" variant="ghost" size="lg" disabled={busy !== null} onClick={() => void go(true)}>
              {busy === "skip" ? "Skipping…" : "Skip for now"}
            </Button>
          )}
          <Button type="button" size="lg" disabled={busy !== null} onClick={() => void go(false)}>
            {busy === "continue" ? "Saving…" : continueLabel}
            {busy !== "continue" && <ArrowRight />}
          </Button>
        </div>
      </div>
    </WizardContext.Provider>
  );
}

// A submit button for a form that leaves the dashboard (Connect Stripe):
// saves what's been changed on the step first, so nothing typed is lost.
export function SaveFirstButton(props: React.ComponentProps<typeof Button>) {
  const wizard = useWizard();
  const [saving, setSaving] = useState(false);
  return (
    <Button
      type="submit"
      {...props}
      disabled={props.disabled || saving}
      onClick={async (e) => {
        if (!wizard) return;
        e.preventDefault();
        const form = e.currentTarget.form;
        setSaving(true);
        const saved = await wizard.saveAll();
        setSaving(false);
        if (saved) form?.requestSubmit();
      }}
    />
  );
}
