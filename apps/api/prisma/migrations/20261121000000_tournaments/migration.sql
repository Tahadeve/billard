-- DropForeignKey


-- DropIndex


-- AlterTable


-- AlterTable


-- AlterTable


-- CreateTable
CREATE TABLE `Tournament` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `description` TEXT NULL,
    `posterUrl` VARCHAR(1000) NULL,
    `discipline` ENUM('ENGLISH') NOT NULL,
    `format` ENUM('SINGLE_ELIMINATION', 'DOUBLE_ELIMINATION', 'ROUND_ROBIN', 'GROUPS_KNOCKOUT', 'LEAGUE') NOT NULL,
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `registrationOpensAt` DATETIME(3) NULL,
    `registrationClosesAt` DATETIME(3) NULL,
    `startTime` VARCHAR(5) NOT NULL,
    `minParticipants` INTEGER NOT NULL DEFAULT 2,
    `maxParticipants` INTEGER NOT NULL,
    `registrationFeeMinor` INTEGER NOT NULL DEFAULT 0,
    `prizePoolMinor` INTEGER NOT NULL DEFAULT 0,
    `prizes` TEXT NULL,
    `rules` TEXT NULL,
    `status` ENUM('DRAFT', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `groupCount` INTEGER NOT NULL DEFAULT 0,
    `groupSize` INTEGER NOT NULL DEFAULT 0,
    `qualifiersPerGroup` INTEGER NOT NULL DEFAULT 2,
    `scoringConfig` JSON NOT NULL,
    `tieBreakers` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `createdById` VARCHAR(191) NULL,

    INDEX `Tournament_status_startsAt_idx`(`status`, `startsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentParticipant` (
    `id` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `displayName` VARCHAR(120) NOT NULL,
    `phoneNumber` VARCHAR(24) NULL,
    `memberId` VARCHAR(191) NULL,
    `status` ENUM('REGISTERED', 'CONFIRMED', 'PAID', 'WITHDRAWN', 'DISQUALIFIED') NOT NULL DEFAULT 'REGISTERED',
    `seed` INTEGER NULL,
    `joinedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `idempotencyKey` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `TournamentParticipant_idempotencyKey_key`(`idempotencyKey`),
    INDEX `TournamentParticipant_tournamentId_status_joinedAt_idx`(`tournamentId`, `status`, `joinedAt`),
    INDEX `TournamentParticipant_memberId_idx`(`memberId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentGroup` (
    `id` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(40) NOT NULL,

    UNIQUE INDEX `TournamentGroup_tournamentId_name_key`(`tournamentId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentGroupMember` (
    `id` VARCHAR(191) NOT NULL,
    `groupId` VARCHAR(191) NOT NULL,
    `participantId` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `TournamentGroupMember_groupId_participantId_key`(`groupId`, `participantId`),
    UNIQUE INDEX `TournamentGroupMember_participantId_key`(`participantId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentMatch` (
    `id` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `matchNumber` INTEGER NOT NULL,
    `phase` VARCHAR(40) NOT NULL,
    `round` INTEGER NOT NULL DEFAULT 1,
    `groupId` VARCHAR(191) NULL,
    `participantAId` VARCHAR(191) NULL,
    `participantBId` VARCHAR(191) NULL,
    `tableId` VARCHAR(191) NULL,
    `scheduledAt` DATETIME(3) NULL,
    `scheduledEndAt` DATETIME(3) NULL,
    `startedAt` DATETIME(3) NULL,
    `status` ENUM('PENDING', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'FORFEIT', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `score` JSON NULL,
    `winnerId` VARCHAR(191) NULL,
    `winnerNextMatchId` VARCHAR(191) NULL,
    `winnerNextSlot` VARCHAR(1) NULL,
    `loserNextMatchId` VARCHAR(191) NULL,
    `loserNextSlot` VARCHAR(1) NULL,

    INDEX `TournamentMatch_tableId_scheduledAt_scheduledEndAt_idx`(`tableId`, `scheduledAt`, `scheduledEndAt`),
    INDEX `TournamentMatch_tournamentId_phase_round_idx`(`tournamentId`, `phase`, `round`),
    UNIQUE INDEX `TournamentMatch_tournamentId_matchNumber_key`(`tournamentId`, `matchNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentMatchScore` (
    `id` VARCHAR(191) NOT NULL,
    `matchId` VARCHAR(191) NOT NULL,
    `participantId` VARCHAR(191) NOT NULL,
    `segmentNumber` INTEGER NOT NULL,
    `score` INTEGER NOT NULL DEFAULT 0,
    `framesWon` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `TournamentMatchScore_matchId_participantId_segmentNumber_key`(`matchId`, `participantId`, `segmentNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentMatchRevision` (
    `id` VARCHAR(191) NOT NULL,
    `matchId` VARCHAR(191) NOT NULL,
    `previousScore` JSON NULL,
    `nextScore` JSON NULL,
    `reason` VARCHAR(500) NOT NULL,
    `action` VARCHAR(30) NOT NULL,
    `actorUserId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TournamentMatchRevision_matchId_createdAt_idx`(`matchId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentPayment` (
    `id` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `participantId` VARCHAR(191) NOT NULL,
    `amountMinor` INTEGER NOT NULL,
    `method` VARCHAR(12) NOT NULL DEFAULT 'CASH',
    `idempotencyKey` VARCHAR(191) NOT NULL,
    `paidAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdById` VARCHAR(191) NULL,

    UNIQUE INDEX `TournamentPayment_idempotencyKey_key`(`idempotencyKey`),
    INDEX `TournamentPayment_tournamentId_paidAt_idx`(`tournamentId`, `paidAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentPrize` (
    `id` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `place` INTEGER NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `valueMinor` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `TournamentPrize_tournamentId_place_key`(`tournamentId`, `place`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentPrizeAward` (
    `id` VARCHAR(191) NOT NULL,
    `prizeId` VARCHAR(191) NOT NULL,
    `participantId` VARCHAR(191) NOT NULL,
    `amountMinor` INTEGER NOT NULL,
    `awardedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `paidAt` DATETIME(3) NULL,
    `paidById` VARCHAR(191) NULL,
    `idempotencyKey` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `TournamentPrizeAward_idempotencyKey_key`(`idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TournamentStanding` (
    `id` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `participantId` VARCHAR(191) NOT NULL,
    `groupName` VARCHAR(40) NULL,
    `played` INTEGER NOT NULL DEFAULT 0,
    `won` INTEGER NOT NULL DEFAULT 0,
    `lost` INTEGER NOT NULL DEFAULT 0,
    `points` INTEGER NOT NULL DEFAULT 0,
    `frameDifference` INTEGER NOT NULL DEFAULT 0,
    `position` INTEGER NOT NULL DEFAULT 0,

    INDEX `TournamentStanding_tournamentId_position_idx`(`tournamentId`, `position`),
    UNIQUE INDEX `TournamentStanding_tournamentId_participantId_groupName_key`(`tournamentId`, `participantId`, `groupName`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey


-- AddForeignKey
ALTER TABLE `Tournament` ADD CONSTRAINT `Tournament_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentParticipant` ADD CONSTRAINT `TournamentParticipant_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentParticipant` ADD CONSTRAINT `TournamentParticipant_memberId_fkey` FOREIGN KEY (`memberId`) REFERENCES `LoyaltyMember`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentGroup` ADD CONSTRAINT `TournamentGroup_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentGroupMember` ADD CONSTRAINT `TournamentGroupMember_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `TournamentGroup`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentGroupMember` ADD CONSTRAINT `TournamentGroupMember_participantId_fkey` FOREIGN KEY (`participantId`) REFERENCES `TournamentParticipant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatch` ADD CONSTRAINT `TournamentMatch_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatch` ADD CONSTRAINT `TournamentMatch_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `TournamentGroup`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatch` ADD CONSTRAINT `TournamentMatch_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `BilliardTable`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatch` ADD CONSTRAINT `TournamentMatch_winnerId_fkey` FOREIGN KEY (`winnerId`) REFERENCES `TournamentParticipant`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatch` ADD CONSTRAINT `TournamentMatch_winnerNextMatchId_fkey` FOREIGN KEY (`winnerNextMatchId`) REFERENCES `TournamentMatch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatch` ADD CONSTRAINT `TournamentMatch_loserNextMatchId_fkey` FOREIGN KEY (`loserNextMatchId`) REFERENCES `TournamentMatch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatchScore` ADD CONSTRAINT `TournamentMatchScore_matchId_fkey` FOREIGN KEY (`matchId`) REFERENCES `TournamentMatch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatchScore` ADD CONSTRAINT `TournamentMatchScore_participantId_fkey` FOREIGN KEY (`participantId`) REFERENCES `TournamentParticipant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentMatchRevision` ADD CONSTRAINT `TournamentMatchRevision_matchId_fkey` FOREIGN KEY (`matchId`) REFERENCES `TournamentMatch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentPayment` ADD CONSTRAINT `TournamentPayment_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentPayment` ADD CONSTRAINT `TournamentPayment_participantId_fkey` FOREIGN KEY (`participantId`) REFERENCES `TournamentParticipant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentPrize` ADD CONSTRAINT `TournamentPrize_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentPrizeAward` ADD CONSTRAINT `TournamentPrizeAward_prizeId_fkey` FOREIGN KEY (`prizeId`) REFERENCES `TournamentPrize`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentPrizeAward` ADD CONSTRAINT `TournamentPrizeAward_participantId_fkey` FOREIGN KEY (`participantId`) REFERENCES `TournamentParticipant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentStanding` ADD CONSTRAINT `TournamentStanding_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TournamentStanding` ADD CONSTRAINT `TournamentStanding_participantId_fkey` FOREIGN KEY (`participantId`) REFERENCES `TournamentParticipant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;


