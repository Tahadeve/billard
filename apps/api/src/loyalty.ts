export type LoyaltyEligibleContext = { tableKind: "ENGLISH_CLASSIC" | "ARENA" | "SNOOKER"; paid: boolean; complimentary?: boolean; reward?: boolean };

export function pointsForPurchasedTokens(quantity: number, pointsPerToken: number, context: LoyaltyEligibleContext): number {
  if (!Number.isInteger(quantity) || quantity <= 0 || !Number.isInteger(pointsPerToken) || pointsPerToken <= 0) throw new RangeError("Quantity and points per token must be positive integers");
  if (!context.paid || context.complimentary || context.reward || context.tableKind === "SNOOKER") return 0;
  return quantity * pointsPerToken;
}

export function availableRewards(balance: number, requiredPoints: number) {
  if (!Number.isInteger(requiredPoints) || requiredPoints <= 0) throw new RangeError("Required points must be positive");
  const available = Math.max(0, balance);
  return { count: Math.floor(available / requiredPoints), remaining: available % requiredPoints };
}

export function redeemPoints(balance: number, requiredPoints: number) {
  if (!Number.isInteger(balance) || balance < requiredPoints) throw new Error("Not enough points for this reward");
  return balance - requiredPoints;
}

export function reversalPoints(earnedPoints: number, alreadyReversed: boolean) {
  if (!Number.isInteger(earnedPoints) || earnedPoints < 0) throw new RangeError("Earned points must be a non-negative integer");
  if (alreadyReversed) throw new Error("Sale already reversed");
  return -earnedPoints;
}
