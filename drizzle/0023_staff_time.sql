CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"branch_id" uuid,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "salary_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"pay_type" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"effective_from" date NOT NULL,
	"set_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_employments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "time_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"clock_in" timestamp with time zone NOT NULL,
	"clock_out" timestamp with time zone,
	"in_source" text NOT NULL,
	"out_source" text,
	"break_minutes" integer,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "normal_hours_day" numeric(4, 2) DEFAULT 8 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "normal_hours_week" numeric(5, 2) DEFAULT 48 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "break_after_hours" numeric(4, 2) DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "break_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "hourly_rate_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "ot_rate" numeric(4, 2) DEFAULT 1.5 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "holiday_rate_monthly" numeric(4, 2) DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "holiday_rate_hourly" numeric(4, 2) DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "holiday_ot_rate" numeric(4, 2) DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "ot_cap_week" numeric(5, 2) DEFAULT 36 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "sso_employee_pct" numeric(5, 2) DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "sso_employer_pct" numeric(5, 2) DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "sso_ceiling" numeric(12, 2) DEFAULT 17500 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "sso_floor" numeric(12, 2) DEFAULT 1650 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "sso_include_ot" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "sso_include_holiday" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "sso_include_commission" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "daily_rate_method" text DEFAULT 'calendar' NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "day_off_period" text DEFAULT 'week' NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "day_off_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_settings" ADD COLUMN "grace_minutes" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "positions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "weekly_day_off" integer;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "in_sso" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "wht_type" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "wht_value" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "bank_name" text;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "bank_account" text;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "pin_hash" text;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "pin_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD COLUMN "pin_locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_history" ADD CONSTRAINT "salary_history_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_history" ADD CONSTRAINT "salary_history_profile_id_staff_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."staff_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_history" ADD CONSTRAINT "salary_history_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_employments" ADD CONSTRAINT "staff_employments_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_employments" ADD CONSTRAINT "staff_employments_profile_id_staff_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."staff_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_profile_id_staff_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."staff_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("pharmacy_id","entity","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "salary_history_profile_day_idx" ON "salary_history" USING btree ("profile_id","effective_from");--> statement-breakpoint
CREATE INDEX "staff_employments_profile_idx" ON "staff_employments" USING btree ("profile_id","start_date");--> statement-breakpoint
CREATE INDEX "time_entries_branch_in_idx" ON "time_entries" USING btree ("pharmacy_id","branch_id","clock_in");--> statement-breakpoint
CREATE INDEX "time_entries_profile_in_idx" ON "time_entries" USING btree ("profile_id","clock_in");--> statement-breakpoint
CREATE UNIQUE INDEX "time_entries_one_open_idx" ON "time_entries" USING btree ("profile_id") WHERE "time_entries"."clock_out" is null;--> statement-breakpoint
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE set null ON UPDATE no action;