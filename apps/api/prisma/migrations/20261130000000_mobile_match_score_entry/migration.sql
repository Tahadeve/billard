ALTER TABLE `TournamentMatch`
  ADD COLUMN `scoreEntryTokenA` VARCHAR(64) NULL,
  ADD COLUMN `scoreEntryTokenB` VARCHAR(64) NULL,
  ADD COLUMN `scoreProposal` JSON NULL,
  ADD COLUMN `scoreProposalBy` VARCHAR(1) NULL,
  ADD COLUMN `scoreProposalAt` DATETIME(3) NULL,
  ADD COLUMN `scoreProposalStatus` VARCHAR(30) NULL,
  ADD UNIQUE INDEX `TournamentMatch_scoreEntryTokenA_key` (`scoreEntryTokenA`),
  ADD UNIQUE INDEX `TournamentMatch_scoreEntryTokenB_key` (`scoreEntryTokenB`);
