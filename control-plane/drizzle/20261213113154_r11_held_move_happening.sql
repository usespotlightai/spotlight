ALTER TABLE "task" ADD COLUMN "move_held_why" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "move_held_happening" text;--> statement-breakpoint
ALTER TABLE "task_hold" ADD COLUMN "held_move_why" text;--> statement-breakpoint
ALTER TABLE "task_hold" ADD COLUMN "held_move_happening" text;