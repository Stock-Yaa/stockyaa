CREATE TABLE "sale_limit_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flag" text NOT NULL,
	"form_group" text DEFAULT 'any' NOT NULL,
	"max_units" integer,
	"max_volume_ml" integer,
	"min_buyer_age" integer,
	"message_th" text NOT NULL,
	"message_en" text NOT NULL,
	"source_note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "pieces_per_unit" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "pack_volume_ml" numeric(10, 2);--> statement-breakpoint
CREATE UNIQUE INDEX "sale_limit_rules_key_idx" ON "sale_limit_rules" USING btree ("flag","form_group");--> statement-breakpoint
INSERT INTO "sale_limit_rules" ("flag", "form_group", "max_units", "max_volume_ml", "min_buyer_age", "message_th", "message_en", "source_note") VALUES
('limit_tramadol', 'solid', 20, NULL, 17, 'ขาย Tramadol ได้ไม่เกิน 20 เม็ด/แคปซูลต่อครั้ง และห้ามขายให้ผู้มีอายุต่ำกว่า 17 ปี', 'Tramadol: at most 20 tablets or capsules per sale, and never to a buyer under 17.', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('limit_dxm', 'solid', 20, NULL, NULL, 'ขาย Dextromethorphan ชนิดเม็ดได้ไม่เกิน 20 เม็ดต่อครั้ง', 'Dextromethorphan tablets: at most 20 per sale.', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('limit_dxm', 'liquid', 3, 180, NULL, 'ขาย Dextromethorphan ชนิดน้ำได้ไม่เกิน 3 ขวด รวมไม่เกิน 180 มล. ต่อครั้ง', 'Dextromethorphan liquid: at most 3 bottles and 180 ml in total per sale.', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558'),
('limit_antihistamine_liquid', 'liquid', 3, 180, NULL, 'ขายยาน้ำแก้แพ้กลุ่มนี้ได้ไม่เกิน 3 ขวด รวมไม่เกิน 180 มล. ต่อครั้ง', 'These antihistamine liquids: at most 3 bottles and 180 ml in total per sale.', 'หลักเกณฑ์ วิธีการ และเงื่อนไขในการขายยา พ.ศ. 2558');
