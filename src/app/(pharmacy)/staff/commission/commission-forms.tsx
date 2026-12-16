"use client";

import { Pencil, Settings2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import type { CommissionMethod } from "@/db/schema";
import { useT } from "@/i18n/client";
import { saveCommissionSettings, saveStaffRate } from "./actions";

/** The usual rates; anything else is "Other". */
const PRESETS = [1, 2, 3, 4];

/** Pencil next to a person's rate: default, 1–4% or another figure. Admins only. */
export function StaffRateButton({
  userId,
  name,
  pct,
  defaultPct,
}: {
  userId: string;
  name: string;
  /** The person's own rate; null = the default. */
  pct: number | null;
  defaultPct: number;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const initial = pct === null ? "default" : PRESETS.includes(pct) ? String(pct) : "other";
  const [choice, setChoice] = useState(initial);
  const { onSubmit, pending, errors } = useFormAction(saveStaffRate, { onSuccess: () => setOpen(false) });

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t("commission.editRate")}
        title={t("commission.editRate")}
        onClick={() => {
          setChoice(initial);
          setOpen(true);
        }}
      >
        <Pencil />
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("commission.rateTitle", { name })} size="sm">
        <form onSubmit={onSubmit} className="grid gap-4">
          <input type="hidden" name="userId" value={userId} />
          <Field label={t("commission.rate")} htmlFor="rateChoice">
            <Select id="rateChoice" name="choice" value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="default">{t("commission.rateDefault", { pct: defaultPct })}</option>
              {PRESETS.map((p) => (
                <option key={p} value={String(p)}>
                  {p}%
                </option>
              ))}
              <option value="other">{t("commission.rateOther")}</option>
            </Select>
          </Field>
          {choice === "other" && (
            <Field label={t("commission.rateOtherLabel")} htmlFor="customPct" error={errors.customPct} required>
              <Input
                id="customPct"
                name="customPct"
                type="number"
                inputMode="decimal"
                min={0}
                max={100}
                step="0.01"
                defaultValue={pct ?? ""}
                required
                autoFocus
              />
            </Field>
          )}
          <ModalFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("common.saving") : t("common.save")}
            </Button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}

/** "Commission settings": method, default rate and each branch's shop-split rate. Admins only. */
export function CommissionSettingsButton({
  method,
  defaultPct,
  branches,
}: {
  method: CommissionMethod;
  defaultPct: number;
  branches: { id: string; name: string; pct: number | null }[];
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<CommissionMethod>(method);
  const { onSubmit, onChange, pending, errors } = useFormAction(saveCommissionSettings, {
    onSuccess: () => setOpen(false),
  });

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setSelected(method);
          setOpen(true);
        }}
      >
        <Settings2 />
        {t("commission.settings")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("commission.settings")}>
        <form onSubmit={onSubmit} onChange={onChange} className="grid gap-4">
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">{t("commission.methodLabel")}</legend>
            {(
              [
                ["own_sales", "commission.methodOwn", "commission.methodOwnHint"],
                ["shop_split", "commission.methodShop", "commission.methodShopHint"],
              ] as const
            ).map(([value, label, hint]) => (
              <label key={value} className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
                <input
                  type="radio"
                  name="commissionMethod"
                  value={value}
                  checked={selected === value}
                  onChange={() => setSelected(value)}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span>
                  <span className="font-medium">{t(label)}</span>
                  <span className="block text-xs text-muted-foreground">{t(hint)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Field
            label={t("commission.defaultPct")}
            htmlFor="defaultCommissionPct"
            error={errors.defaultCommissionPct}
            hint={t("commission.defaultPctHint")}
            required
          >
            <Input
              id="defaultCommissionPct"
              name="defaultCommissionPct"
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step="0.01"
              defaultValue={defaultPct}
              required
            />
          </Field>
          {selected === "shop_split" &&
            branches.map((branch) => (
              <Field
                key={branch.id}
                label={t("commission.branchPct", { branch: branch.name })}
                htmlFor={`branchPct_${branch.id}`}
                error={errors[`branchPct_${branch.id}`]}
                hint={t("commission.branchPctHint")}
              >
                <Input
                  id={`branchPct_${branch.id}`}
                  name={`branchPct_${branch.id}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  step="0.01"
                  defaultValue={branch.pct ?? ""}
                />
              </Field>
            ))}
          <ModalFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("common.saving") : t("common.save")}
            </Button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
