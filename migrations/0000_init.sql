CREATE TABLE `ai_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`purpose` text NOT NULL,
	`user_id` text,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`latency_ms` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ai_usage_day_provider_idx` ON `ai_usage` (`day`,`provider`);--> statement-breakpoint
CREATE INDEX `ai_usage_user_day_idx` ON `ai_usage` (`user_id`,`day`);--> statement-breakpoint
CREATE TABLE `ai_usage_daily` (
	`day` text NOT NULL,
	`provider` text NOT NULL,
	`purpose` text NOT NULL,
	`requests` integer DEFAULT 0 NOT NULL,
	`tokens` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`day`, `provider`, `purpose`)
);
--> statement-breakpoint
CREATE TABLE `assessment_evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`assessment_id` text NOT NULL,
	`message_id` text NOT NULL,
	`excerpt` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`assessment_id`) REFERENCES `learning_assessments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `assessment_evidence_assessment_idx` ON `assessment_evidence` (`assessment_id`);--> statement-breakpoint
CREATE TABLE `assessment_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`student_id` text NOT NULL,
	`trigger` text NOT NULL,
	`from_seq` integer NOT NULL,
	`to_seq` integer NOT NULL,
	`conversation_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 4 NOT NULL,
	`locked_until` integer,
	`next_attempt_at` integer NOT NULL,
	`last_error` text,
	`idempotency_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "assessment_jobs_status_ck" CHECK("assessment_jobs"."status" in ('pending','running','succeeded','failed','dead'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assessment_jobs_idem_uq` ON `assessment_jobs` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `assessment_jobs_status_next_idx` ON `assessment_jobs` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `assessment_jobs_project_idx` ON `assessment_jobs` (`project_id`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text,
	`actor_role` text,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`metadata` text DEFAULT '{}' NOT NULL,
	`ip_hash` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_actor_created_idx` ON `audit_logs` (`actor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_target_idx` ON `audit_logs` (`target_type`,`target_id`);--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`student_id` text NOT NULL,
	`title` text NOT NULL,
	`summary` text,
	`summary_upto_seq` integer DEFAULT 0 NOT NULL,
	`message_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `conversations_project_updated_idx` ON `conversations` (`project_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'proposed' NOT NULL,
	`proposed_by` text NOT NULL,
	`source_message_id` text,
	`decided_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "decisions_status_ck" CHECK("decisions"."status" in ('proposed','confirmed','revised','rejected'))
);
--> statement-breakpoint
CREATE INDEX `decisions_project_status_idx` ON `decisions` (`project_id`,`status`);--> statement-breakpoint
CREATE TABLE `departments` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `departments_code_uq` ON `departments` (`code`);--> statement-breakpoint
CREATE TABLE `faculty_student_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`department_id` text NOT NULL,
	`faculty_id` text NOT NULL,
	`student_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`assigned_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`faculty_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fsa_status_ck" CHECK("faculty_student_assignments"."status" in ('active','revoked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fsa_faculty_student_uq` ON `faculty_student_assignments` (`faculty_id`,`student_id`);--> statement-breakpoint
CREATE INDEX `fsa_student_status_idx` ON `faculty_student_assignments` (`student_id`,`status`);--> statement-breakpoint
CREATE INDEX `fsa_faculty_status_idx` ON `faculty_student_assignments` (`faculty_id`,`status`);--> statement-breakpoint
CREATE TABLE `learning_assessments` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`project_id` text NOT NULL,
	`student_id` text NOT NULL,
	`dimension` text NOT NULL,
	`evidence_status` text NOT NULL,
	`rubric_level` integer,
	`rationale` text NOT NULL,
	`confidence` real NOT NULL,
	`assessment_version` text NOT NULL,
	`provider` text,
	`model` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `assessment_jobs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "learning_assessments_level_ck" CHECK(("learning_assessments"."evidence_status" = 'insufficient' and "learning_assessments"."rubric_level" is null) or ("learning_assessments"."evidence_status" = 'sufficient' and "learning_assessments"."rubric_level" between 1 and 4)),
	CONSTRAINT "learning_assessments_confidence_ck" CHECK("learning_assessments"."confidence" >= 0 and "learning_assessments"."confidence" <= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `learning_assessments_job_dimension_uq` ON `learning_assessments` (`job_id`,`dimension`);--> statement-breakpoint
CREATE INDEX `learning_assessments_student_dim_idx` ON `learning_assessments` (`student_id`,`dimension`,`created_at`);--> statement-breakpoint
CREATE INDEX `learning_assessments_project_idx` ON `learning_assessments` (`project_id`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`project_id` text NOT NULL,
	`seq` integer NOT NULL,
	`sender` text NOT NULL,
	`content` text NOT NULL,
	`classification` text,
	`substantive` integer DEFAULT false NOT NULL,
	`provider` text,
	`model` text,
	`tokens_in` integer,
	`tokens_out` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "messages_sender_ck" CHECK("messages"."sender" in ('student','mentor','system'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_conversation_seq_uq` ON `messages` (`conversation_id`,`seq`);--> statement-breakpoint
CREATE INDEX `messages_project_created_idx` ON `messages` (`project_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `milestones` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`stage` text NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`due_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "milestones_status_ck" CHECK("milestones"."status" in ('planned','in_progress','done'))
);
--> statement-breakpoint
CREATE INDEX `milestones_project_position_idx` ON `milestones` (`project_id`,`position`);--> statement-breakpoint
CREATE TABLE `problem_statements` (
	`id` text PRIMARY KEY NOT NULL,
	`department_id` text NOT NULL,
	`created_by` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`description` text NOT NULL,
	`domain` text NOT NULL,
	`difficulty` text NOT NULL,
	`expected_outcomes` text DEFAULT '[]' NOT NULL,
	`constraints` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ps_difficulty_ck" CHECK("problem_statements"."difficulty" in ('foundational','intermediate','advanced')),
	CONSTRAINT "ps_status_ck" CHECK("problem_statements"."status" in ('draft','published','archived'))
);
--> statement-breakpoint
CREATE INDEX `ps_department_status_idx` ON `problem_statements` (`department_id`,`status`);--> statement-breakpoint
CREATE INDEX `ps_created_by_idx` ON `problem_statements` (`created_by`);--> statement-breakpoint
CREATE TABLE `project_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`problem_statement_id` text NOT NULL,
	`student_id` text NOT NULL,
	`assigned_by` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`problem_statement_id`) REFERENCES `problem_statements`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "pa_status_ck" CHECK("project_assignments"."status" in ('active','withdrawn'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pa_problem_student_uq` ON `project_assignments` (`problem_statement_id`,`student_id`);--> statement-breakpoint
CREATE INDEX `pa_student_idx` ON `project_assignments` (`student_id`);--> statement-breakpoint
CREATE TABLE `project_memory` (
	`project_id` text PRIMARY KEY NOT NULL,
	`scope` text DEFAULT '' NOT NULL,
	`objectives` text DEFAULT '[]' NOT NULL,
	`constraints` text DEFAULT '[]' NOT NULL,
	`open_questions` text DEFAULT '[]' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL,
	`student_id` text NOT NULL,
	`faculty_id` text NOT NULL,
	`problem_statement_id` text NOT NULL,
	`title` text NOT NULL,
	`stage` text DEFAULT 'exploration' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`assignment_id`) REFERENCES `project_assignments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`faculty_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`problem_statement_id`) REFERENCES `problem_statements`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "projects_stage_ck" CHECK("projects"."stage" in ('exploration','scope','planning','implementation','testing','reflection'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_assignment_uq` ON `projects` (`assignment_id`);--> statement-breakpoint
CREATE INDEX `projects_student_idx` ON `projects` (`student_id`);--> statement-breakpoint
CREATE INDEX `projects_faculty_idx` ON `projects` (`faculty_id`);--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` text NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`key`, `window_start`)
);
--> statement-breakpoint
CREATE INDEX `rate_limits_window_idx` ON `rate_limits` (`window_start`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`csrf_token` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`absolute_expires_at` integer NOT NULL,
	`revoked_at` integer,
	`ip_hash` text,
	`user_agent` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`department_id` text NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`password_hash` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`roll_number` text,
	`cohort` text,
	`title` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_login_at` integer,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "users_role_ck" CHECK("users"."role" in ('hod','faculty','student')),
	CONSTRAINT "users_status_ck" CHECK("users"."status" in ('active','disabled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_uq` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `users_department_role_idx` ON `users` (`department_id`,`role`);