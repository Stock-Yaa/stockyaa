ALTER TABLE "ai_settings" ADD COLUMN "provider" text DEFAULT 'openai' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "anthropic_key" text;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "anthropic_key_hint" text;