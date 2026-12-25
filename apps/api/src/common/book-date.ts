// A civil accounting date is stored as UTC midnight. Keep audit timestamps as actual instants.
export function bookDate(now = Date.now()) {
  const pakistan = new Date(now + 18_000_000);
  return new Date(
    Date.UTC(
      pakistan.getUTCFullYear(),
      pakistan.getUTCMonth(),
      pakistan.getUTCDate(),
    ),
  );
}
