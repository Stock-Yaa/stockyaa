CREATE TABLE "shelf_tag_prints" (
	"pharmacy_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"printed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"printed_by" uuid,
	CONSTRAINT "shelf_tag_prints_branch_id_product_id_pk" PRIMARY KEY("branch_id","product_id")
);
--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "shelf_tag_width_mm" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "shelf_tag_height_mm" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "shelf_tag_prints" ADD CONSTRAINT "shelf_tag_prints_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_tag_prints" ADD CONSTRAINT "shelf_tag_prints_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_tag_prints" ADD CONSTRAINT "shelf_tag_prints_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_tag_prints" ADD CONSTRAINT "shelf_tag_prints_printed_by_users_id_fk" FOREIGN KEY ("printed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shelf_tag_prints_product_idx" ON "shelf_tag_prints" USING btree ("product_id");