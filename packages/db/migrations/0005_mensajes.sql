CREATE TABLE `messages` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`shipment_id` bigint unsigned NOT NULL,
	`company_id` bigint unsigned NOT NULL,
	`row_number` int NOT NULL,
	`message_id` varchar(64) NOT NULL,
	`phone` varchar(16) NOT NULL,
	`operator` enum('digitel','movistar','movilnet') NOT NULL,
	`text` varchar(2000) NOT NULL,
	`segments` int NOT NULL,
	`status` enum('queued','sent','confirmed','error') NOT NULL DEFAULT 'queued',
	`detail` varchar(200),
	`block_no` int,
	`sent_at` timestamp,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `messages_id` PRIMARY KEY(`id`),
	CONSTRAINT `messages_message_id_uq` UNIQUE(`message_id`)
);
--> statement-breakpoint
ALTER TABLE `messages` ADD CONSTRAINT `messages_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `messages` ADD CONSTRAINT `messages_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `messages_shipment_idx` ON `messages` (`shipment_id`,`status`);