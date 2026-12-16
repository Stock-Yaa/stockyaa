CREATE TABLE "register_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"form" text NOT NULL,
	"entry_date" date NOT NULL,
	"product_id" uuid,
	"product_name" text NOT NULL,
	"batch_id" uuid,
	"batch_number" text,
	"manufacturer" text,
	"quantity" integer NOT NULL,
	"unit" text NOT NULL,
	"balance_after" integer,
	"counterparty_name" text,
	"counterparty_address" text,
	"patient_age" text,
	"prescriber_name" text,
	"prescriber_address" text,
	"prescriber_license" text,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"document_no" text,
	"pharmacist_id" uuid,
	"reverses_entry_id" uuid,
	"signed_by" uuid,
	"signed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "register_print_marks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"form" text NOT NULL,
	"month" date NOT NULL,
	"signed_on" date NOT NULL,
	"marked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sale_prescriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"prescriber_name" text NOT NULL,
	"prescriber_address" text NOT NULL,
	"prescriber_license" text,
	"patient_name" text NOT NULL,
	"patient_age" text NOT NULL,
	"patient_address" text NOT NULL,
	"image_path" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "license_number" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "pack_size" text;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "buyer_name" text;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "on_prescription" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "prescription_waived_by" uuid;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_pharmacist_id_users_id_fk" FOREIGN KEY ("pharmacist_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_entries" ADD CONSTRAINT "register_entries_signed_by_users_id_fk" FOREIGN KEY ("signed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_print_marks" ADD CONSTRAINT "register_print_marks_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_print_marks" ADD CONSTRAINT "register_print_marks_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "register_print_marks" ADD CONSTRAINT "register_print_marks_marked_by_users_id_fk" FOREIGN KEY ("marked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_prescriptions" ADD CONSTRAINT "sale_prescriptions_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_prescriptions" ADD CONSTRAINT "sale_prescriptions_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "register_entries_form_idx" ON "register_entries" USING btree ("pharmacy_id","branch_id","form","entry_date");--> statement-breakpoint
CREATE INDEX "register_entries_lot_idx" ON "register_entries" USING btree ("product_id","batch_id");--> statement-breakpoint
CREATE INDEX "register_entries_document_idx" ON "register_entries" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "register_entries_source_idx" ON "register_entries" USING btree ("form","source_id") WHERE "register_entries"."reverses_entry_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "register_entries_reverses_idx" ON "register_entries" USING btree ("reverses_entry_id") WHERE "register_entries"."reverses_entry_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "register_print_marks_idx" ON "register_print_marks" USING btree ("branch_id","form","month");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_prescriptions_sale_idx" ON "sale_prescriptions" USING btree ("sale_id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_prescription_waived_by_users_id_fk" FOREIGN KEY ("prescription_waived_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;