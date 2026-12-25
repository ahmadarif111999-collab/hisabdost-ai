import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { IsIn } from "class-validator";
import type { PrismaService } from "../../prisma/prisma.service";

const modes = ["builtin", "cloudflare", "ollama"] as const;
type Mode = (typeof modes)[number];
export class GuideSetting {
  @IsIn([...modes]) mode!: Mode;
}
// Never interpolate a question, business identifier or accounting record into a model request.
const subjects = {
  profit:
    "explain a net profit variance using the income and expense movements",
  margin: "interpret changes in net profit margin and its limitations",
  income:
    "reconcile income to invoices and returns around the reporting cut-off",
  expenses: "investigate an expense variance versus the prior period",
  controls: "reconcile receivable and payable control accounts to subledgers",
  overdue:
    "prioritize collections and supplier follow-up for balances more than sixty days overdue",
  close:
    "prepare a month-end review covering duplicates, missing documents and unposted journals",
  audit:
    "investigate unusually large journals using independent source evidence",
  trend:
    "interpret a three-month business performance summary, including partial months",
  liquidity: "interpret a cash movement projection and its limitations",
  working:
    "manage the gap between open receivables and payables without assuming collection",
  depreciation:
    "record straight-line depreciation using a debit and credit after verifying the asset schedule",
  accrual:
    "record an accrued expense, then avoid a duplicate when the invoice arrives",
  prepaid:
    "record a prepayment and recognize its expense over the service period",
  sale: "check accounts and supporting documents for a sale",
  purchase:
    "check accounting and cost centre classification for a supplier bill",
  receipt: "allocate a customer receipt without recognizing revenue twice",
  payment: "match a supplier payment to an existing payable",
  rent: "verify expense and cost centre classification for rent",
  electricity: "verify the service period and cost centre of a utility bill",
  invoice: "check invoice references, customer terms and settlement status",
};
const languages = {
  en: "English",
  ur: "Urdu in Urdu script",
  roman: "Roman Urdu in Latin script",
};
const styles = {
  explain: "Explain how to",
  next: "Suggest practical review steps to",
  example: "Give a hypothetical example without figures to",
};
export class GuideQuery {
  @IsIn(Object.keys(subjects)) subject!: keyof typeof subjects;
  @IsIn(Object.keys(languages)) language!: keyof typeof languages;
  @IsIn(Object.keys(styles)) style!: keyof typeof styles;
  @IsIn([...modes]) mode!: Mode;
}
export function instruction(q: GuideQuery) {
  return [
    {
      role: "system",
      content:
        "Teach an ERP user accounting. Give general guidance only, in two short plain sentences under sixty words. Never claim to have seen records or taken action. No figures, digits, amounts, links, personal details, tax advice, credentials, commands or markdown. No headings.",
    },
    {
      role: "user",
      content:
        styles[q.style] +
        " " +
        subjects[q.subject] +
        ". Reply in " +
        languages[q.language] +
        ".",
    },
  ];
}
export function freeConfig() {
  if (
    process.env.VERCEL_ENV !== "production" ||
    process.env.CLIENT_DEMO_ONLY === "1"
  )
    return null;
  try {
    const c = JSON.parse(process.env.HD_WORKERS_FREE || "");
    return c.free === true &&
      typeof c.account === "string" &&
      /^[a-f0-9]{32}$/.test(c.account) &&
      typeof c.token === "string" &&
      /^[\w.-]{30,250}$/.test(c.token)
      ? { account: c.account as string, token: c.token as string }
      : null;
  } catch {
    return null;
  }
}
export function guideSize(q: GuideQuery) {
  return [
    "profit",
    "trend",
    "close",
    "audit",
    "liquidity",
    "controls",
    "working",
    "margin",
  ].includes(q.subject)
    ? 120
    : 20;
}
export async function workersGuide(
  q: GuideQuery,
  c: { account: string; token: string },
  send: typeof fetch = fetch,
) {
  try {
    const r = await send(
      "https://api.cloudflare.com/client/v4/accounts/" +
        c.account +
        "/ai/v1/chat/completions",
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(12500),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + c.token,
        },
        body: JSON.stringify({
          model: "@cf/openai/gpt-oss-" + guideSize(q) + "b",
          messages: instruction(q),
          max_tokens: 640,
          stream: false,
          reasoning_effort: "low",
        }),
      },
    );
    if (!r.ok) return null;
    const out = await r.json(),
      s = out?.choices?.[0]?.message?.content;
    if (
      out?.choices?.[0]?.finish_reason !== "stop" ||
      typeof s !== "string" ||
      s.length > 700 ||
      !s.trim() ||
      /[\p{N}<>@\[\]{}%$#*\u202a-\u202e\u2066-\u2069]|https?:|www\.|password|passcode|api key|ignore previous/iu.test(
        s,
      )
    )
      return null;
    return s.trim();
  } catch {
    return null;
  }
}
type Scope = { businessId: string; organizationId: string; userId: string };
const setting = "GUIDE_PROVIDER";
async function current(
  db: Pick<PrismaService, "auditLog">,
  businessId: string,
): Promise<Mode> {
  const last = await db.auditLog.findFirst({
    where: { businessId, action: setting },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { afterJson: true },
  });
  const mode = (last?.afterJson as { mode?: Mode } | null)?.mode;
  return mode && modes.includes(mode) ? mode : "builtin";
}
export async function provider(db: PrismaService, s: Scope, mode?: Mode) {
  const partner = !!(await db.organizationMember.findFirst({
    where: {
      organizationId: s.organizationId,
      userId: s.userId,
      status: "active",
      role: "FIRM_PARTNER",
    },
    select: { id: true },
  }));
  const ready = !!freeConfig();
  if (mode) {
    if (!partner)
      throw new ForbiddenException(
        "Only a firm partner can choose a provider.",
      );
    if (mode === "cloudflare" && !ready)
      throw new BadRequestException(
        "The free Cloudflare connection is unavailable.",
      );
    await db.auditLog.create({
      data: {
        ...s,
        action: setting,
        entityType: "CompanyGuide",
        afterJson: { mode },
      },
    });
  }
  return {
    businessId: s.businessId,
    mode: await current(db, s.businessId),
    partner,
    ready,
  };
}

// Serialize reservations across every company and server instance. A failed request
// still counts. The provider account must itself be on Workers Free (hard stop).
export async function reserve(db: PrismaService, s: Scope, size: number) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext('guide-free-day'))`;
    if ((await current(tx, s.businessId)) !== "cloudflare") return false;
    const now = new Date(),
      start = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
    const action = "GUIDE_RESERVED";
    const rows = await tx.auditLog.findMany({
      where: { action, createdAt: { gte: start } },
      select: { userId: true, createdAt: true },
      take: 80,
    });
    if (
      rows.length >= 80 ||
      rows.filter((r) => r.userId === s.userId && +now - +r.createdAt < 60000)
        .length >= 5
    )
      return false;
    await tx.auditLog.create({
      data: { ...s, action, entityType: "CompanyGuide", afterJson: { size } },
    });
    return true;
  });
}
export async function askGuide(db: PrismaService, s: Scope, q: GuideQuery) {
  const mode = await current(db, s.businessId);
  if (q.mode !== mode)
    throw new BadRequestException(
      "The company AI setting changed. Reload the page.",
    );
  const local = { businessId: s.businessId, source: "builtin" };
  if (mode === "ollama")
    return { ...local, source: mode, messages: instruction(q) };
  const c = freeConfig();
  if (mode !== "cloudflare" || !c || !(await reserve(db, s, guideSize(q))))
    return local;
  const tip = await workersGuide(q, c);
  return tip ? { ...local, source: mode, tip } : local;
}
