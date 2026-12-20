"use client";

import { Send, X } from "lucide-react";
import { useState } from "react";
import { useFormat } from "@/components/pharmacy-context";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { useFormAction } from "@/components/ui/use-form-action";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { declineRequest, sendRequest } from "./actions";

type RequestLine = {
  productId: string;
  label: string;
  unit: string;
  /** Units asked for. */
  requested: number;
  /** Sellable units in the branch that is asked. */
  available: number;
};

const SEND_FORM_ID = "send-request";

/**
 * The asked branch's answer: how much to send of each product (starting at
 * what was asked, up to its stock), or decline.
 */
export function AnswerRequest({ requestId, lines }: { requestId: string; lines: RequestLine[] }) {
  const t = useT();
  const f = useFormat();
  const { onSubmit, pending, errors } = useFormAction(sendRequest);
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      lines.map((line) => [line.productId, String(Math.min(line.requested, line.available))]),
    ),
  );
  const nothing = lines.every((line) => !(Number(quantities[line.productId]) > 0));

  return (
    <>
      <form id={SEND_FORM_ID} onSubmit={onSubmit}>
        <input type="hidden" name="requestId" value={requestId} />
        <input
          type="hidden"
          name="items"
          value={JSON.stringify(
            lines.map((line) => ({
              productId: line.productId,
              quantity: quantities[line.productId] || "0",
            })),
          )}
        />
        <Table>
          <THead>
            <tr>
              <TH>{t("transfers.product")}</TH>
              <TH className="text-right">{t("stockRequests.requested")}</TH>
              <TH className="text-right">{t("stockRequests.inStock")}</TH>
              <TH className="text-right">{t("stockRequests.toSend")}</TH>
            </tr>
          </THead>
          <TBody>
            {lines.map((line, index) => {
              const error = errors[`items.${index}.quantity`];
              return (
                <TR key={line.productId}>
                  <TD className="font-medium">{line.label}</TD>
                  <TD className="text-right whitespace-nowrap tabular-nums">
                    {f.number(line.requested)} {line.unit}
                  </TD>
                  <TD
                    className={cn(
                      "text-right tabular-nums",
                      line.available < line.requested && "font-medium text-warning",
                    )}
                  >
                    {f.number(line.available)}
                  </TD>
                  <TD>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={line.available}
                      step={1}
                      aria-label={t("stockRequests.toSendOf", { name: line.label })}
                      aria-invalid={error ? true : undefined}
                      value={quantities[line.productId]}
                      onChange={(e) => {
                        const { value } = e.target;
                        setQuantities((current) => ({ ...current, [line.productId]: value }));
                      }}
                      className="ml-auto block w-28 text-right tabular-nums"
                    />
                    {error && <p className="mt-1 text-right text-xs text-destructive">{error}</p>}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </form>
      <p className="mt-2 text-xs text-muted-foreground">{t("stockRequests.sendHint")}</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <DeclineButton requestId={requestId} disabled={pending} />
        <Button type="submit" form={SEND_FORM_ID} disabled={pending || nothing}>
          <Send />
          {pending ? t("common.saving") : t("transfers.send")}
        </Button>
      </div>
    </>
  );
}

function DeclineForm({ requestId, onDone }: { requestId: string; onDone: () => void }) {
  const t = useT();
  const { onSubmit, pending, errors } = useFormAction(declineRequest, { onSuccess: onDone });
  return (
    <form onSubmit={onSubmit}>
      <input type="hidden" name="requestId" value={requestId} />
      <Field label={t("stockRequests.reason")} htmlFor="decline-reason" error={errors.reason}>
        <Textarea
          id="decline-reason"
          name="reason"
          maxLength={300}
          placeholder={t("stockRequests.reasonPlaceholder")}
          autoFocus
        />
      </Field>
      <ModalFooter>
        <Button variant="outline" onClick={onDone} disabled={pending}>
          {t("common.back")}
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? t("common.saving") : t("stockRequests.decline")}
        </Button>
      </ModalFooter>
    </form>
  );
}

function DeclineButton({ requestId, disabled }: { requestId: string; disabled: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={disabled}>
        <X />
        {t("stockRequests.decline")}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("stockRequests.declineTitle")}
        description={t("stockRequests.declineBody")}
        size="sm"
      >
        <DeclineForm requestId={requestId} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}
