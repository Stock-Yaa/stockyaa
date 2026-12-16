import { and, asc, count, desc, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { ShieldAlert, ShieldCheck, Stethoscope } from "lucide-react";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pagination } from "@/components/ui/list-controls";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { branches, pharmacistLockChanges, pharmacistSessions, users, type DutyEndReason } from "@/db/schema";
import type { MessageKey } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { requirePharmacy } from "@/lib/auth";
import { getFormat } from "@/lib/format-server";
import { pageTitle } from "@/lib/metadata";
import { pageCountOf, parsePage } from "@/lib/pagination";
import { closeStaleSessions, pharmacistsOnDuty } from "@/lib/pharmacist-duty";
import { DutyPinForm, EndDutyButton, LockSwitch } from "./duty-forms";

export const generateMetadata = pageTitle("duty.title");

const HISTORY_PAGE = 20;

const ENDED_HOW: Record<DutyEndReason, MessageKey> = {
  pin: "duty.howPin",
  clock: "duty.howClock",
  auto: "duty.howAuto",
  manager: "duty.howManager",
  license: "duty.howLicense",
};

/**
 * Pharmacist on duty in the current branch: who is covering now, starting and
 * ending duty with a PIN, the branch's lock, and (managers) the history.
 */
export default async function DutyPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { user, pharmacy, branch } = await requirePharmacy();
  const [t, f, db] = await Promise.all([getT(), getFormat(pharmacy), getDb()]);
  const page = parsePage((await searchParams).page);
  const manages = user.role === "admin" || (user.role === "manager" && user.branchId === branch.id);

  await closeStaleSessions(db, pharmacy.id, pharmacy.timezone);
  const [onDuty, pharmacists, [lock]] = await Promise.all([
    pharmacistsOnDuty(db, { pharmacyId: pharmacy.id, branchId: branch.id, timeZone: pharmacy.timezone }),
    // Pharmacists who can work in this branch: admins work in all of them.
    db
      .select({ id: users.id, name: users.name, hasPin: sql<boolean>`${users.pinHash} is not null` })
      .from(users)
      .where(
        and(
          eq(users.pharmacyId, pharmacy.id),
          eq(users.isActive, true),
          isNotNull(users.pharmacistLicense),
          ne(users.pharmacistLicense, ""),
          or(eq(users.role, "admin"), eq(users.branchId, branch.id)),
        ),
      )
      .orderBy(asc(users.name)),
    db
      .select({ on: branches.pharmacistLock })
      .from(branches)
      .where(and(eq(branches.id, branch.id), eq(branches.pharmacyId, pharmacy.id))),
  ]);
  const lockOn = lock?.on ?? true;
  const onDutyIds = new Set(onDuty.map((p) => p.userId));

  const [lockHistory, [{ total }], sessions] = manages
    ? await Promise.all([
        db
          .select({
            id: pharmacistLockChanges.id,
            on: pharmacistLockChanges.switchedOn,
            at: pharmacistLockChanges.createdAt,
            name: users.name,
          })
          .from(pharmacistLockChanges)
          .leftJoin(users, eq(users.id, pharmacistLockChanges.userId))
          .where(
            and(
              eq(pharmacistLockChanges.pharmacyId, pharmacy.id),
              eq(pharmacistLockChanges.branchId, branch.id),
            ),
          )
          .orderBy(desc(pharmacistLockChanges.createdAt))
          .limit(10),
        db
          .select({ total: count() })
          .from(pharmacistSessions)
          .where(
            and(eq(pharmacistSessions.pharmacyId, pharmacy.id), eq(pharmacistSessions.branchId, branch.id)),
          ),
        db
          .select({
            id: pharmacistSessions.id,
            name: users.name,
            startedAt: pharmacistSessions.startedAt,
            endedAt: pharmacistSessions.endedAt,
            endedHow: pharmacistSessions.endedHow,
          })
          .from(pharmacistSessions)
          .innerJoin(users, eq(users.id, pharmacistSessions.userId))
          .where(
            and(eq(pharmacistSessions.pharmacyId, pharmacy.id), eq(pharmacistSessions.branchId, branch.id)),
          )
          .orderBy(desc(pharmacistSessions.startedAt))
          .limit(HISTORY_PAGE)
          .offset((page - 1) * HISTORY_PAGE),
      ])
    : [[], [{ total: 0 }], []];

  return (
    <>
      <PageHeader title={t("duty.title")} description={t("duty.description")} />

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("duty.onDutyNow")}</CardTitle>
            {onDuty.length > 0 ? (
              <Badge tone="success">{t("duty.covered")}</Badge>
            ) : (
              <Badge tone="danger">{t("duty.noPharmacist")}</Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {onDuty.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {lockOn ? t("duty.noneLockOn") : t("duty.noneLockOff")}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {onDuty.map((p) => (
                  <li key={p.sessionId} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {t("duty.licenseSince", { license: p.license, time: f.time(p.startedAt) })}
                      </p>
                    </div>
                    {manages && <EndDutyButton userId={p.userId} name={p.name} />}
                  </li>
                ))}
              </ul>
            )}
            {pharmacists.length === 0 ? (
              <p className="rounded-lg bg-warning/15 p-3 text-sm text-warning">{t("duty.noPharmacists")}</p>
            ) : (
              <DutyPinForm
                pharmacists={pharmacists.map((p) => ({ ...p, onDuty: onDutyIds.has(p.id) }))}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("duty.lockTitle")}</CardTitle>
            {lockOn ? (
              <Badge tone="success">{t("duty.lockOn")}</Badge>
            ) : (
              <Badge tone="warning">{t("duty.lockOff")}</Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-start gap-3 text-sm">
              {lockOn ? (
                <ShieldCheck className="mt-0.5 size-5 shrink-0 text-success" />
              ) : (
                <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warning" />
              )}
              <p className="text-muted-foreground">{lockOn ? t("duty.lockOnHint") : t("duty.lockOffHint")}</p>
            </div>
            {manages ? (
              <LockSwitch on={lockOn} />
            ) : (
              <p className="text-xs text-muted-foreground">{t("duty.lockManagersOnly")}</p>
            )}
            {manages && lockHistory.length > 0 && (
              <div>
                <p className="mb-2 text-sm font-medium">{t("duty.lockHistory")}</p>
                <ul className="space-y-1 text-sm">
                  {lockHistory.map((change) => (
                    <li key={change.id} className="flex flex-wrap justify-between gap-2">
                      <span>
                        {t(change.on ? "duty.historyOn" : "duty.historyOff", {
                          name: change.name ?? t("duty.someone"),
                        })}
                      </span>
                      <span className="text-muted-foreground tabular-nums">{f.dateTime(change.at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {manages && (
        <>
          <h2 className="mb-3 text-base font-semibold">{t("duty.history")}</h2>
          {sessions.length === 0 ? (
            <EmptyState icon={Stethoscope} title={t("duty.noHistory")} hint={t("duty.noHistoryHint")} />
          ) : (
            <>
              <Table>
                <THead>
                  <tr>
                    <TH>{t("duty.pharmacist")}</TH>
                    <TH>{t("duty.started")}</TH>
                    <TH>{t("duty.endedAt")}</TH>
                    <TH>{t("duty.how")}</TH>
                  </tr>
                </THead>
                <TBody>
                  {sessions.map((s) => (
                    <TR key={s.id}>
                      <TD className="font-medium">{s.name}</TD>
                      <TD className="whitespace-nowrap">{f.dateTime(s.startedAt)}</TD>
                      <TD className="whitespace-nowrap">
                        {s.endedAt ? f.dateTime(s.endedAt) : <Badge tone="success">{t("duty.stillOn")}</Badge>}
                      </TD>
                      <TD>
                        {s.endedHow ? (
                          <Badge tone={s.endedHow === "auto" ? "warning" : "muted"}>{t(ENDED_HOW[s.endedHow])}</Badge>
                        ) : (
                          "—"
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={page} pageCount={pageCountOf(total, HISTORY_PAGE)} />
            </>
          )}
        </>
      )}
    </>
  );
}
