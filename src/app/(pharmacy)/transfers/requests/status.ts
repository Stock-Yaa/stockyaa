import type { StockRequestStatus } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";

export const REQUEST_STATUS_LABELS: Record<StockRequestStatus, MessageKey> = {
  pending: "stockRequests.statusPending",
  sent: "stockRequests.statusSent",
  declined: "stockRequests.statusDeclined",
  cancelled: "stockRequests.statusCancelled",
};

export const REQUEST_STATUS_TONES: Record<
  StockRequestStatus,
  "warning" | "success" | "danger" | "muted"
> = {
  pending: "warning",
  sent: "success",
  declined: "danger",
  cancelled: "muted",
};
