import { Prisma } from "@prisma/client";
import type { movements } from "./intelligence-metrics";

type Performance = Awaited<ReturnType<typeof movements>>;
const D = Prisma.Decimal.clone({ precision: 60 });
type Focus = "income" | "costs" | "margin" | "activity";
export function insights(p: Performance) {
  const margin = (period: "current" | "previous") =>
    new D(p.income[period]).gt(0)
      ? new D(p.profit[period]).times(100).div(p.income[period])
      : null;
  const current = margin("current"),
    previous = margin("previous");
  const direction = (n: string) =>
    new D(n).cmp(0) === 0 ? "flat" : new D(n).lt(0) ? "down" : "up";
  const cost = new D(p.expenses.change),
    sales = new D(p.income.change);
  const risks: Focus[] = [];
  if (!p.drivers.length) risks.push("activity");
  if (current && previous && current.lt(previous)) risks.push("margin");
  if (cost.gt(0) && cost.abs().gte(sales.abs())) risks.push("costs");
  if (sales.lt(0)) risks.push("income");
  if (cost.gt(0) && !risks.includes("costs")) risks.push("costs");
  if (!risks.length)
    risks.push(p.drivers[0]?.kind === "expenses" ? "costs" : "income");
  const capture = (type: "expenses" | "income") =>
    p.drivers.find((x) => x.kind === type && !new D(x.impact).isZero())?.code ??
    null;
  return {
    current: current?.toFixed(2) ?? null,
    previous: previous?.toFixed(2) ?? null,
    points: current && previous ? current.minus(previous).toFixed(2) : null,
    focus: risks[0],
    incomeCode: capture("income"),
    costCode: capture("expenses"),
    risks,
    signals: {
      income: direction(p.income.change),
      expenses: direction(p.expenses.change),
      profit: direction(p.profit.change),
    },
  };
}
