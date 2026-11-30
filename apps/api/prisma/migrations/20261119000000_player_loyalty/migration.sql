ALTER TABLE `Settings` ADD COLUMN `loyaltyPointsPerToken` INTEGER NOT NULL DEFAULT 1;

CREATE TABLE `LoyaltyMember` (
  `id` VARCHAR(191) NOT NULL,
  `fullName` VARCHAR(191) NOT NULL,
  `phoneNumber` VARCHAR(191) NOT NULL,
  `status` ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`), UNIQUE INDEX `LoyaltyMember_phoneNumber_key` (`phoneNumber`),
  INDEX `LoyaltyMember_status_createdAt_idx` (`status`,`createdAt`), INDEX `LoyaltyMember_fullName_idx` (`fullName`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `LoyaltyReward` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `requiredPoints` INTEGER NOT NULL DEFAULT 200,
  `rewardTokens` INTEGER NOT NULL DEFAULT 10,
  `isActive` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`), INDEX `LoyaltyReward_isActive_idx` (`isActive`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `LoyaltyRuleVersion` (
  `id` VARCHAR(191) NOT NULL,
  `effectiveAt` DATETIME(3) NOT NULL,
  `pointsPerToken` INTEGER NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdById` VARCHAR(191) NULL,
  `settingsId` VARCHAR(191) NOT NULL DEFAULT 'default',
  PRIMARY KEY (`id`), UNIQUE INDEX `LoyaltyRuleVersion_effectiveAt_key` (`effectiveAt`), INDEX `LoyaltyRuleVersion_effectiveAt_idx` (`effectiveAt`),
  CONSTRAINT `LoyaltyRuleVersion_settingsId_fkey` FOREIGN KEY (`settingsId`) REFERENCES `Settings`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
INSERT INTO `LoyaltyRuleVersion` (`id`,`effectiveAt`,`pointsPerToken`,`settingsId`) VALUES ('loyalty-default-v1','2000-01-01 00:00:00.000',1,'default');

CREATE TABLE `RewardRedemption` (
  `id` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(191) NOT NULL,
  `memberId` VARCHAR(191) NOT NULL,
  `rewardId` VARCHAR(191) NOT NULL,
  `gameId` VARCHAR(191) NOT NULL,
  `tableId` VARCHAR(191) NOT NULL,
  `pointsUsed` INTEGER NOT NULL,
  `freeTokensGranted` INTEGER NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdById` VARCHAR(191) NULL,
  PRIMARY KEY (`id`), UNIQUE INDEX `RewardRedemption_idempotencyKey_key` (`idempotencyKey`), INDEX `RewardRedemption_memberId_createdAt_idx` (`memberId`,`createdAt`), INDEX `RewardRedemption_gameId_createdAt_idx` (`gameId`,`createdAt`),
  CONSTRAINT `RewardRedemption_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `LoyaltyMember`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `RewardRedemption_rewardId_fkey` FOREIGN KEY (`rewardId`) REFERENCES `LoyaltyReward`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `RewardRedemption_gameId_fkey` FOREIGN KEY (`gameId`) REFERENCES `Game`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `RewardRedemption_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `BilliardTable`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `RewardRedemption_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `LoyaltyTransaction` (
  `id` VARCHAR(191) NOT NULL,
  `memberId` VARCHAR(191) NOT NULL,
  `type` ENUM('EARN','REDEEM','ADJUSTMENT','REVERSAL') NOT NULL,
  `points` INTEGER NOT NULL,
  `tokenSaleId` VARCHAR(191) NULL,
  `rewardRedemptionId` VARCHAR(191) NULL,
  `reversalOfId` VARCHAR(191) NULL,
  `reason` VARCHAR(500) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdById` VARCHAR(191) NULL,
  PRIMARY KEY (`id`), UNIQUE INDEX `LoyaltyTransaction_tokenSaleId_key` (`tokenSaleId`), UNIQUE INDEX `LoyaltyTransaction_rewardRedemptionId_key` (`rewardRedemptionId`), UNIQUE INDEX `LoyaltyTransaction_reversalOfId_key` (`reversalOfId`), INDEX `LoyaltyTransaction_memberId_createdAt_idx` (`memberId`,`createdAt`), INDEX `LoyaltyTransaction_type_createdAt_idx` (`type`,`createdAt`),
  CONSTRAINT `LoyaltyTransaction_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `LoyaltyMember`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `LoyaltyTransaction_tokenSaleId_fkey` FOREIGN KEY (`tokenSaleId`) REFERENCES `TokenSale`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `LoyaltyTransaction_rewardRedemptionId_fkey` FOREIGN KEY (`rewardRedemptionId`) REFERENCES `RewardRedemption`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `LoyaltyTransaction_reversalOfId_fkey` FOREIGN KEY (`reversalOfId`) REFERENCES `LoyaltyTransaction`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `LoyaltyTransaction_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `TokenSale` ADD COLUMN `loyaltyMemberId` VARCHAR(191) NULL, ADD COLUMN `reversedAt` DATETIME(3) NULL, ADD COLUMN `reversalReason` VARCHAR(500) NULL, ADD COLUMN `reversedById` VARCHAR(191) NULL;
ALTER TABLE `TokenSale` ADD INDEX `TokenSale_loyaltyMemberId_soldAt_idx` (`loyaltyMemberId`, `soldAt`), ADD CONSTRAINT `TokenSale_loyaltyMemberId_fkey` FOREIGN KEY (`loyaltyMemberId`) REFERENCES `LoyaltyMember`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `ComplimentaryTokens` ADD COLUMN `redemptionId` VARCHAR(191) NULL, ADD UNIQUE INDEX `ComplimentaryTokens_redemptionId_key` (`redemptionId`), ADD CONSTRAINT `ComplimentaryTokens_redemptionId_fkey` FOREIGN KEY (`redemptionId`) REFERENCES `RewardRedemption`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `GameLoyaltyMember` (
  `id` VARCHAR(191) NOT NULL,
  `gameId` VARCHAR(191) NOT NULL,
  `memberId` VARCHAR(191) NOT NULL,
  `addedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`), UNIQUE INDEX `GameLoyaltyMember_gameId_memberId_key` (`gameId`,`memberId`), INDEX `GameLoyaltyMember_memberId_addedAt_idx` (`memberId`,`addedAt`),
  CONSTRAINT `GameLoyaltyMember_gameId_fkey` FOREIGN KEY (`gameId`) REFERENCES `Game`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `GameLoyaltyMember_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `LoyaltyMember`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
