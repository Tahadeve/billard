import "../src/config.js";
import { PrismaClient, TableKind } from "../generated/client-v4/index.js";

const prisma = new PrismaClient();
const initialTables = [
  { number: 1, name: "Table 1", kind: TableKind.ENGLISH_CLASSIC },
  { number: 2, name: "Table 2", kind: TableKind.ENGLISH_CLASSIC },
  { number: 3, name: "Table 3", kind: TableKind.ENGLISH_CLASSIC },
  { number: 4, name: "Table 4", kind: TableKind.ENGLISH_CLASSIC },
  { number: 5, name: "Arena", kind: TableKind.ARENA },
  { number: 6, name: "Snooker", kind: TableKind.SNOOKER },
];

try {
  for (const table of initialTables) {
    await prisma.billiardTable.upsert({ where: { number: table.number }, update: {}, create: table });
  }
  await prisma.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
  await prisma.loyaltyReward.upsert({ where: { id: "default-10-tokens" }, update: {}, create: { id: "default-10-tokens", name: "10 jetons gratuits", requiredPoints: 200, rewardTokens: 10 } });
  console.info("Initial tables and loyalty reward are ready.");
} finally {
  await prisma.$disconnect();
}
