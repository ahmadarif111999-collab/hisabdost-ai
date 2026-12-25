export function defaultEndDate(now = Date.now()) {
  return new Date(now + 18_000_000).toISOString().slice(0, 10);
}
export function fiscalStart(
  company?: { fiscalYearStartMonth?: number; fiscalYearStartDay?: number },
  today = defaultEndDate(),
) {
  const year = Number(today.slice(0, 4)),
    month = company?.fiscalYearStartMonth || 7,
    day = company?.fiscalYearStartDay || 1;
  const start = (y: number) =>
    new Date(
      Date.UTC(
        y,
        month - 1,
        Math.min(day, new Date(Date.UTC(y, month, 0)).getUTCDate()),
      ),
    )
      .toISOString()
      .slice(0, 10);
  return today >= start(year) ? start(year) : start(year - 1);
}
