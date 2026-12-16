CREATE TABLE "product_flag_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"flag" text NOT NULL,
	"mode" text NOT NULL,
	"set_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_legal_classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"legal_class" text NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"note" text,
	"set_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "regulatory_ingredient_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ingredient" text NOT NULL,
	"flag" text NOT NULL,
	"form_group" text DEFAULT 'any' NOT NULL,
	"source_note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "liquid_dosage_forms" text[] DEFAULT '{syrup,elixir,linctus,oral solution,oral suspension,oral drops,oral liquid,oral emulsion,ยาน้ำ,ยาน้ำเชื่อม}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "legal_class" text DEFAULT 'unclassified' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "legal_class" text;--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "flags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "product_flag_overrides" ADD CONSTRAINT "product_flag_overrides_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_flag_overrides" ADD CONSTRAINT "product_flag_overrides_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_flag_overrides" ADD CONSTRAINT "product_flag_overrides_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_legal_classes" ADD CONSTRAINT "product_legal_classes_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_legal_classes" ADD CONSTRAINT "product_legal_classes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_legal_classes" ADD CONSTRAINT "product_legal_classes_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_flag_overrides_product_flag_idx" ON "product_flag_overrides" USING btree ("product_id","flag");--> statement-breakpoint
CREATE INDEX "product_legal_classes_product_idx" ON "product_legal_classes" USING btree ("product_id","valid_from");--> statement-breakpoint
CREATE INDEX "product_legal_classes_pharmacy_idx" ON "product_legal_classes" USING btree ("pharmacy_id","valid_from");--> statement-breakpoint
CREATE UNIQUE INDEX "regulatory_ingredient_flags_key_idx" ON "regulatory_ingredient_flags" USING btree ("ingredient","flag","form_group");--> statement-breakpoint
CREATE INDEX "products_pharmacy_class_idx" ON "products" USING btree ("pharmacy_id","legal_class");--> statement-breakpoint
-- Seed: ingredients that give a product a regulatory flag (ประกาศ อย. 14 ก.ค. 2558
-- for ข.ย.11; sale conditions 2558 for the limits). TMT spells chlorpheniramine
-- as chlorphenamine, so both spellings are listed.
INSERT INTO "regulatory_ingredient_flags" ("ingredient", "flag", "form_group", "source_note") VALUES
('tramadol', 'ky11', 'any', 'ประกาศ อย. 14 ก.ค. 2558'),
('dextromethorphan', 'ky11', 'any', 'ประกาศ อย. 14 ก.ค. 2558'),
('brompheniramine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('carbinoxamine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('chlorpheniramine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('chlorphenamine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558 (TMT spelling of chlorpheniramine)'),
('cyproheptadine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('dexchlorpheniramine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('dexchlorphenamine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558 (TMT spelling of dexchlorpheniramine)'),
('dimenhydrinate', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('diphenhydramine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('doxylamine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('hydroxyzine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('promethazine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('triprolidine', 'ky11', 'liquid', 'ประกาศ อย. 14 ก.ค. 2558'),
('tramadol', 'limit_tramadol', 'solid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('dextromethorphan', 'limit_dxm', 'any', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('brompheniramine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('carbinoxamine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('chlorpheniramine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('chlorphenamine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558 (TMT spelling)'),
('cyproheptadine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('dexchlorpheniramine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('dexchlorphenamine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558 (TMT spelling)'),
('dimenhydrinate', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('diphenhydramine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('doxylamine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('hydroxyzine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('promethazine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('triprolidine', 'limit_antihistamine_liquid', 'liquid', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558')
ON CONFLICT DO NOTHING;
