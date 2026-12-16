import { redirect } from "next/navigation";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { LEAVE_KINDS } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { getLeavePolicies } from "@/lib/leave";
import { pageTitle } from "@/lib/metadata";
import { getPayrollRules } from "@/lib/payroll-rules";
import { LeavePoliciesForm } from "../leave/leave-forms";
import { PayrollSettingsForm } from "./payroll-settings-form";

export const generateMetadata = pageTitle("staffSettings.title");

/** Payroll rules (Module 4, section 3) and leave entitlements: every legal rate is a setting. Admins only. */
export default async function PayrollSettingsPage() {
  const { user, pharmacy } = await requirePharmacy();
  if (user.role !== "admin") redirect("/staff/time");
  const [t, db] = await Promise.all([getT(), getDb()]);
  const [rules, policies] = await Promise.all([getPayrollRules(db, pharmacy.id), getLeavePolicies(db, pharmacy.id)]);
  return (
    <>
      <PageHeader title={t("staffSettings.title")} description={t("staffSettings.description")} />
      <PayrollSettingsForm rules={rules} canEdit />
      <Card id="leave" className="mt-6 scroll-mt-20 p-5">
        <h2 className="font-semibold">{t("leave.policiesTitle")}</h2>
        <p className="mb-4 text-sm text-muted-foreground">{t("leave.policiesHint")}</p>
        <LeavePoliciesForm policies={LEAVE_KINDS.map((k) => policies[k])} />
      </Card>
    </>
  );
}
