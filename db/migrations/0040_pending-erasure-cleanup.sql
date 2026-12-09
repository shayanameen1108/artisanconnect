CREATE TABLE `erasure_cleanups` (
	`request_id` text PRIMARY KEY NOT NULL,
	`address` text NOT NULL,
	`keys` text NOT NULL,
	`retry_at` integer NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `data_requests`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `erasure_cleanups_due` ON `erasure_cleanups` (`retry_at`,`request_id`);