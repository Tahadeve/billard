ALTER TABLE `Game` ADD COLUMN `clientId` VARCHAR(191) NULL;
CREATE UNIQUE INDEX `Game_clientId_key` ON `Game`(`clientId`);

CREATE TABLE `SyncOperation` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('START_GAME', 'TOKEN_SALE', 'COMPLIMENTARY_TOKENS', 'FINISH_GAME') NOT NULL,
    `status` ENUM('SYNCED', 'CONFLICT') NOT NULL,
    `request` JSON NOT NULL,
    `error` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `syncedAt` DATETIME(3) NULL,
    PRIMARY KEY (`id`),
    INDEX `SyncOperation_status_createdAt_idx` (`status`, `createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
