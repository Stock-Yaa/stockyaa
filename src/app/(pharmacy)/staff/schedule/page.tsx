import { Settings, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import type { LeaveKind, RequestStatus, ShiftRequest } from "@/db/schema";
import type { Translate } from "@/i18n/messages";
import { getT } from "@/i18n/server";
import { isManager } from "@/lib/active-branch";
import { requirePharmacy } from "@/lib/auth";
import { todayInTimezone } from "@/lib/dates";
import type { Format } from "@/lib/format";
import { getFormat } from "@/lib/format-server";
import { getLeavePolicies, leaveDayCount, leaveUsed, type LeavePolicy } from "@/lib/leave";
import { pageTitle } from "@/lib/metadata";
import { clockSpan, hoursText, plusDays, weekStartOf } from "@/lib/roster";
import { dayListText, groupIssues, paint, personColors, problemText, spanText, type DayIssue } from "@/lib/roster-calendar";
import {
  changeProblems,
  nextMonthOf,
  personProblems,
  shiftTimes,
  summarise,
  usualOpening,
  wishReasons,
  type ShiftName,
} from "@/lib/schedule";
import { loadSchedule, monthShiftRequests, type ScheduleMember, type ScheduleView } from "@/lib/schedule-data";
import { LEAVE_LABEL } from "@/lib/staff-labels";
import { cn } from "@/lib/utils";
import { wishMonth } from "../wishes/own";
import { approveSchedule, createDraft, decideChange, decideLeave, remindPerson, setInSchedule } from "./actions";
import { MonthNav } from "./month-nav";
import { ActionButton, ScheduleBoard, type BoardDay } from "./schedule-controls";
import { overtimeText, personProblemText, reasonText, shiftsText, shortDay } from "./texts";

export const generateMetadata = pageTitle("schedule.navTitle");

/**
 * The month's schedule of the current branch: what staff asked for, the
 * draft made from it by fixed rules, and, once approved, the changes they
 * ask for. Managers and admins; staff have their own page (staff/wishes).
 */
export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { user, pharmacy, branch } = await requirePharmacy();
  const [t, f, db, params] = await Promise.all([getT(), getFormat(pharmacy), getDb(), searchParams]);
  const today = todayInTimezone(pharmacy.timezone);
  const month = wishMonth(params.month, today) ? params.month : nextMonthOf(today);
  if (!isManager(user)) redirect(`/staff/wishes?month=${month}`);

  const view = await loadSchedule(db, { pharmacyId: pharmacy.id, branch, month, today });
  const { approved, hasDraft, members, rules } = view;
  const showsPlan = approved || hasDraft;
  const requests = await monthShiftRequests(db, pharmacy.id, month, { branchId: branch.id });
  const profileIds = members.flatMap((m) => (m.staff.profileIdOrNull ? [m.staff.profileIdOrNull] : []));
  const policies = await getLeavePolicies(db, pharmacy.id);
  const used = await leaveUsed(db, pharmacy.id, month.slice(0, 4), profileIds);
  const included = members.filter((m) => m.included);
  const leftOut = members.filter((m) => !m.included);
  // Leave still needs an answer from someone who is not in the schedule.
  const leaveOutside = leftOut.filter((m) => m.requests.some((r) => r.status === "waiting"));
  const waiting = included.some((m) => m.requests.some((r) => r.status === "waiting"));
  const colors = personColors(members.map((m) => ({ key: m.id, order: m.staff.order })));
  const nameOf = (id: string) => members.find((m) => m.id === id)?.staff.name ?? "";
  const { open: usual, everyDay } = usualOpening(view.days);
  const usualTimes = usual && shiftTimes(usual, rules);
  const check = showsPlan ? checks(view, nameOf, branch.scheduleDaysOff, t, f) : null;
  const red = check ? check.red.length > 0 : false;
  const step = approved ? 3 : hasDraft ? 2 : 1;

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("schedule.title", { month: f.monthLong(month) })}</h1>
          {usual && (
            <p className="mt-1 text-sm text-muted-foreground">
              {t(everyDay ? "schedule.openEveryDay" : "schedule.openMostDays", { branch: branch.name, time: spanText(usual) })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MonthNav path="/staff/schedule" month={month} thisMonth={today.slice(0, 7)} label={f.monthLong(month)} />
          {user.role === "admin" && (
            <Link href="/staff/roster/settings#schedule" className={buttonClass({ variant: "outline", className: "h-10" })}>
              <Settings />
              {t("roster.settings")}
            </Link>
          )}
        </div>
      </div>

      <ol className="flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label={t("schedule.steps")} data-step={step}>
        {(["schedule.step1", "schedule.step2", "schedule.step3"] as const).map((key, i) => (
          <li
            key={key}
            aria-current={i + 1 === step ? "step" : undefined}
            className={cn("flex items-center gap-2", i + 1 === step ? "font-semibold" : "text-muted-foreground")}
          >
            <span
              className={cn(
                "inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold",
                i + 1 === step ? "bg-primary text-primary-foreground" : "bg-muted",
              )}
            >
              {i + 1}
            </span>
            {t(key)}
          </li>
        ))}
      </ol>

      {!view.hasOpeningHours && (
        <p className="flex items-center gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm text-warning">
          <TriangleAlert className="size-4 shrink-0" />
          {t("roster.noOpeningHours")}
        </p>
      )}

      {approved || requests.length > 0 ? <ChangeRequests requests={requests} view={view} nameOf={nameOf} branchId={branch.id} t={t} f={f} /> : null}

      {leaveOutside.length > 0 && (
        <Card className="grid gap-3 p-5" data-leave-outside>
          <h2 className="font-semibold">{t("schedule.leaveOutside")}</h2>
          {leaveOutside.map((m) => (
            <div key={m.staff.key} className="grid gap-2">
              <h3 className="text-sm font-medium">{m.staff.name}</h3>
              <LeaveRows member={m} branchId={branch.id} viewer={user} policies={policies} used={used.get(m.id)} t={t} f={f} />
            </div>
          ))}
        </Card>
      )}

      {!approved && (
        <>
          <section>
            <h2 className="mb-3 text-lg font-semibold">{t("schedule.wishes")}</h2>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {included.map((m) => (
                <WishCard
                  key={m.staff.key}
                  member={m}
                  color={colors.get(m.id)!}
                  month={month}
                  branchId={branch.id}
                  viewer={user}
                  daysOff={branch.scheduleDaysOff}
                  times={usualTimes}
                  policies={policies}
                  used={used.get(m.id)}
                  t={t}
                  f={f}
                />
              ))}
            </div>
            {leftOut.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">{t("schedule.leftOut")}:</span>
                {leftOut.map((m) => (
                  <span key={m.staff.key} className="inline-flex items-center gap-2 rounded-lg border border-border py-1 pr-1 pl-3" data-left-out={m.staff.name}>
                    {m.staff.name}
                    <ActionButton variant="ghost" size="sm" action={setInSchedule.bind(null, month, m.staff.key, true, branch.id)}>
                      {t("schedule.include")}
                    </ActionButton>
                  </span>
                ))}
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center gap-3">
            {hasDraft ? (
              <ConfirmButton
                action={createDraft.bind(null, month, branch.id)}
                variant={view.stale ? "primary" : "outline"}
                destructive={false}
                disabled={waiting}
                title={t("schedule.createAgainTitle")}
                body={t("schedule.createAgainHint")}
                confirmLabel={t("schedule.createAgain")}
                data-create-draft
              >
                {t("schedule.createAgain")}
              </ConfirmButton>
            ) : (
              <ActionButton
                action={createDraft.bind(null, month, branch.id)}
                busyLabel={t("schedule.creating")}
                disabled={waiting || included.length === 0 || !view.hasOpeningHours}
                data-create-draft
              >
                {t("schedule.createDraft")}
              </ActionButton>
            )}
            <p className={cn("text-sm", waiting || view.stale ? "text-destructive" : "text-muted-foreground")} data-draft-hint>
              {waiting
                ? t("schedule.answerLeaveFirst")
                : included.length === 0
                  ? t("schedule.nobody")
                  : view.stale
                    ? t("schedule.stale")
                    : t(hasDraft ? "schedule.createAgainHint" : "schedule.createHint")}
            </p>
          </div>
        </>
      )}

      {check && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 className="text-lg font-semibold">{t(approved ? "schedule.approvedSchedule" : "schedule.draft")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("schedule.clickDay")}
              {view.from > `${month}-01` && ` ${t("schedule.fromToday", { day: f.dayShort(view.from) })}`}
            </p>
            <div className="ml-auto">
              {approved ? (
                <Badge tone="success">{t("schedule.sentToStaff")}</Badge>
              ) : (
                <ConfirmButton
                  action={approveSchedule.bind(null, month, branch.id)}
                  destructive={false}
                  disabled={waiting}
                  title={t("schedule.approveTitle")}
                  body={[
                    t("schedule.approveBody"),
                    view.replaces > 0 ? t("schedule.approveReplaces", { count: view.replaces }) : "",
                    red ? t("schedule.approveProblems") : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  confirmLabel={t("schedule.approve")}
                  data-approve-schedule
                >
                  {t(red ? "schedule.approveAnyway" : "schedule.approveSend")}
                </ConfirmButton>
              )}
            </div>
          </div>
          <ScheduleBoard month={month} approved={approved} days={board(view, colors, t)} />
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="p-5">
              <h3 className="mb-3 font-semibold">{t("schedule.hoursAndWishes")}</h3>
              <Summary view={view} colors={colors} nameOf={nameOf} t={t} />
              <p className="mt-3 text-sm text-muted-foreground">{t("schedule.wishesHint")}</p>
            </Card>
            <Card className="p-5" data-to-check>
              <h3 className="mb-3 font-semibold">{t("schedule.toCheck")}</h3>
              {check.red.length > 0 ? (
                <ul className="grid list-disc gap-1.5 pl-5 text-sm text-destructive" data-check-red>
                  {check.red.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm">{t(rules.requirePharmacist || rules.slots.length > 0 ? "schedule.allCoveredRules" : "schedule.allCovered")}</p>
              )}
              {check.missed.length > 0 && (
                <div className="mt-4 text-sm" data-check-missed>
                  <p className="mb-1.5 font-semibold">{t("schedule.noFit")}</p>
                  <ul className="grid list-disc gap-1.5 pl-5">
                    {check.missed.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      <Rules view={view} daysOff={branch.scheduleDaysOff} times={usualTimes} t={t} />
    </div>
  );
}

const LEAVE_BADGE: Record<RequestStatus, { tone: "warning" | "success" | "danger"; key: "schedule.waiting" | "schedule.approved" | "schedule.rejected" }> = {
  waiting: { tone: "warning", key: "schedule.waiting" },
  approved: { tone: "success", key: "schedule.approved" },
  rejected: { tone: "danger", key: "schedule.rejected" },
};

function WishCard({
  member,
  color,
  month,
  branchId,
  viewer,
  daysOff,
  times,
  policies,
  used,
  t,
  f,
}: {
  member: ScheduleMember;
  color: number;
  month: string;
  branchId: string;
  viewer: { id: string; role: string };
  daysOff: number;
  times: Record<ShiftName, { start: number; end: number }> | null;
  policies: Record<LeaveKind, LeavePolicy>;
  used: Map<LeaveKind, { days: number; paidDays: number }> | undefined;
  t: Translate;
  f: Format;
}) {
  const { staff, wish } = member;
  const list = (days: readonly string[]) => (days.length > 0 ? dayListText(days, f.dayShort, t) : t("schedule.none"));
  const shift = (name: "morning" | "evening") => {
    const label = t(name === "morning" ? "schedule.morning" : "schedule.evening");
    return times ? t("schedule.shiftTime", { shift: label, time: spanText(times[name]) }) : label;
  };
  return (
    <Card className="grid content-start gap-3 p-5" data-wish-card={staff.name}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 font-semibold" style={paint(color)}>
          <span className="size-3.5 rounded bg-(--p-line)" aria-hidden />
          {staff.name}
        </h3>
        <span className="ml-auto flex items-center gap-2">
          <Badge tone={wish ? "success" : staff.user ? "warning" : "muted"}>
            {t(wish ? "schedule.sent" : staff.user ? "schedule.notSent" : "schedule.noLogin")}
          </Badge>
          <ActionButton variant="ghost" size="sm" action={setInSchedule.bind(null, month, staff.key, false, branchId)}>
            {t("schedule.leaveOut")}
          </ActionButton>
        </span>
      </div>
      {wish ? (
        <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">{t("schedule.prefers")}</dt>
          <dd>{wish.pref === "any" ? t("schedule.noPreference") : shift(wish.pref)}</dd>
          <dt className="text-muted-foreground">{t("schedule.overtime")}</dt>
          <dd>{overtimeText(wish.otDays, t)}</dd>
          <dt className="text-muted-foreground">{t("schedule.daysOff")}</dt>
          <dd className="tabular-nums">
            {list(wish.daysOff)}{" "}
            {wish.daysOff.length < daysOff && (
              <span className="text-muted-foreground">{t("schedule.chosenOf", { count: wish.daysOff.length, of: daysOff })}</span>
            )}
          </dd>
          {wish.note && (
            <>
              <dt className="text-muted-foreground">{t("schedule.note")}</dt>
              <dd className="break-words">{wish.note}</dd>
            </>
          )}
        </dl>
      ) : (
        <>
          <p className="text-sm">{t(staff.user ? "schedule.notSentHint" : "schedule.noLoginHint")}</p>
          {staff.user && (
            <div>
              <ActionButton variant="outline" action={remindPerson.bind(null, month, staff.key, branchId)}>
                {t("schedule.remind")}
              </ActionButton>
            </div>
          )}
        </>
      )}
      <LeaveRows member={member} branchId={branchId} viewer={viewer} policies={policies} used={used} t={t} f={f} />
    </Card>
  );
}

/** The leave a person asked for in the month, to approve or reject. */
function LeaveRows({
  member: { staff, requests },
  branchId,
  viewer,
  policies,
  used,
  t,
  f,
}: {
  member: ScheduleMember;
  branchId: string;
  viewer: { id: string; role: string };
  policies: Record<LeaveKind, LeavePolicy>;
  used: Map<LeaveKind, { days: number; paidDays: number }> | undefined;
  t: Translate;
  f: Format;
}) {
  // A manager's own leave is for someone else to answer (see decideLeave).
  const own = staff.user?.id === viewer.id && viewer.role !== "admin";
  const waitingOf = (kind: LeaveKind) =>
    requests.filter((r) => r.kind === kind && r.status === "waiting").reduce((n, r) => n + leaveDayCount(r.startDate, r.endDate), 0);
  return (
    <>
      {requests.map((r) => {
        const count = leaveDayCount(r.startDate, r.endDate);
        const policy = policies[r.kind];
        const left = policy.paidDays - (used?.get(r.kind)?.paidDays ?? 0);
        const after = left - waitingOf(r.kind);
        const paid =
          r.status !== "waiting" || policy.paidDays === 0
            ? ""
            : after >= 0
              ? t("schedule.leavesPaid", { left: f.number(after), of: f.number(policy.paidDays) })
              : t("schedule.notAllPaid", { left: f.number(Math.max(0, left)), of: f.number(policy.paidDays) });
        const days: string[] = [];
        for (let day = r.startDate; day <= r.endDate; day = plusDays(day, 1)) days.push(day);
        return (
          <div
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-leave px-3.5 py-3 text-sm text-leave-foreground"
            data-leave-request={r.status}
          >
            <div>
              <p className="font-semibold">
                {t(LEAVE_LABEL[r.kind])}, {dayListText(days, f.dayShort, t)}
              </p>
              <p>
                {t("schedule.leaveDays", { count })}
                {paid && `. ${paid}`}
              </p>
            </div>
            {r.status === "waiting" && own ? (
              <p>{t("schedule.notYourOwn")}</p>
            ) : r.status === "waiting" ? (
              <div className="flex gap-2">
                <ActionButton variant="outline" action={decideLeave.bind(null, r.id, "rejected", branchId)}>
                  {t("schedule.reject")}
                </ActionButton>
                <ActionButton action={decideLeave.bind(null, r.id, "approved", branchId)}>{t("schedule.approve")}</ActionButton>
              </div>
            ) : (
              <Badge tone={LEAVE_BADGE[r.status].tone}>{t(LEAVE_BADGE[r.status].key)}</Badge>
            )}
          </div>
        );
      })}
    </>
  );
}

function ChangeRequests({
  requests,
  view,
  nameOf,
  branchId,
  t,
  f,
}: {
  requests: ShiftRequest[];
  view: ScheduleView;
  nameOf: (id: string) => string;
  branchId: string;
  t: Translate;
  f: Format;
}) {
  return (
    <Card className="grid gap-3 p-5" data-change-requests>
      <h2 className="text-lg font-semibold">{t("schedule.changeRequests")}</h2>
      {requests.length === 0 && <p className="text-sm text-muted-foreground">{t("schedule.noRequests")}</p>}
      {requests.map((r) => {
        const to = r.startsAt && r.endsAt ? clockSpan(r.startsAt, r.endsAt) : null;
        // A day of the month before the schedule's first day has no cover to show.
        const known = view.approved && r.day >= view.from;
        const problems = known ? view.issuesOn(r.day, { id: r.profileId, shift: to }).filter((i) => !i.over) : [];
        const limits = known ? changeProblems(view.days, view.people, view.rules, view.plan, { id: r.profileId, day: r.day, shift: to }) : [];
        return (
          <div
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-leave px-3.5 py-3 text-sm text-leave-foreground"
            data-change-request={r.day}
          >
            <div>
              <p className="font-semibold">
                {t("schedule.changeFromTo", {
                  name: nameOf(r.profileId),
                  day: shortDay(r.day, t, f),
                  from: known ? shiftsText(view.plan.get(r.profileId)?.get(r.day) ?? [], t) : "…",
                  to: shiftsText(to ? [to] : [], t),
                })}
              </p>
              {r.reason && <p>{r.reason}</p>}
              {known &&
                (problems.length > 0 ? (
                  <p className="font-semibold text-destructive">
                    {t("schedule.ifApproved", { problems: problems.map((i) => `${problemText(i.problems, t)} ${spanText(i)}`).join(", ") })}
                  </p>
                ) : (
                  <p>{t("schedule.staysCovered")}</p>
                ))}
              {limits.map((p) => (
                <p key={"week" in p ? p.week : p.problem} className="font-semibold text-destructive">
                  {personProblemText(p, nameOf(r.profileId), view, t, f)}
                </p>
              ))}
            </div>
            <div className="flex gap-2">
              <ActionButton variant="outline" action={decideChange.bind(null, r.id, "rejected", branchId)}>
                {t("schedule.reject")}
              </ActionButton>
              <ActionButton action={decideChange.bind(null, r.id, "approved", branchId)}>{t("schedule.approve")}</ActionButton>
            </div>
          </div>
        );
      })}
    </Card>
  );
}

const issueWords = (issue: DayIssue, t: Translate) =>
  issue.allDay ? t("roster.allDay", { problems: problemText(issue.problems, t) }) : `${problemText(issue.problems, t)} ${spanText(issue)}`;

function board(view: ScheduleView, colors: Map<string, number>, t: Translate): BoardDay[] {
  const inside = new Map(view.days.map((d) => [d.day, d]));
  const nameOf = new Map(view.members.map((m) => [m.id, m.staff.name]));
  const days: BoardDay[] = [];
  for (let day = weekStartOf(view.from); day <= plusDays(weekStartOf(view.to), 6); day = plusDays(day, 1)) {
    const info = inside.get(day);
    if (!info) {
      days.push({ day, inside: false, holiday: null, closed: false, times: null, cells: [], problems: [] });
      continue;
    }
    days.push({
      day,
      inside: true,
      holiday: view.holidays.get(day) ?? null,
      closed: view.hasOpeningHours && !info.open,
      times: info.open && shiftTimes(info.open, view.rules),
      cells: view.people
        .map((p) => {
          const shifts = (view.plan.get(p.id)?.get(day) ?? []).map(({ start, end }) => ({ start, end }));
          const state =
            shifts.length > 0
              ? ("work" as const)
              : p.leave.has(day)
                ? ("leave" as const)
                : p.away.has(day)
                  ? ("away" as const)
                  : p.notEmployed.has(day)
                    ? ("none" as const)
                    : ("off" as const);
          return {
            id: p.id,
            name: nameOf.get(p.id) ?? "",
            color: colors.get(p.id) ?? 1,
            state,
            shifts,
            missed: state === "work" && p.wishes.has(day),
          };
        })
        .sort((a, b) => (a.shifts[0]?.start ?? 9999) - (b.shifts[0]?.start ?? 9999)),
      problems: view.issuesOn(day).map((i) => ({ text: issueWords(i, t), over: i.over })),
    });
  }
  return days;
}

/** What a manager should look at: problems first, then wishes that did not fit. */
function checks(view: ScheduleView, nameOf: (id: string) => string, daysOff: number, t: Translate, f: Format) {
  const issues = view.days.map(({ day }) => ({
    day,
    issues: view.issuesOn(day).flatMap((i) => (i.over ? [] : [{ ...i, state: "now" as const }])),
  }));
  const red = groupIssues(issues).map(({ issue, days }) =>
    t("roster.warnSegment", { days: dayListText(days, f.dayShort, t), time: spanText(issue), problems: problemText(issue.problems, t) }),
  );
  for (const p of personProblems(view.days, view.people, view.rules, view.plan)) red.push(personProblemText(p, nameOf(p.id), view, t, f));
  const why = wishReasons(view.days, view.people, view.rules, view.plan);
  const missed = view.people.flatMap((p) =>
    view.days
      .filter((d) => p.wishes.has(d.day) && (view.plan.get(p.id)?.get(d.day)?.length ?? 0) > 0)
      .map((d) =>
        t("schedule.askedFor", {
          name: nameOf(p.id),
          day: shortDay(d.day, t, f),
          why: reasonText(why(p.id, d.day), t, nameOf, { daysOff, maxRun: view.rules.maxRun }),
        }),
      ),
  );
  return { red, missed };
}

function Summary({ view, colors, nameOf, t }: { view: ScheduleView; colors: Map<string, number>; nameOf: (id: string) => string; t: Translate }) {
  const sums = summarise(view.days, view.people, view.rules, view.plan);
  const wish = (w: { got: number; of: number } | null) => (w ? t("schedule.someOf", w) : t("schedule.noneAsked"));
  return (
    <Table>
      <THead>
        <tr>
          <TH>{t("schedule.person")}</TH>
          <TH className="text-right">{t("schedule.days")}</TH>
          <TH className="text-right">{t("schedule.hours")}</TH>
          <TH className="text-right">{t("schedule.overtime")}</TH>
          <TH className="text-right">{t("schedule.daysOff")}</TH>
          <TH className="text-right">{t("schedule.shiftWishes")}</TH>
          <TH className="text-right">{t("schedule.dayWishes")}</TH>
        </tr>
      </THead>
      <TBody>
        {view.people.map((p) => {
          const s = sums.get(p.id)!;
          return (
            <TR key={p.id} data-summary={nameOf(p.id)}>
              <TD className="font-medium">
                <span className="flex items-center gap-2" style={paint(colors.get(p.id) ?? 1)}>
                  <span className="size-3.5 shrink-0 rounded bg-(--p-line)" aria-hidden />
                  {nameOf(p.id)}
                </span>
              </TD>
              <TD className="text-right whitespace-nowrap tabular-nums">{s.days}</TD>
              <TD className="text-right whitespace-nowrap tabular-nums">{t("roster.hoursShort", { hours: hoursText(s.workMinutes) })}</TD>
              <TD className="text-right whitespace-nowrap tabular-nums">{t("roster.hoursShort", { hours: hoursText(s.overtimeMinutes) })}</TD>
              <TD className="text-right whitespace-nowrap tabular-nums">{s.daysOff}</TD>
              <TD className="text-right whitespace-nowrap tabular-nums">{wish(s.shiftWishes)}</TD>
              <TD className="text-right whitespace-nowrap tabular-nums">{wish(s.dayWishes)}</TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

function Rules({
  view,
  daysOff,
  times,
  t,
}: {
  view: ScheduleView;
  daysOff: number;
  times: Record<ShiftName, { start: number; end: number }> | null;
  t: Translate;
}) {
  const { rules } = view;
  const lines = [
    t("schedule.rule1", { off: daysOff, cap: hoursText(rules.capWeekMinutes) }),
    t("schedule.rule2"),
    ...(times
      ? [
          t("schedule.rule3", {
            morning: spanText(times.morning),
            evening: spanText(times.evening),
            hours: hoursText(rules.normalDayMinutes),
          }),
          t("schedule.rule4", { full: spanText(times.full) }),
        ]
      : []),
    t("schedule.rule5", { max: rules.maxRun }),
    ...(rules.requirePharmacist || rules.slots.length > 0 ? [t("schedule.rule6")] : []),
    t("schedule.rule7"),
    t("schedule.rule8"),
    t("schedule.rule9"),
  ];
  return (
    <Card className="p-5">
      <details data-schedule-rules>
        <summary className="cursor-pointer font-medium">{t("schedule.rules")}</summary>
        <ul className="mt-3 grid list-disc gap-1.5 pl-5 text-sm">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </Card>
  );
}
