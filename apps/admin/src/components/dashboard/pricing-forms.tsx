"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { formatDuration, formatPence, type ConditionTier } from "@leadgen/core/booking/config";
import { PHOTO_PRICING } from "@leadgen/core/booking/photo-pricing";
import type { SaveState } from "@/app/app/[tenant]/pricing/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { poundsInput, type EditableAddOn, type EditableService, type PricingRules } from "@/lib/pricing-fields";
import {
  AddRow,
  Check,
  DeleteButton,
  Field,
  Row,
  SaveForm,
  type Action,
  type Errors,
} from "./form-kit";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox, Radio } from "@/components/ui/checkbox";

// ------------------------------------------------------------------ extras

export function AddOnEditor({
  addOn,
  services,
  action,
  deleteAction,
  readOnly,
}: {
  addOn: EditableAddOn;
  services: EditableService[];
  action: Action;
  deleteAction: () => Promise<SaveState>;
  readOnly: boolean;
}) {
  const goesWith = addOn.service_ids
    ? services.filter((s) => addOn.service_ids!.includes(s.id)).map((s) => s.name).join(", ") || "no services"
    : "all services";
  return (
    <Row
      title={addOn.name}
      hidden={!addOn.active}
      summary={`+${formatPence(addOn.price_pence)}${addOn.duration_mins ? ` · +${formatDuration(addOn.duration_mins)}` : ""} · ${goesWith}`}
    >
      <SaveForm action={action} readOnly={readOnly} extra={<DeleteButton what={addOn.name} action={deleteAction} />}>
        {(errors) => <AddOnFields addOn={addOn} services={services} errors={errors} />}
      </SaveForm>
    </Row>
  );
}

export function NewAddOn({ services, action, readOnly }: { services: EditableService[]; action: Action; readOnly: boolean }) {
  if (readOnly) return null;
  return (
    <AddRow label="Add an extra">
      {(close) => (
        <SaveForm action={action} resetOnSave onSaved={close} submitLabel="Add extra">
          {(errors) => <AddOnFields services={services} errors={errors} />}
        </SaveForm>
      )}
    </AddRow>
  );
}

function AddOnFields({ addOn, services, errors }: { addOn?: EditableAddOn; services: EditableService[]; errors: Errors }) {
  const [some, setSome] = useState(Boolean(addOn?.service_ids));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem_8rem]">
        <Field label="Name" name="name" error={errors.name}>
          <Input name="name" defaultValue={addOn?.name} />
        </Field>
        <Field label="Price" name="price" error={errors.price}>
          <MoneyInput name="price" inputMode="decimal" defaultValue={addOn ? poundsInput(addOn.price_pence) : ""} />
        </Field>
        <Field label="Extra mins" name="duration_mins" error={errors.duration_mins}>
          <Input name="duration_mins" inputMode="numeric" defaultValue={addOn?.duration_mins || ""} placeholder="0" />
        </Field>
      </div>
      <Field label="Description" name="description" error={errors.description}>
        <Textarea name="description" rows={2} defaultValue={addOn?.description ?? ""} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Goes with</legend>
        <div className="flex gap-4 text-sm">
          <Radio name="applies_to" value="all" checked={!some} onChange={() => setSome(false)}>
            Every service
          </Radio>
          <Radio name="applies_to" value="some" checked={some} onChange={() => setSome(true)}>
            Only some
          </Radio>
        </div>
        {some && (
          <div className="flex flex-wrap gap-x-5 gap-y-2 rounded-lg border p-3">
            {services.map((s) => (
              <Check
                key={s.id}
                name="service_ids"
                value={s.id}
                label={s.name}
                defaultChecked={addOn?.service_ids?.includes(s.id) ?? false}
              />
            ))}
          </div>
        )}
        {errors.service_ids && <p className="text-sm text-destructive">{errors.service_ids}</p>}
      </fieldset>
      <Check name="active" label="Show on booking page" defaultChecked={addOn?.active ?? true} />
    </>
  );
}

// ------------------------------------------------------------------ rules

type TierRow = { key: string; label: string; uplift: string; extraMins: string; needsInspection: boolean };

function toRows(tiers: ConditionTier[]): TierRow[] {
  return tiers.map((t) => ({
    key: t.key,
    label: t.label,
    uplift: String(Math.round((t.multiplier - 1) * 1000) / 10),
    extraMins: String(t.extra_mins),
    needsInspection: t.needs_inspection,
  }));
}

function slugify(label: string) {
  return label.split(":")[0].toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "level";
}

export function RulesForm({ rules, action, readOnly }: { rules: PricingRules; action: Action; readOnly: boolean }) {
  const [tiers, setTiers] = useState<TierRow[]>(() => toRows(rules.condition_tiers));
  const update = (i: number, patch: Partial<TierRow>) =>
    setTiers((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  // Keys stay fixed once made, so old quotes still match; new levels get
  // one from their label.
  const serialised = JSON.stringify(
    tiers
      .filter((t) => t.label.trim())
      .map((t, i, all) => {
        let key = t.key || slugify(t.label);
        if (all.some((o, j) => j < i && (o.key || slugify(o.label)) === key)) key = `${key}_${i}`;
        return {
          key,
          label: t.label.trim(),
          multiplier: 1 + (Number(t.uplift) || 0) / 100,
          extra_mins: Math.max(0, Math.round(Number(t.extraMins) || 0)),
          needs_inspection: t.needsInspection,
        };
      }),
  );

  return (
    <SaveForm action={action} readOnly={readOnly} submitLabel="Save pricing rules">
      {(errors) => (
        <>
          <input type="hidden" name="condition_tiers" value={serialised} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Minimum charge" name="min_price" error={errors.min_price}>
              <MoneyInput name="min_price" inputMode="decimal" placeholder="0" defaultValue={rules.min_price_pence ? poundsInput(rules.min_price_pence) : ""} />
            </Field>
            {rules.offers_mobile && (
              <Field label="Mobile call-out fee" name="mobile_surcharge" error={errors.mobile_surcharge}>
                <MoneyInput
                  name="mobile_surcharge"
                  inputMode="decimal"
                  placeholder="0"
                  defaultValue={rules.mobile_surcharge_pence ? poundsInput(rules.mobile_surcharge_pence) : ""}
                />
              </Field>
            )}
            {rules.offers_mobile && (
              <Field label="Travel fee per mile" name="travel_per_mile" error={errors.travel_per_mile}>
                <MoneyInput
                  name="travel_per_mile"
                  inputMode="decimal"
                  placeholder="0"
                  defaultValue={rules.travel_fee?.pence_per_mile ? poundsInput(rules.travel_fee.pence_per_mile) : ""}
                />
              </Field>
            )}
            {rules.offers_mobile && (
              <Field label="Miles before it applies" name="travel_free_miles" error={errors.travel_free_miles}>
                <Input name="travel_free_miles" inputMode="numeric" placeholder="0" defaultValue={rules.travel_fee?.free_miles || ""} />
              </Field>
            )}
          </div>

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Condition levels</legend>
            <p className="mb-2 text-sm text-muted-foreground">
              {PHOTO_PRICING ? (
                <>
                  Customers aren&apos;t asked: the photos they add while booking are checked against these levels, so
                  describe what each one looks like, as &ldquo;Label: description&rdquo;. The uplift is added to the
                  service and size price (not extras), rounded to the pound. Without photos, or if they don&apos;t show
                  enough, the job is booked with no uplift and marked for you to check the car. With no levels, photos
                  aren&apos;t checked.
                </>
              ) : (
                <>
                  Charge more for a car in a worse state. Customers see these on each service&apos;s page but don&apos;t
                  pick one: online bookings have no uplift and are marked for you to confirm the price when you see the
                  car. You pick the level when you add a booking yourself. Write each as &ldquo;Label:
                  description&rdquo;. The uplift is added to the service and size price (not extras), rounded to the
                  pound.
                </>
              )}
            </p>
            {tiers.length > 0 && (
              <div className="relative overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Label</th>
                      <th className="px-3 py-2 font-medium">Uplift %</th>
                      <th className="px-3 py-2 font-medium">Extra mins</th>
                      <th className="px-3 py-2 font-medium">Owner prices it</th>
                      <th className="sr-only">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {tiers.map((t, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5">
                          <Input
                            value={t.label}
                            onChange={(e) => update(i, { label: e.target.value })}
                            aria-label="Label"
                            className="min-w-56"
                          />
                        </td>
                        <td className="px-3 py-1.5">
                          <Input
                            value={t.uplift}
                            inputMode="decimal"
                            onChange={(e) => update(i, { uplift: e.target.value })}
                            aria-label="Uplift percent"
                            disabled={t.needsInspection}
                            className="w-20"
                          />
                        </td>
                        <td className="px-3 py-1.5">
                          <Input
                            value={t.extraMins}
                            inputMode="numeric"
                            onChange={(e) => update(i, { extraMins: e.target.value })}
                            aria-label="Extra minutes"
                            disabled={t.needsInspection}
                            className="w-20"
                          />
                        </td>
                        <td className="px-3 py-1.5">
                          <Checkbox
                            checked={t.needsInspection}
                            onChange={(e) => update(i, { needsInspection: e.target.checked })}
                            aria-label="Needs inspection before pricing"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${t.label || "level"}`}
                            onClick={() => setTiers((rows) => rows.filter((_, j) => j !== i))}
                          >
                            <X />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="justify-self-start"
              onClick={() => setTiers((rows) => [...rows, { key: "", label: "", uplift: "0", extraMins: "0", needsInspection: false }])}
            >
              <Plus /> Add condition level
            </Button>
            {errors.condition_tiers && <p className="text-sm text-destructive">{errors.condition_tiers}</p>}
          </fieldset>
        </>
      )}
    </SaveForm>
  );
}
