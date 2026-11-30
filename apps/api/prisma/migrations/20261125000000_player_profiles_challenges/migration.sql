ALTER TABLE `Settings`
  ADD COLUMN `loyaltyPointsPerGame` INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN `loyaltyChallengeBonus` INTEGER NOT NULL DEFAULT 25;

ALTER TABLE `Game`
  ADD COLUMN `isChallenge` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `challengeWinnerMemberId` VARCHAR(191) NULL;

ALTER TABLE `Player`
  ADD COLUMN `memberId` VARCHAR(191) NULL;
CREATE INDEX `Player_memberId_idx` ON `Player`(`memberId`);
ALTER TABLE `Player`
  ADD CONSTRAINT `Player_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `LoyaltyMember`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `Game`
  ADD CONSTRAINT `Game_challengeWinnerMemberId_fkey` FOREIGN KEY (`challengeWinnerMemberId`) REFERENCES `LoyaltyMember`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `LoyaltyTransaction`
  MODIFY COLUMN `type` ENUM('EARN', 'REDEEM', 'ADJUSTMENT', 'REVERSAL', 'GAME_EARN', 'CHALLENGE_WIN') NOT NULL,
  ADD COLUMN `sourceGameId` VARCHAR(191) NULL;
CREATE INDEX `LoyaltyTransaction_sourceGameId_idx` ON `LoyaltyTransaction`(`sourceGameId`);
CREATE UNIQUE INDEX `LoyaltyTransaction_memberId_sourceGameId_type_key` ON `LoyaltyTransaction`(`memberId`, `sourceGameId`, `type`);
ALTER TABLE `LoyaltyTransaction`
  ADD CONSTRAINT `LoyaltyTransaction_sourceGameId_fkey` FOREIGN KEY (`sourceGameId`) REFERENCES `Game`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;