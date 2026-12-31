CREATE TABLE "generated_artifacts" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"conversation_id" text,
	"kind" text NOT NULL,
	"format" text NOT NULL,
	"title" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_size" integer NOT NULL,
	"storage_name" text NOT NULL,
	"sha256" text NOT NULL,
	"prompt" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "generated_files" jsonb;--> statement-breakpoint
ALTER TABLE "generated_artifacts" ADD CONSTRAINT "generated_artifacts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_artifacts" ADD CONSTRAINT "generated_artifacts_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "generated_artifacts_user_created_idx" ON "generated_artifacts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "generated_artifacts_conv_idx" ON "generated_artifacts" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "generated_artifacts_dedup_idx" ON "generated_artifacts" USING btree ("user_id","conversation_id","format","sha256");