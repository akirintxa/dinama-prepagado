CREATE TABLE `shipment_allocations` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`shipment_id` bigint unsigned NOT NULL,
	`lot_id` bigint unsigned NOT NULL,
	`segments` int NOT NULL,
	`unit_price_bs` decimal(20,8) NOT NULL,
	`amount_bs` decimal(20,4) NOT NULL,
	`refunded_segments` int NOT NULL DEFAULT 0,
	CONSTRAINT `shipment_allocations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `shipments` ADD `scheduled_at` timestamp;--> statement-breakpoint
ALTER TABLE `shipments` ADD `include_duplicates` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `shipments` ADD `billed_segments` int;--> statement-breakpoint
ALTER TABLE `shipments` ADD `billed_bs` decimal(20,4);--> statement-breakpoint
ALTER TABLE `shipments` ADD `confirmed_at` timestamp;--> statement-breakpoint
ALTER TABLE `shipments` ADD `confirmed_by` bigint unsigned;--> statement-breakpoint
ALTER TABLE `shipments` ADD `cancelled_at` timestamp;--> statement-breakpoint
ALTER TABLE `shipments` ADD `cancelled_by` bigint unsigned;--> statement-breakpoint
ALTER TABLE `shipment_allocations` ADD CONSTRAINT `shipment_allocations_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `shipment_allocations` ADD CONSTRAINT `shipment_allocations_lot_id_lots_id_fk` FOREIGN KEY (`lot_id`) REFERENCES `lots`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `shipment_allocations_idx` ON `shipment_allocations` (`shipment_id`);--> statement-breakpoint
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_confirmed_by_users_id_fk` FOREIGN KEY (`confirmed_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `shipments` ADD CONSTRAINT `shipments_cancelled_by_users_id_fk` FOREIGN KEY (`cancelled_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;