import { Prisma } from "@prisma/client";
import type { PrismaService } from "../../prisma/prisma.service";
import type { movements } from "./intelligence-metrics";

type Performance = Awaited<ReturnType<typeof movements>>;
const D = Prisma.Decimal.clone({ precision: 60 });
const model = "claude-haiku-4-5-20251001";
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

// Production opt-in requires a separate sender key, an approved scope and a
// finite monthly request budget. No default provider or fallback key is used.
export function advisoryConfig(
  businessId: string,
  userId: string,
  partner: boolean,
) {
  const env = process.env,
    limit = Number(env.FI_MONTHLY_REQUESTS);
  if (
    !partner ||
    env.VERCEL_ENV !== "production" ||
    env.CLIENT_DEMO_ONLY === "1" ||
    env.FI_PROCESSING !== "directions-v1" ||
    env.FI_APPROVED_BUSINESS !== businessId ||
    env.FI_APPROVED_PARTNER !== userId ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !env.FI_ANTHROPIC_KEY
  )
    return null;
  return { limit, key: env.FI_ANTHROPIC_KEY };
}

// The model can rank supported checks. All numbers, evidence links and text
// remain first-party. Unknown output, provider errors and timeouts fail closed.
export async function rankFocus(
  a: ReturnType<typeof insights>,
  key: string,
  send: typeof fetch = fetch,
): Promise<Focus | null> {
  if (a.risks.length < 2) return null;
  try {
    const r = await send("https://api.anthropic.com/v1/messages", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(4500),
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 16,
        system:
          "Choose one of the supplied checks for a monthly financial review. Return only its exact code.",
        messages: [
          {
            role: "user",
            content: JSON.stringify({ directions: a.signals, checks: a.risks }),
          },
        ],
      }),
    });
    if (!r.ok) return null;
    const payload = await r.json();
    const code =
      payload.content?.length === 1 && payload.content[0].type === "text"
        ? payload.content[0].text?.trim()
        : null;
    return typeof code === "string"
      ? (a.risks.find((x) => x === code) ?? null)
      : null;
  } catch {
    return null;
  }
}
export async function reserveAdvisory(
  db: PrismaService,
  businessId: string,
  userId: string,
  organizationId: string,
  limit: number,
) {
  const now = new Date(),
    since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext('fi-advisory'),hashtext(${businessId}))`;
    const action = "FI_ADVISORY_RESERVED";
    const count = await tx.auditLog.count({
      where: { businessId, action, createdAt: { gte: since } },
    });
    if (count >= limit) return false;
    await tx.auditLog.create({
      data: {
        businessId,
        organizationId,
        userId,
        action,
        entityType: "MonthlyReview",
        afterJson: { model, version: 1 },
      },
    });
    return true;
  });
}
