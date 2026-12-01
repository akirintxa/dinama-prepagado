CREATE TABLE `audit_log` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` bigint unsigned,
	`action` varchar(64) NOT NULL,
	`entity` varchar(64) NOT NULL DEFAULT '',
	`entity_id` varchar(64),
	`ip` varchar(64) NOT NULL DEFAULT '',
	`data` json,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `audit_log_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `bcv_rates` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`rate_date` date NOT NULL,
	`rate` decimal(20,4) NOT NULL,
	`source` enum('auto','manual') NOT NULL,
	`reason` varchar(255),
	`created_by` bigint unsigned,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `bcv_rates_id` PRIMARY KEY(`id`),
	CONSTRAINT `bcv_rates_date_uq` UNIQUE(`rate_date`)
);
--> statement-breakpoint
CREATE TABLE `companies` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`rif` varchar(20) NOT NULL,
	`name` varchar(200) NOT NULL,
	`contact` varchar(200) NOT NULL DEFAULT '',
	`service_sid` varchar(64) NOT NULL,
	`api_key_enc` varchar(1024) NOT NULL DEFAULT '',
	`keyword` varchar(64) NOT NULL DEFAULT '',
	`active` boolean NOT NULL DEFAULT true,
	`overdraft_limit_bs` decimal(20,4) NOT NULL DEFAULT '0',
	`max_users` int NOT NULL DEFAULT 2,
	`webhook_token` varchar(64) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `companies_id` PRIMARY KEY(`id`),
	CONSTRAINT `companies_rif_uq` UNIQUE(`rif`),
	CONSTRAINT `companies_webhook_token_uq` UNIQUE(`webhook_token`),
	CONSTRAINT `companies_max_users_chk` CHECK(`companies`.`max_users` BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`company_id` bigint unsigned NOT NULL,
	`lot_id` bigint unsigned,
	`type` enum('recharge','debit','refund','adjustment','correction') NOT NULL,
	`amount_bs` decimal(20,4) NOT NULL,
	`shipment_id` bigint unsigned,
	`user_id` bigint unsigned,
	`reason` varchar(255) NOT NULL DEFAULT '',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ledger_entries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `lot_balances` (
	`lot_id` bigint unsigned NOT NULL,
	`company_id` bigint unsigned NOT NULL,
	`balance_bs` decimal(20,4) NOT NULL,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `lot_balances_lot_id` PRIMARY KEY(`lot_id`)
);
--> statement-breakpoint
CREATE TABLE `lots` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`company_id` bigint unsigned NOT NULL,
	`product_id` bigint unsigned NOT NULL,
	`product_name` varchar(120) NOT NULL,
	`volume` int NOT NULL,
	`price_usd` decimal(20,4) NOT NULL,
	`payment_date` date NOT NULL,
	`payment_ref` varchar(120) NOT NULL,
	`bcv_rate` decimal(20,4) NOT NULL,
	`bcv_rate_date` date NOT NULL,
	`amount_bs` decimal(20,4) NOT NULL,
	`unit_price_bs` decimal(20,8) NOT NULL,
	`expires_at` timestamp,
	`created_by` bigint unsigned,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `lots_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `operator_rates` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`operator` enum('digitel','movistar','movilnet') NOT NULL,
	`rate_bs` decimal(20,8) NOT NULL,
	`valid_from` date NOT NULL,
	`created_by` bigint unsigned,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `operator_rates_id` PRIMARY KEY(`id`),
	CONSTRAINT `operator_rates_uq` UNIQUE(`operator`,`valid_from`)
);
--> statement-breakpoint
CREATE TABLE `password_tokens` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` bigint unsigned NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`purpose` enum('reset','invite') NOT NULL,
	`expires_at` timestamp NOT NULL,
	`used_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `password_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `password_tokens_hash_uq` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`name` varchar(120) NOT NULL,
	`volume` int NOT NULL,
	`price_usd` decimal(20,4) NOT NULL,
	`deleted_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `products_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`company_id` bigint unsigned,
	`email` varchar(190) NOT NULL,
	`name` varchar(200) NOT NULL,
	`role` enum('dinama_admin','company_admin','company_user') NOT NULL,
	`password_hash` varchar(255),
	`totp_secret_enc` varchar(255),
	`failed_attempts` int NOT NULL DEFAULT 0,
	`locked` boolean NOT NULL DEFAULT false,
	`active` boolean NOT NULL DEFAULT true,
	`last_login_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_email_uq` UNIQUE(`email`)
);
--> statement-breakpoint
ALTER TABLE `bcv_rates` ADD CONSTRAINT `bcv_rates_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ledger_entries` ADD CONSTRAINT `ledger_entries_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ledger_entries` ADD CONSTRAINT `ledger_entries_lot_id_lots_id_fk` FOREIGN KEY (`lot_id`) REFERENCES `lots`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ledger_entries` ADD CONSTRAINT `ledger_entries_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lot_balances` ADD CONSTRAINT `lot_balances_lot_id_lots_id_fk` FOREIGN KEY (`lot_id`) REFERENCES `lots`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lot_balances` ADD CONSTRAINT `lot_balances_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lots` ADD CONSTRAINT `lots_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lots` ADD CONSTRAINT `lots_product_id_products_id_fk` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lots` ADD CONSTRAINT `lots_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `operator_rates` ADD CONSTRAINT `operator_rates_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `password_tokens` ADD CONSTRAINT `password_tokens_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `audit_created_idx` ON `audit_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `audit_action_idx` ON `audit_log` (`action`);--> statement-breakpoint
CREATE INDEX `ledger_company_idx` ON `ledger_entries` (`company_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `ledger_lot_idx` ON `ledger_entries` (`lot_id`);--> statement-breakpoint
CREATE INDEX `lots_company_idx` ON `lots` (`company_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `users_company_idx` ON `users` (`company_id`);