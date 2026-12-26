CREATE TABLE "ot_rate_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"rate" numeric(12, 2),
	"holiday_rate" numeric(12, 2),
	"effective_from" date NOT NULL,
	"set_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ot_rate_history" ADD CONSTRAINT "ot_rate_history_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ot_rate_history" ADD CONSTRAINT "ot_rate_history_profile_id_staff_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."staff_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ot_rate_history" ADD CONSTRAINT "ot_rate_history_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ot_rate_history_profile_day_idx" ON "ot_rate_history" USING btree ("profile_id","effective_from");