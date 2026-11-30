CREATE TABLE `User` (
    `id` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `displayName` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(191) NOT NULL,
    `role` ENUM('ADMIN', 'EMPLOYEE') NOT NULL DEFAULT 'EMPLOYEE',
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `BilliardTable` (
    `id` VARCHAR(191) NOT NULL,
    `number` INTEGER NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `kind` ENUM('ENGLISH_CLASSIC', 'ARENA', 'SNOOKER') NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Settings` (
    `id` VARCHAR(191) NOT NULL DEFAULT 'default',
    `venueName` VARCHAR(191) NOT NULL DEFAULT 'Billiard Manager',
    `timezone` VARCHAR(191) NOT NULL DEFAULT 'Africa/Casablanca',
    `businessStartAt` VARCHAR(191) NOT NULL DEFAULT '09:00',
    `rateChangeAt` VARCHAR(191) NOT NULL DEFAULT '17:00',
    `closingAt` VARCHAR(191) NOT NULL DEFAULT '02:00',
    `englishDayPriceMinor` INTEGER NOT NULL DEFAULT 500,
    `englishEveningPriceMinor` INTEGER NOT NULL DEFAULT 600,
    `snookerDayPriceMinor` INTEGER NOT NULL DEFAULT 2500,
    `snookerEveningPriceMinor` INTEGER NOT NULL DEFAULT 3000,
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Game` (
    `id` VARCHAR(191) NOT NULL,
    `tableId` VARCHAR(191) NOT NULL,
    `activeTableId` VARCHAR(191) NULL,
    `status` ENUM('ACTIVE', 'COMPLETED') NOT NULL DEFAULT 'ACTIVE',
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `endedAt` DATETIME(3) NULL,
    `observations` TEXT NULL,
    `snookerPriceMinor` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    CONSTRAINT `Game_completed_end_time_check` CHECK ((`status` = 'ACTIVE' AND `endedAt` IS NULL) OR (`status` = 'COMPLETED' AND `endedAt` IS NOT NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Player` (
    `id` VARCHAR(191) NOT NULL,
    `gameId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Transaction` (
    `id` VARCHAR(191) NOT NULL,
    `clientId` VARCHAR(191) NULL,
    `gameId` VARCHAR(191) NOT NULL,
    `kind` ENUM('TOKEN_SALE', 'COMPLIMENTARY_TOKENS', 'SNOOKER_GAME', 'PAYMENT') NOT NULL,
    `quantity` INTEGER NULL,
    `unitPriceMinor` INTEGER NULL,
    `amountMinor` INTEGER NOT NULL,
    `occurredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TokenSale` (
    `id` VARCHAR(191) NOT NULL,
    `gameId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unitPriceMinor` INTEGER NOT NULL,
    `totalMinor` INTEGER NOT NULL,
    `soldAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `transactionId` VARCHAR(191) NOT NULL,
    PRIMARY KEY (`id`),
    CONSTRAINT `TokenSale_positive_values_check` CHECK (`quantity` > 0 AND `unitPriceMinor` >= 0 AND `totalMinor` >= 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ComplimentaryTokens` (
    `id` VARCHAR(191) NOT NULL,
    `gameId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `grantedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `transactionId` VARCHAR(191) NOT NULL,
    PRIMARY KEY (`id`),
    CONSTRAINT `ComplimentaryTokens_positive_quantity_check` CHECK (`quantity` > 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Payment` (
    `id` VARCHAR(191) NOT NULL,
    `gameId` VARCHAR(191) NOT NULL,
    `amountMinor` INTEGER NOT NULL,
    `paidAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `idempotencyKey` VARCHAR(191) NOT NULL,
    `transactionId` VARCHAR(191) NOT NULL,
    PRIMARY KEY (`id`),
    CONSTRAINT `Payment_nonnegative_amount_check` CHECK (`amountMinor` >= 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `BilliardTable_number_key` ON `BilliardTable`(`number`);
CREATE UNIQUE INDEX `User_username_key` ON `User`(`username`);
CREATE UNIQUE INDEX `Game_activeTableId_key` ON `Game`(`activeTableId`);
CREATE INDEX `Game_tableId_status_idx` ON `Game`(`tableId`, `status`);
CREATE INDEX `Game_status_startedAt_idx` ON `Game`(`status`, `startedAt`);
CREATE INDEX `Player_gameId_idx` ON `Player`(`gameId`);
CREATE UNIQUE INDEX `TokenSale_transactionId_key` ON `TokenSale`(`transactionId`);
CREATE INDEX `TokenSale_gameId_soldAt_idx` ON `TokenSale`(`gameId`, `soldAt`);
CREATE UNIQUE INDEX `ComplimentaryTokens_transactionId_key` ON `ComplimentaryTokens`(`transactionId`);
CREATE INDEX `ComplimentaryTokens_gameId_grantedAt_idx` ON `ComplimentaryTokens`(`gameId`, `grantedAt`);
CREATE UNIQUE INDEX `Payment_idempotencyKey_key` ON `Payment`(`idempotencyKey`);
CREATE UNIQUE INDEX `Payment_transactionId_key` ON `Payment`(`transactionId`);
CREATE UNIQUE INDEX `Transaction_clientId_key` ON `Transaction`(`clientId`);
CREATE INDEX `Transaction_occurredAt_kind_idx` ON `Transaction`(`occurredAt`, `kind`);
CREATE INDEX `Transaction_gameId_occurredAt_idx` ON `Transaction`(`gameId`, `occurredAt`);

ALTER TABLE `Game` ADD CONSTRAINT `Game_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `BilliardTable`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `Player` ADD CONSTRAINT `Player_gameId_fkey` FOREIGN KEY (`gameId`) REFERENCES `Game`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `Transaction` ADD CONSTRAINT `Transaction_gameId_fkey` FOREIGN KEY (`gameId`) REFERENCES `Game`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `TokenSale` ADD CONSTRAINT `TokenSale_gameId_fkey` FOREIGN KEY (`gameId`) REFERENCES `Game`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `TokenSale` ADD CONSTRAINT `TokenSale_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `Transaction`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `ComplimentaryTokens` ADD CONSTRAINT `ComplimentaryTokens_gameId_fkey` FOREIGN KEY (`gameId`) REFERENCES `Game`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `ComplimentaryTokens` ADD CONSTRAINT `ComplimentaryTokens_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `Transaction`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `Payment` ADD CONSTRAINT `Payment_gameId_fkey` FOREIGN KEY (`gameId`) REFERENCES `Game`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `Payment` ADD CONSTRAINT `Payment_transactionId_fkey` FOREIGN KEY (`transactionId`) REFERENCES `Transaction`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
