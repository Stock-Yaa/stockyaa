"use client";

import { FileSignature, NotebookPen, ShieldCheck, TriangleAlert } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useT } from "@/i18n/client";
import { PinInput } from "../cash-drawer/cash-inputs";
import { waivePrescription } from "./actions";
import type { PrescriptionPayload } from "./totals";

export type RxPharmacist = { id: string; name: string; hasPin: boolean };
export type Waiver = { token: string; name: string };

export const emptyPrescription = (patient?: { name: string; address: string | null } | null): PrescriptionPayload => ({
  prescriberName: "",
  prescriberAddress: "",
  prescriberLicense: "",
  patientName: patient?.name ?? "",
  patientAge: "",
  patientAddress: patient?.address ?? "",
});

/** Every required prescription field is filled in. */
export function prescriptionReady(rx: PrescriptionPayload | null): rx is PrescriptionPayload {
  return Boolean(
    rx &&
      rx.prescriberName.trim() &&
      rx.prescriberAddress.trim() &&
      rx.patientName.trim() &&
      rx.patientAge.trim() &&
      rx.patientAddress.trim(),
  );
}

/**
 * The register part of the payment panel (Module 5, section 7.4): the buyer's
 * full name for ข.ย.10 / 11 lines, and "Sold on prescription" for ข.ย.12. A
 * specially controlled drug turns the prescription on; switching it off needs
 * a pharmacist's PIN.
 */
export function RegisterSection({
  needsBuyer,
  buyerName,
  onBuyerName,
  showPrescription,
  hasSpecial,
  rxActive,
  prescription,
  waiver,
  onRxToggle,
  onEditPrescription,
  onUndoWaiver,
  disabled,
}: {
  needsBuyer: boolean;
  buyerName: string;
  onBuyerName: (name: string) => void;
  showPrescription: boolean;
  hasSpecial: boolean;
  rxActive: boolean;
  prescription: PrescriptionPayload | null;
  waiver: Waiver | null;
  onRxToggle: (on: boolean) => void;
  onEditPrescription: () => void;
  onUndoWaiver: () => void;
  disabled: boolean;
}) {
  const t = useT();
  if (!needsBuyer && !showPrescription) return null;
  const ready = prescriptionReady(prescription);
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      {needsBuyer && (
        <Field label={t("registers.buyerName")} htmlFor="pos-buyer" hint={t("registers.buyerNameHint")} required>
          <Input
            id="pos-buyer"
            value={buyerName}
            maxLength={200}
            placeholder={t("registers.buyerNamePlaceholder")}
            onChange={(e) => onBuyerName(e.target.value)}
            disabled={disabled}
            aria-invalid={!buyerName.trim()}
          />
        </Field>
      )}
      {showPrescription && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={rxActive}
              onChange={(e) => onRxToggle(e.target.checked)}
              disabled={disabled}
              className="size-4 accent-primary"
            />
            <FileSignature className="size-4 text-muted-foreground" />
            {t("registers.onPrescription")}
          </label>
          {hasSpecial && rxActive && (
            <p className="flex items-start gap-2 text-xs text-warning">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              {t("registers.prescriptionNeeded")}
            </p>
          )}
          {rxActive &&
            (ready ? (
              <button
                type="button"
                onClick={onEditPrescription}
                disabled={disabled}
                className="flex w-full items-center gap-2 rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-left text-sm text-info hover:underline"
              >
                <NotebookPen className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {t("registers.prescriptionFor", {
                    patient: prescription.patientName,
                    prescriber: prescription.prescriberName,
                  })}
                </span>
                <span className="text-xs">{t("registers.editPrescription")}</span>
              </button>
            ) : (
              <Button variant="outline" size="sm" className="w-full" onClick={onEditPrescription} disabled={disabled}>
                <NotebookPen />
                {t("registers.prescriptionDetails")}
              </Button>
            ))}
          {waiver && !rxActive && (
            <p className="flex items-center justify-between gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm text-warning">
              <span className="flex items-center gap-2">
                <ShieldCheck className="size-4 shrink-0" />
                {t("registers.waivedBy", { name: waiver.name })}
              </span>
              <button type="button" onClick={onUndoWaiver} className="text-xs font-medium underline" disabled={disabled}>
                {t("registers.undoWaiver")}
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Prescriber and patient details of a sale on prescription. */
export function PrescriptionModal({
  draft,
  onChange,
  onClose,
  onSave,
}: {
  draft: PrescriptionPayload | null;
  onChange: (draft: PrescriptionPayload) => void;
  onClose: () => void;
  onSave: (rx: PrescriptionPayload) => void;
}) {
  const t = useT();
  const set = (key: keyof PrescriptionPayload) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    draft && onChange({ ...draft, [key]: e.target.value });
  return (
    <Modal
      open={draft !== null}
      onClose={onClose}
      title={t("registers.prescriptionTitle")}
      description={t("registers.prescriptionHint")}
      size="lg"
    >
      {draft && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (prescriptionReady(draft)) onSave(draft);
          }}
          className="grid gap-4 sm:grid-cols-2"
        >
          <Field label={t("registers.prescriberName")} htmlFor="rx-prescriber" required>
            <Input id="rx-prescriber" value={draft.prescriberName} onChange={set("prescriberName")} maxLength={200} required autoFocus />
          </Field>
          <Field label={t("registers.prescriberLicense")} htmlFor="rx-license">
            <Input id="rx-license" value={draft.prescriberLicense} onChange={set("prescriberLicense")} maxLength={100} />
          </Field>
          <Field label={t("registers.prescriberAddress")} htmlFor="rx-prescriber-address" required className="sm:col-span-2">
            <Textarea
              id="rx-prescriber-address"
              value={draft.prescriberAddress}
              onChange={set("prescriberAddress")}
              maxLength={500}
              rows={2}
              required
            />
          </Field>
          <Field label={t("registers.patientName")} htmlFor="rx-patient" required>
            <Input id="rx-patient" value={draft.patientName} onChange={set("patientName")} maxLength={200} required />
          </Field>
          <Field label={t("registers.patientAge")} htmlFor="rx-age" required>
            <Input id="rx-age" value={draft.patientAge} onChange={set("patientAge")} maxLength={20} inputMode="numeric" required />
          </Field>
          <Field label={t("registers.patientAddress")} htmlFor="rx-patient-address" required className="sm:col-span-2">
            <Textarea
              id="rx-patient-address"
              value={draft.patientAddress}
              onChange={set("patientAddress")}
              maxLength={500}
              rows={2}
              required
            />
          </Field>
          <div className="sm:col-span-2">
            <ModalFooter>
              <Button variant="outline" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={!prescriptionReady(draft)}>
                {t("registers.usePrescription")}
              </Button>
            </ModalFooter>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** A pharmacist allows a specially controlled drug without a prescription, with their PIN. */
export function WaiverModal({
  open,
  branchId,
  pharmacists,
  onClose,
  onWaived,
}: {
  open: boolean;
  branchId: string;
  pharmacists: RxPharmacist[];
  onClose: () => void;
  onWaived: (waiver: Waiver) => void;
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | undefined>();
  return (
    <Modal open={open} onClose={onClose} title={t("registers.waiveTitle")} description={t("registers.waiveBody")}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          startTransition(async () => {
            try {
              const result = await waivePrescription(String(data.get("person") ?? ""), String(data.get("pin") ?? ""), branchId);
              if (result.ok) {
                setError(undefined);
                onWaived({ token: result.token, name: result.name });
              } else {
                setError(result.message);
              }
            } catch (e) {
              unstable_rethrow(e);
              toast.error(t("common.somethingWrong"));
            }
          });
        }}
        className="grid gap-4"
      >
        {pharmacists.length === 0 ? (
          <p className="rounded-lg bg-warning/15 p-3 text-sm text-warning">{t("registers.noPharmacists")}</p>
        ) : (
          <>
            <Field label={t("duty.pharmacist")} htmlFor="waive-person" required>
              <Select id="waive-person" name="person" defaultValue="" required>
                <option value="" disabled>
                  {t("duty.choosePharmacist")}
                </option>
                {pharmacists.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.hasPin}>
                    {p.hasPin ? p.name : t("cashDrawer.noPinOption", { name: p.name })}
                  </option>
                ))}
              </Select>
            </Field>
            <PinInput id="waive-pin" label={t("cashDrawer.pin")} error={error} />
          </>
        )}
        <ModalFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={pending || pharmacists.length === 0}>
            <ShieldCheck />
            {t("registers.waive")}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
