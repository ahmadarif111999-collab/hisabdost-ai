// Test harness only. This module has no startup hook or network configuration.
// All writes require the disposable local test database and synthetic firm.
const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
const assert = require("node:assert/strict");
const profiles = [
  [
    "Orchard Market",
    "Retail",
    "Fresh produce",
    "Produce sales",
    "Store supplies",
    "Islamabad",
    7,
  ],
  [
    "Cedar Advisory",
    "Services",
    "Project material",
    "Consultancy fees",
    "Research",
    "Lahore",
    1,
  ],
  [
    "Indigo Loom",
    "Textile",
    "Cotton yarn",
    "Fabric sales",
    "Dyeing",
    "Faisalabad",
    7,
  ],
  [
    "Harbour Freight",
    "Logistics",
    "Spare parts",
    "Delivery income",
    "Diesel",
    "Karachi",
    1,
  ],
  [
    "Valley Clinic",
    "Healthcare",
    "Medical supplies",
    "Consultation fees",
    "Lab services",
    "Peshawar",
    7,
  ],
];
function local() {
  const url = new URL(process.env.DATABASE_URL || "file:///invalid");
  if (
    url.protocol !== "postgresql:" ||
    url.host !== "localhost:5432" ||
    url.pathname !== "/hd_browser" ||
    url.search !== "?schema=public" ||
    process.env.VERCEL ||
    process.env.NODE_ENV === "production"
  )
    throw Error("Use the isolated hd_browser database.");
  return new PrismaClient({ datasources: { db: { url: url.toString() } } });
}
async function setup(i, pass) {
  const [name, industry, inventory, sales, cost, city, month] = profiles[i];
  const email = "demo" + (i + 1) + "@example.invalid";
  const role = [
    "CLIENT_MANAGER",
    "CLIENT_VIEWER",
    "CLIENT_OWNER",
    "CLIENT_STAFF",
    "CLIENT_MANAGER",
  ][i];
  const label = "Demo · " + name;
  const db = local();
  try {
    const synthetic = await db.user.findMany({ select: { email: true } });
    assert(
      synthetic.every((u) =>
        u.email.trim().toLowerCase().endsWith("@example.invalid"),
      ),
    );
    const firm = await db.organizationMember.findFirstOrThrow({
      where: {
        user: { email: "firm@example.invalid" },
        role: "FIRM_ACCOUNTANT",
        status: "active",
        organization: { name: "ProBiz Consultants" },
      },
    });
    const organizationId = firm.organizationId;
    assert.equal(
      await db.business.count({
        where: {
          organizationId,
          NOT: {
            OR: [
              { name: { startsWith: "Demo · " } },
              { name: { startsWith: "Isolated " } },
            ],
          },
        },
      }),
      0,
    );
    const existing = await db.business.findFirst({
      where: { name: label, organizationId },
    });
    if (existing) {
      const user = await db.user.findUniqueOrThrow({
        where: { email },
        include: { businessMemberships: true },
      });
      assert(await bcrypt.compare(pass, user.passwordHash));
      assert.equal(user.businessMemberships.length, 1);
      assert.equal(user.businessMemberships[0].businessId, existing.id);
      return existing.id;
    }
    if (typeof pass !== "string" || pass.length < 24)
      throw Error("Supply a private test credential.");
    const passwordHash = await bcrypt.hash(pass, 10);
    return await db.$transaction(
      async (tx) => {
        const user = await tx.user.create({
          data: { name: industry + " desk", email, passwordHash },
        });
        const b = await tx.business.create({
          data: {
            organizationId,
            name: label,
            businessType: industry,
            city,
            fiscalYearStartMonth: month,
            isSalesTaxRegistered: true,
            members: { create: { userId: user.id, role } },
          },
        });
        const businessId = b.id;
        const prior = await tx.accountingPeriod.create({
          data: {
            businessId,
            label: "Prior year",
            startDate: new Date(Date.UTC(2025, month - 1, 1)),
            endDate: new Date(Date.UTC(2026, month - 1, 1) - 1),
          },
        });
        await tx.accountingPeriod.create({
          data: {
            businessId,
            label: "Current year",
            startDate: new Date(Date.UTC(2026, month - 1, 1)),
            endDate: new Date(Date.UTC(2027, month - 1, 1) - 1),
          },
        });
        const centre = await tx.costCentre.create({
          data: { businessId, code: "HQ", name: city },
        });
        await tx.costCentre.create({
          data: {
            businessId,
            code: "OPS",
            parentId: centre.id,
            name: industry + " operations",
          },
        });
        const chart = {
          1000: "Cash",
          1010: "Bank",
          1020: "Wallet",
          1100: "Accounts receivable",
          1200: inventory,
          1700: "Input sales tax",
          2000: "Accounts payable",
          2200: "Sales tax payable",
          3000: "Capital",
          3200: "Retained earnings",
          4000: sales,
          5000: cost,
          5040: "Freight",
          5100: "Rent",
          5200: "Utilities",
        };
        const ids = {};
        for (const [code, title] of Object.entries(chart)) {
          const type = [
            "",
            "ASSET",
            "LIABILITY",
            "EQUITY",
            "INCOME",
            "EXPENSE",
          ][Number(code[0])];
          ids[code] = (
            await tx.account.create({
              data: {
                businessId,
                code,
                name: title,
                type,
                requiresReview: ["1700", "2200"].includes(code),
              },
            })
          ).id;
        }
        for (const [kind, acct] of [
          ["customer", 1100],
          ["vendor", 2000],
        ]) {
          for (const [number, party] of ["Lake", "Summit"].entries())
            await tx[kind].create({
              data: {
                businessId,
                code: kind[0].toUpperCase() + (number + 1),
                name: party + " " + industry + " " + kind,
                defaultAccountId: ids[acct],
                paymentTermsDays: 14,
                email: kind + number + "@example.invalid",
              },
            });
        }
        const opening = await tx.journalEntry.create({
          data: {
            businessId,
            accountingPeriodId: prior.id,
            sourceType: "opening_balance",
            entryDate: prior.startDate,
            createdById: firm.userId,
            narration: "Synthetic opening balances",
            lines: {
              create: [
                [1000, 10000, 0],
                [1010, 60000, 0],
                [1100, 1500, 0],
                [2000, 0, 500],
                [3000, 0, 71000],
              ].map(([key, debit, credit]) => ({
                accountId: ids[key],
                debit,
                credit,
              })),
            },
          },
        });
        await tx.businessReference.create({
          data: {
            businessId,
            entityType: "journal",
            entityId: opening.id,
            referenceDate: prior.startDate,
            referenceNo: "JE-2025-000001",
          },
        });
        await tx.businessReferenceSequence.create({
          data: {
            businessId,
            entityType: "journal",
            year: 2025,
            lastNumber: 1,
          },
        });
        return businessId;
      },
      { timeout: 20000 },
    );
  } finally {
    await db.$disconnect();
  }
}
module.exports = { profiles, setup, local };
