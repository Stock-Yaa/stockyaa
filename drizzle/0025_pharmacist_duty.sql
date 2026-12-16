CREATE TABLE "pharmacist_lock_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"user_id" uuid,
	"switched_on" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pharmacist_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_how" text,
	"ended_by" uuid
);
--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "pharmacist_lock" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "pharmacist_id" uuid;--> statement-breakpoint
ALTER TABLE "pharmacist_lock_changes" ADD CONSTRAINT "pharmacist_lock_changes_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacist_lock_changes" ADD CONSTRAINT "pharmacist_lock_changes_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacist_lock_changes" ADD CONSTRAINT "pharmacist_lock_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacist_sessions" ADD CONSTRAINT "pharmacist_sessions_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacist_sessions" ADD CONSTRAINT "pharmacist_sessions_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacist_sessions" ADD CONSTRAINT "pharmacist_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacist_sessions" ADD CONSTRAINT "pharmacist_sessions_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pharmacist_lock_changes_branch_idx" ON "pharmacist_lock_changes" USING btree ("branch_id","created_at");--> statement-breakpoint
CREATE INDEX "pharmacist_sessions_branch_idx" ON "pharmacist_sessions" USING btree ("pharmacy_id","branch_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "pharmacist_sessions_one_open_idx" ON "pharmacist_sessions" USING btree ("user_id","branch_id") WHERE "pharmacist_sessions"."ended_at" is null;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_pharmacist_id_users_id_fk" FOREIGN KEY ("pharmacist_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;