"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useFormAction } from "@/components/ui/use-form-action";
import { FORM_GROUPS, REGULATORY_FLAGS } from "@/db/schema";
import { useT } from "@/i18n/client";
import type { ActionState } from "@/lib/action";
import { FLAG_LABEL } from "@/lib/legal-class-labels";
import { FORM_GROUP_LABEL } from "@/lib/sale-limit-labels";
import type { LimitRule } from "@/lib/sale-limits";
import { addIngredientFlag, saveLimitRule } from "./actions";

type EditableRule = LimitRule & { sourceNote: string | null };

/** "Add sale limit" button, or a pencil when editing one, with its dialog. */
export function LimitRuleButton({ rule }: { rule?: EditableRule }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { onSubmit, pending, errors } = useFormAction(saveLimitRule, { onSuccess: () => setOpen(false) });

  return (
    <>
      {rule ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("saleLimits.editLimit")}
          title={t("saleLimits.editLimit")}
          onClick={() => setOpen(true)}
        >
          <Pencil />
        </Button>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Plus />
          {t("saleLimits.addLimit")}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={rule ? t("saleLimits.editLimit") : t("saleLimits.addLimit")}
      >
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
          {rule && <input type="hidden" name="id" value={rule.id} />}
          <Field label={t("saleLimits.colFlag")} htmlFor="limit-flag" error={errors.flag} required>
            <Select id="limit-flag" name="flag" defaultValue={rule?.flag ?? "limit_tramadol"}>
              {REGULATORY_FLAGS.map((flag) => (
                <option key={flag} value={flag}>
                  {t(FLAG_LABEL[flag])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("saleLimits.colFormGroup")} htmlFor="limit-form" error={errors.formGroup} required>
            <Select id="limit-form" name="formGroup" defaultValue={rule?.formGroup ?? "any"}>
              {FORM_GROUPS.map((group) => (
                <option key={group} value={group}>
                  {t(FORM_GROUP_LABEL[group])}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t("saleLimits.maxUnits")}
            htmlFor="limit-units"
            error={errors.maxUnits}
            hint={t("saleLimits.noLimitHint")}
          >
            <Input id="limit-units" name="maxUnits" type="number" min={1} step={1} defaultValue={rule?.maxUnits ?? ""} />
          </Field>
          <Field
            label={t("saleLimits.maxVolumeMl")}
            htmlFor="limit-volume"
            error={errors.maxVolumeMl}
            hint={t("saleLimits.noLimitHint")}
          >
            <Input
              id="limit-volume"
              name="maxVolumeMl"
              type="number"
              min={1}
              step={1}
              defaultValue={rule?.maxVolumeMl ?? ""}
            />
          </Field>
          <Field
            label={t("saleLimits.minBuyerAge")}
            htmlFor="limit-age"
            error={errors.minBuyerAge}
            hint={t("saleLimits.noLimitHint")}
          >
            <Input id="limit-age" name="minBuyerAge" type="number" min={1} step={1} defaultValue={rule?.minBuyerAge ?? ""} />
          </Field>
          <Field label={t("saleLimits.sourceNote")} htmlFor="limit-source" error={errors.sourceNote}>
            <Input id="limit-source" name="sourceNote" maxLength={300} defaultValue={rule?.sourceNote ?? ""} />
          </Field>
          <Field
            label={t("saleLimits.messageTh")}
            htmlFor="limit-message-th"
            error={errors.messageTh}
            required
            className="sm:col-span-2"
          >
            <Textarea id="limit-message-th" name="messageTh" maxLength={500} required defaultValue={rule?.messageTh ?? ""} />
          </Field>
          <Field
            label={t("saleLimits.messageEn")}
            htmlFor="limit-message-en"
            error={errors.messageEn}
            required
            className="sm:col-span-2"
          >
            <Textarea id="limit-message-en" name="messageEn" maxLength={500} required defaultValue={rule?.messageEn ?? ""} />
          </Field>
          <div className="sm:col-span-2">
          <ModalFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("common.save")}
            </Button>
          </ModalFooter>
          </div>
        </form>
      </Modal>
    </>
  );
}

/** "Add ingredient" button and its dialog. */
export function AddIngredientButton() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { onSubmit, pending, errors } = useFormAction(addIngredientFlag, { onSuccess: () => setOpen(false) });

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus />
        {t("saleLimits.addIngredient")}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("saleLimits.addIngredient")}>
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t("saleLimits.ingredientWord")}
            htmlFor="ingredient-word"
            error={errors.ingredient}
            hint={t("saleLimits.ingredientWordHint")}
            required
            className="sm:col-span-2"
          >
            <Input id="ingredient-word" name="ingredient" maxLength={100} required autoFocus />
          </Field>
          <Field label={t("saleLimits.colFlag")} htmlFor="ingredient-flag" error={errors.flag} required>
            <Select id="ingredient-flag" name="flag" defaultValue="ky11">
              {REGULATORY_FLAGS.map((flag) => (
                <option key={flag} value={flag}>
                  {t(FLAG_LABEL[flag])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("saleLimits.colFormGroup")} htmlFor="ingredient-form" error={errors.formGroup} required>
            <Select id="ingredient-form" name="formGroup" defaultValue="any">
              {FORM_GROUPS.map((group) => (
                <option key={group} value={group}>
                  {t(FORM_GROUP_LABEL[group])}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t("saleLimits.sourceNote")}
            htmlFor="ingredient-source"
            error={errors.sourceNote}
            className="sm:col-span-2"
          >
            <Input id="ingredient-source" name="sourceNote" maxLength={300} />
          </Field>
          <div className="sm:col-span-2">
          <ModalFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("common.save")}
            </Button>
          </ModalFooter>
          </div>
        </form>
      </Modal>
    </>
  );
}

/** Switches a rule on or off at once (no dialog: it can be switched straight back). */
export function ActiveToggle({
  active,
  action,
}: {
  active: boolean;
  action: (active: boolean) => Promise<ActionState>;
}) {
  const t = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await action(!active);
          if (result?.ok) {
            if (result.message) toast.success(result.message);
            router.refresh();
          } else {
            toast.error(result?.message ?? t("common.somethingWrong"));
          }
        })
      }
    >
      {active ? t("saleLimits.switchOff") : t("saleLimits.switchOn")}
    </Button>
  );
}
