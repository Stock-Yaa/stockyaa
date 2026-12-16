import { REGISTER_FORMS, type RegisterForm } from "@/db/schema";
import { addDays, isCalendarDay } from "@/lib/dates";
import { REGISTER_STATUSES, parseSheetParam, type RegisterStatus } from "@/lib/register-queries";
import { isSheetForm } from "@/lib/register-rules";

export type RegisterParams = {
  form?: string;
  from?: string;
  to?: string;
  q?: string;
  status?: string;
  branch?: string;
  sheet?: string;
};

/** The period, branch and filters of the registers page, its print and its export. */
export function resolveRegisterView(
  params: RegisterParams,
  ctx: {
    user: { role: string };
    branch: { id: string; name: string };
    branches: { id: string; name: string; isActive: boolean }[];
    today: string;
  },
) {
  const form: RegisterForm = REGISTER_FORMS.includes(params.form as RegisterForm)
    ? (params.form as RegisterForm)
    : "ky9";
  const monthStart = `${ctx.today.slice(0, 8)}01`;
  const valid = (d?: string) => (d && isCalendarDay(d) ? d : null);
  let from = valid(params.from) ?? monthStart;
  let to = valid(params.to) ?? ctx.today;
  if (from > to) [from, to] = [to, from];
  // At most a year at a time.
  if (from < addDays(to, -365)) from = addDays(to, -365);
  const status: RegisterStatus = REGISTER_STATUSES.includes(params.status as RegisterStatus)
    ? (params.status as RegisterStatus)
    : "all";
  // Admins may look at another branch; everyone else sees the one they work in.
  const branch =
    (ctx.user.role === "admin" && ctx.branches.find((b) => b.id === params.branch)) || ctx.branch;
  const sheet = isSheetForm(form) ? parseSheetParam(params.sheet) : null;
  return { form, from, to, status, branch, sheet, q: params.q?.trim() || null };
}

/** Query string of a view, without `sheet` unless given. */
export function viewQuery(
  view: { form: RegisterForm; from: string; to: string; status: string; q: string | null; branch: { id: string } },
  extra: Record<string, string> = {},
): string {
  const params = new URLSearchParams({ form: view.form, from: view.from, to: view.to, branch: view.branch.id });
  if (view.status !== "all") params.set("status", view.status);
  if (view.q) params.set("q", view.q);
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params.toString();
}
