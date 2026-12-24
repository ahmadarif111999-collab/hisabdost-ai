export type SplitLine = {
  key: number;
  costCentreId: string;
  description: string;
} & (
  | { debit: string; credit: string }
  | { quantity: string; unitPrice: string; discount: string; tax: string }
);
const zero = BigInt(0),
  scale = BigInt(10000);
function units(raw: string, n = 2) {
  if (!new RegExp("^\\d{1,11}(?:\\.\\d{1," + n + "})?$").test(raw))
    throw Error("Check the line and split amount.");
  const [whole, frac = ""] = raw.split(".");
  return BigInt(whole + frac.padEnd(n, "0"));
}
function display(value: bigint, n = 2) {
  const a = String(value).padStart(n + 1, "0");
  return a.slice(0, -n) + "." + a.slice(-n);
}
const rounded = (v: bigint, d: bigint) => (v + d / BigInt(2)) / d;
export function centreSplit<T extends SplitLine>(
  row: T,
  first: string,
  last: string,
  input: string,
  percent: boolean,
  key: number,
): [T, T] {
  if (!first || !last || first === last)
    throw Error("Choose two different cost centres.");
  const a = { ...row, costCentreId: first },
    b = { ...row, costCentreId: last, key };
  function firstPart(full: bigint) {
    const amount = percent ? rounded(full * units(input), scale) : units(input);
    if (amount <= zero || amount >= full)
      throw Error("Both shares must be positive after rounding.");
    return amount;
  }
  if ("debit" in row && "debit" in a && "debit" in b) {
    const debit = units(row.debit || "0"),
      credit = units(row.credit || "0");
    if (debit > zero === credit > zero)
      throw Error("Fill one side of this line.");
    const side = debit > zero ? "debit" : "credit",
      total = debit + credit,
      part = firstPart(total);
    a[side] = display(part);
    b[side] = display(total - part);
  } else if ("quantity" in row && "quantity" in a && "quantity" in b) {
    const quantity = units(row.quantity, 4),
      price = units(row.unitPrice);
    const gross = rounded(quantity * price, scale),
      part = firstPart(gross);
    const qty = rounded(quantity * part, gross);
    // Never change total quantity, price, discount or tax to force a percentage.
    if (
      qty <= zero ||
      qty >= quantity ||
      rounded(qty * price, scale) !== part ||
      rounded((quantity - qty) * price, scale) !== gross - part
    )
      throw Error(
        "This split cannot preserve quantity and unit price exactly. Choose another amount or enter separate lines.",
      );
    a.quantity = display(qty, 4);
    b.quantity = display(quantity - qty, 4);
    const discount = units(row.discount || "0"),
      tax = units(row.tax || "0");
    const d = rounded(discount * part, gross),
      t = rounded(tax * part, gross);
    if (d >= part || discount - d >= gross - part)
      throw Error("Both lines need a positive net amount.");
    a.discount = display(d);
    b.discount = display(discount - d);
    a.tax = display(t);
    b.tax = display(tax - t);
  } else throw Error("Unrecognized line.");
  return [a, b];
}
