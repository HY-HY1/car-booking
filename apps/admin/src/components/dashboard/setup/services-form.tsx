"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { formatDuration } from "@leadgen/core/booking/config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { poundsInput } from "@/lib/pricing-fields";
import { Field, SaveForm, type Action } from "../form-kit";

// The setup wizard's services: the few things each one needs to be booked,
// in one list. Size prices, photos and each service's own page are under
// Pricing, and are kept as they are when saved from here.

export type QuickService = {
  id: string;
  name: string;
  description: string | null;
  base_price_pence: number;
  duration_mins: number;
};

type Row = { key: string; id: string | null; name: string; description: string; price: string; duration: number };

const DURATIONS = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480, 600, 720];
const MAX_ROWS = 12;

const blank = (): Row => ({ key: crypto.randomUUID(), id: null, name: "", description: "", price: "", duration: 120 });

export function SetupServicesForm({ services, action, readOnly }: { services: QuickService[]; action: Action; readOnly: boolean }) {
  const [rows, setRows] = useState<Row[]>(() =>
    services.length
      ? services.map((s) => ({
          key: s.id,
          id: s.id,
          name: s.name,
          description: s.description ?? "",
          price: poundsInput(s.base_price_pence),
          duration: s.duration_mins,
        }))
      : [blank()],
  );
  const [removed, setRemoved] = useState<string[]>([]);
  const update = (key: string, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <SaveForm action={action} readOnly={readOnly}>
      {(errors) => (
        <>
          <ol className="grid gap-3">
            {rows.map((row, i) => {
              const durations = DURATIONS.includes(row.duration) ? DURATIONS : [...DURATIONS, row.duration].sort((a, b) => a - b);
              return (
                <li key={row.key} className="grid gap-4 rounded-xl border bg-card p-4">
                  <input type="hidden" name="service_id" value={row.id ?? "new"} />
                  <div className="grid gap-4 @lg:grid-cols-[minmax(0,1fr)_8rem_10rem]">
                    <Field label="Service" name={`service_name_${i}`} error={errors[`service_name_${i}`]}>
                      <Input
                        name="service_name"
                        value={row.name}
                        onChange={(e) => update(row.key, { name: e.target.value })}
                        placeholder="e.g. Full valet"
                        maxLength={100}
                        autoComplete="off"
                      />
                    </Field>
                    <Field label="Price from" name={`service_price_${i}`} error={errors[`service_price_${i}`]}>
                      <MoneyInput
                        name="service_price"
                        value={row.price}
                        onChange={(e) => update(row.key, { price: e.target.value })}
                        placeholder="0"
                      />
                    </Field>
                    <Field label="Takes about" name={`service_duration_${i}`} error={errors[`service_duration_${i}`]}>
                      <Select
                        name="service_duration"
                        value={row.duration}
                        onChange={(e) => update(row.key, { duration: Number(e.target.value) })}
                      >
                        {durations.map((m) => (
                          <option key={m} value={m}>
                            {formatDuration(m)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <div className="flex items-end gap-3">
                    <Field
                      label="What's included"
                      name={`service_description_${i}`}
                      error={errors[`service_description_${i}`]}
                      className="min-w-0 flex-1"
                    >
                      <Input
                        name="service_description"
                        value={row.description}
                        onChange={(e) => update(row.key, { description: e.target.value })}
                        placeholder="e.g. Hand wash, wheels, glass and a full interior clean"
                        maxLength={300}
                        autoComplete="off"
                      />
                    </Field>
                    {rows.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${row.name || "this service"}`}
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => {
                          setRows((all) => all.filter((r) => r.key !== row.key));
                          if (row.id) setRemoved((ids) => [...ids, row.id!]);
                        }}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {removed.map((id) => (
            <input key={id} type="hidden" name="service_removed" value={id} />
          ))}
          <div className="flex flex-wrap items-center gap-3">
            {rows.length < MAX_ROWS && (
              <Button type="button" variant="outline" onClick={() => setRows((all) => [...all, blank()])}>
                <Plus /> Add a service
              </Button>
            )}
            {removed.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Removed services are hidden from your booking page, not deleted. They stay under Pricing.
              </p>
            )}
          </div>
        </>
      )}
    </SaveForm>
  );
}
