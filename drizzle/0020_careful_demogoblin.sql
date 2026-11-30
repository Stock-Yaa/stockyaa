ALTER TABLE "dispensed_labels" ADD COLUMN "template" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "dispensed_labels" ADD COLUMN "copies" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "pharmacies" ADD COLUMN "label_template" text DEFAULT 'standard' NOT NULL;