import assert from "node:assert/strict";
import { propose } from "../../web/lib/proposal";
import { centreSplit } from "../../web/lib/centre-split";
export function verifyAssistant() {
  const accounts = ["1000", "1010", "1100", "2000", "4000", "5100"].map(
    (code) => ({
      id: code,
      name: code,
      code,
      type:
        code === "5100"
          ? "EXPENSE"
          : code === "4000"
            ? "INCOME"
            : code === "2000"
              ? "LIABILITY"
              : "ASSET",
      requiresReview: false,
      partyKind:
        code === "1100"
          ? ("customer" as const)
          : code === "2000"
            ? ("vendor" as const)
            : null,
    }),
  );
  const choices = {
    accounts,
    customers: [
      { name: "Sam", id: "one", code: null },
      { name: "Sam Store", id: "two", code: null },
    ],
    vendors: [{ id: "vendor", name: "Orchard", code: null }],
    costCentres: [{ id: "west", name: "West Branch", code: "W1" }],
    canPostReviewAccounts: false,
  };
  const parse = (s: string) => propose(s, choices, "2026-12-01");
  const urdu = parse("آج بینک سے کرایہ ۲۵۰۰ ادا کیا");
  assert.deepEqual(
    urdu.lines.map((l) => l.accountId),
    ["5100", "1010"],
  );
  assert.equal(urdu.lines[1].credit, "2500");
  const roman = parse("Kal Orchard ko bank se 850 pay kia W1");
  assert.equal(roman.date, "2026-11-30");
  assert.equal(roman.lines[0].partyId, "vendor");
  assert.equal(roman.lines[0].costCentreId, "west");
  assert.equal(parse("Cash received 100 from Sam Store").lines[1].partyId, "");
  assert.equal(parse("Cash received 100 from Sam").lines[1].partyId, "one");
  for (const s of [
    "Paid 0 cash rent",
    "Cash sale 2 and 3",
    "Cash sale 150 tax",
    "Do not post cash sale 10",
    "Rent 2026-02-29 cash 15",
    "Sale 20",
    "Rent 30 cash bank",
    "Cash rent -50",
  ])
    assert.throws(() => parse(s));
  accounts[5].requiresReview = true;
  assert.equal(parse("Paid cash rent 100").lines[0].accountId, "");
  const j = {
    debit: "100.01",
    credit: "",
    key: 1,
    costCentreId: "",
    description: "",
  };
  const slices = centreSplit(j, "A", "B", "50", true, 2);
  assert.deepEqual(
    slices.map((r) => r.debit),
    ["50.01", "50.00"],
  );
  assert.equal(j.debit, "100.01");
  assert.throws(() => centreSplit(j, "A", "A", "20", true, 3));
  const bill = {
    key: 1,
    costCentreId: "",
    description: "units",
    quantity: "10",
    unitPrice: "12.00",
    discount: "1.50",
    tax: "12.25",
  };
  const parts = centreSplit(bill, "A", "B", "36", false, 2);
  assert.deepEqual(
    parts.map((r) => r.quantity),
    ["3.0000", "7.0000"],
  );
  assert.deepEqual(
    parts.map((r) => r.tax),
    ["3.68", "8.57"],
  );
  assert.throws(() =>
    centreSplit({ ...bill, unitPrice: "9999" }, "A", "B", "0.01", false, 2),
  );
  console.log(
    "17 and 18 multilingual context, ambiguous parties, review accounts, cost split precision and preserved totals passed.",
  );
}
