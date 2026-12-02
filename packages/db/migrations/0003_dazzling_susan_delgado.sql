CREATE TABLE `forbidden_phrases` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`phrase` varchar(200) NOT NULL,
	`normalized` varchar(200) NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`created_by` bigint unsigned,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `forbidden_phrases_id` PRIMARY KEY(`id`),
	CONSTRAINT `forbidden_phrases_normalized_uq` UNIQUE(`normalized`)
);
--> statement-breakpoint
CREATE TABLE `optout_numbers` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`company_id` bigint unsigned NOT NULL,
	`phone` varchar(16) NOT NULL,
	`opted_out_at` timestamp NOT NULL DEFAULT (now()),
	`source` enum('dinama_sync','initial_load','manual') NOT NULL,
	`removed_at` timestamp,
	CONSTRAINT `optout_numbers_id` PRIMARY KEY(`id`),
	CONSTRAINT `optout_company_phone_uq` UNIQUE(`company_id`,`phone`)
);
--> statement-breakpoint
CREATE TABLE `rejected_uploads` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`company_id` bigint unsigned NOT NULL,
	`user_id` bigint unsigned NOT NULL,
	`shipment_id` bigint unsigned,
	`file_name` varchar(255) NOT NULL,
	`rows` json NOT NULL,
	`review_status` enum('pending','contacted','false_positive','confirmed') NOT NULL DEFAULT 'pending',
	`mail_sent_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `rejected_uploads_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `shipments` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`company_id` bigint unsigned NOT NULL,
	`external_ref` varchar(120) NOT NULL,
	`category` varchar(80) NOT NULL DEFAULT '',
	`file_name` varchar(255) NOT NULL,
	`file_path` varchar(512) NOT NULL DEFAULT '',
	`status` enum('validating','ready','rejected','failed','scheduled','processing','sent','suspended') NOT NULL DEFAULT 'validating',
	`summary` json,
	`error_message` varchar(500),
	`created_by` bigint unsigned NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `shipments_id` PRIMARY KEY(`id`),
	CONSTRAINT `shipments_company_ref_uq` UNIQUE(`company_id`,`external_ref`)
);
--> statement-breakpoint
CREATE TABLE `upload_rows` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`shipment_id` bigint unsigned NOT NULL,
	`row_number` int NOT NULL,
	`state` enum('valid','invalid','duplicate','blacklisted') NOT NULL,
	`reason` varchar(32),
	`phone` varchar(16),
	`operator` enum('digitel','movistar','movilnet'),
	`text` varchar(2000),
	`encoding` enum('gsm7','ucs2'),
	`segments` int,
	CONSTRAINT `upload_rows_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `forbidden_phrases` ADD CONSTRAINT `forbidden_phrases_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `optout_numbers` ADD CONSTRAINT `optout_numbers_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rejected_uploads` ADD CONSTRAINT `rejected_uploads_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rejected_uploads` ADD CONSTRAINT `rejected_uploads_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rejected_uploads` ADD CONSTRAINT `rejected_uploads_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `upload_rows` ADD CONSTRAINT `upload_rows_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `rejected_uploads_company_idx` ON `rejected_uploads` (`company_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `shipments_company_idx` ON `shipments` (`company_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `upload_rows_shipment_idx` ON `upload_rows` (`shipment_id`,`state`,`row_number`);