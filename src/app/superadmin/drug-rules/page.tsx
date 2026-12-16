import { asc } from "drizzle-orm";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { getDb } from "@/db";
import { regulatoryIngredientFlags, saleLimitRules } from "@/db/schema";
import { getT } from "@/i18n/server";
import { requireSuperAdmin } from "@/lib/auth";
import { getFormat } from "@/lib/format-server";
import { FLAG_LABEL } from "@/lib/legal-class-labels";
import { pageTitle } from "@/lib/metadata";
import { FORM_GROUP_LABEL, describeLimit } from "@/lib/sale-limit-labels";
import { setIngredientFlagActive, setLimitRuleActive } from "./actions";
import { ActiveToggle, AddIngredientButton, LimitRuleButton } from "./rule-forms";

export const generateMetadata = pageTitle("saleLimits.adminTitle");

/** The platform-wide drug rules: sale limits and the ingredient flag list. */
export default async function DrugRulesPage() {
  await requireSuperAdmin();
  const [t, f, db] = await Promise.all([getT(), getFormat(), getDb()]);
  const [limits, ingredients] = await Promise.all([
    db.select().from(saleLimitRules).orderBy(asc(saleLimitRules.flag), asc(saleLimitRules.formGroup)),
    db
      .select()
      .from(regulatoryIngredientFlags)
      .orderBy(asc(regulatoryIngredientFlags.flag), asc(regulatoryIngredientFlags.ingredient)),
  ]);

  return (
    <>
      <PageHeader title={t("saleLimits.adminTitle")} description={t("saleLimits.adminDescription")} />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>{t("saleLimits.limitsTitle")}</CardTitle>
          <LimitRuleButton />
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">{t("saleLimits.limitsHint")}</p>
          <Table>
            <THead>
              <tr>
                <TH>{t("saleLimits.colFlag")}</TH>
                <TH>{t("saleLimits.colLimit")}</TH>
                <TH>{t("saleLimits.colMessage")}</TH>
                <TH>{t("common.status")}</TH>
                <TH className="text-right">{t("common.actions")}</TH>
              </tr>
            </THead>
            <TBody>
              {limits.map((rule) => (
                <TR key={rule.id} data-limit-rule={`${rule.flag}:${rule.formGroup}`}>
                  <TD>
                    <p className="font-medium">{t(FLAG_LABEL[rule.flag])}</p>
                    <p className="text-xs text-muted-foreground">{t(FORM_GROUP_LABEL[rule.formGroup])}</p>
                  </TD>
                  <TD>{describeLimit(rule, t, f.number)}</TD>
                  <TD className="max-w-md">
                    <p>{rule.messageTh}</p>
                    <p className="text-xs text-muted-foreground">{rule.messageEn}</p>
                  </TD>
                  <TD>
                    <Badge tone={rule.active ? "success" : "muted"}>
                      {rule.active ? t("saleLimits.active") : t("saleLimits.inactive")}
                    </Badge>
                  </TD>
                  <TD className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <LimitRuleButton rule={rule} />
                      <ActiveToggle active={rule.active} action={setLimitRuleActive.bind(null, rule.id)} />
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("saleLimits.ingredientsTitle")}</CardTitle>
          <AddIngredientButton />
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">{t("saleLimits.ingredientsHint")}</p>
          <Table>
            <THead>
              <tr>
                <TH>{t("saleLimits.colIngredient")}</TH>
                <TH>{t("saleLimits.colFlag")}</TH>
                <TH>{t("saleLimits.colFormGroup")}</TH>
                <TH>{t("saleLimits.colSource")}</TH>
                <TH>{t("common.status")}</TH>
                <TH className="text-right">{t("common.actions")}</TH>
              </tr>
            </THead>
            <TBody>
              {ingredients.map((row) => (
                <TR key={row.id} data-ingredient-rule={`${row.ingredient}:${row.flag}`}>
                  <TD className="font-medium">{row.ingredient}</TD>
                  <TD>{t(FLAG_LABEL[row.flag])}</TD>
                  <TD>{t(FORM_GROUP_LABEL[row.formGroup])}</TD>
                  <TD className="max-w-xs text-xs text-muted-foreground">{row.sourceNote ?? "-"}</TD>
                  <TD>
                    <Badge tone={row.active ? "success" : "muted"}>
                      {row.active ? t("saleLimits.active") : t("saleLimits.inactive")}
                    </Badge>
                  </TD>
                  <TD className="text-right">
                    <ActiveToggle active={row.active} action={setIngredientFlagActive.bind(null, row.id)} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
