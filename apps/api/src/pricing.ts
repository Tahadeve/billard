export type PriceSettings = {
  timezone: string;
  rateChangeAt: string;
  englishDayPriceMinor: number;
  englishEveningPriceMinor: number;
  snookerDayPriceMinor: number;
  snookerEveningPriceMinor: number;
};

export function localMinutes(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  return Number(parts.find((part) => part.type === "hour")?.value ?? 0) * 60 + Number(parts.find((part) => part.type === "minute")?.value ?? 0);
}

function clockMinutes(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

export function englishTokenPriceAt(date: Date, settings: PriceSettings) {
  return localMinutes(date, settings.timezone) >= clockMinutes(settings.rateChangeAt)
    ? settings.englishEveningPriceMinor
    : settings.englishDayPriceMinor;
}

export function snookerPriceAt(startedAt: Date, settings: PriceSettings) {
  return localMinutes(startedAt, settings.timezone) >= clockMinutes(settings.rateChangeAt)
    ? settings.snookerEveningPriceMinor
    : settings.snookerDayPriceMinor;
}

export function calculateAmountDue(snookerPriceMinor: number | null, tokenSales: { totalMinor: number }[]) {
  return (snookerPriceMinor ?? 0) + tokenSales.reduce((sum, sale) => sum + sale.totalMinor, 0);
}
