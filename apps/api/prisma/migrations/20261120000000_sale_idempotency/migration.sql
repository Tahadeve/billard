ALTER TABLE `TokenSale` ADD COLUMN `clientId` VARCHAR(191) NULL, ADD UNIQUE INDEX `TokenSale_clientId_key` (`clientId`);
