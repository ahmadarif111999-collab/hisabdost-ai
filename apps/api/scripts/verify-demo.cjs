// Execute only on the synthetic local fixture described in phase2-demo.md.
const { local, setup, profiles } = require("./phase2-demo.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const web = "http://127.0.0.1:3419",
  api = "http://127.0.0.1:4419";
async function main() {
  const db = local();
  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const login = async (role = "firm") => {
    const pass =
      role === "firm"
        ? process.env.HD_TEST_ACCOUNTANT
        : process.env.HD_TEST_OTHER;
    if (!pass) throw Error("Missing local test credentials.");
    const ctx = await browser.newContext({
      baseURL: web,
      serviceWorkers: "block",
    });
    await ctx.route("**/*", (r) =>
      [web, api].includes(new URL(r.request().url()).origin)
        ? r.continue()
        : r.abort(),
    );
    const page = await ctx.newPage();
    await page.goto("/login");
    await page.fill("input[type=email]", role + "@example.invalid");
    await page.fill("input[type=password]", pass);
    await page.click("[type=submit]");
    await page.waitForSelector("#hd-client");
    return page;
  };
  try {
    const secrets = JSON.parse(process.env.HD_DEMO_USERS);
    assert.equal(api, "http://127.0.0.1:4419");
    assert.equal(web, "http://127.0.0.1:3419");
    const p = await login(),
      other = await login("other");
    const call = async (page, route, body) =>
      page.evaluate(
        async ({ url, body }) => {
          const r = await fetch(url, {
            method: body ? "POST" : "GET",
            headers: {
              Authorization: "Bearer " + localStorage.getItem("pakbooks_token"),
              "Content-Type": "application/json",
            },
            body: body ? JSON.stringify(body) : undefined,
          });
          return { status: r.status, data: await r.json() };
        },
        { url: api + route, body },
      );
    const ok = (resp) => {
      if (resp.status >= 300)
        throw Error(
          String(resp.status) +
            " " +
            JSON.stringify(resp.data?.message).slice(0, 230),
        );
      return resp.data;
    };
    const today = new Date(Date.now() + 18000000).toISOString().slice(0, 10);
    const counts = () =>
      db.journalEntry.count({
        where: { business: { name: { startsWith: "Isolated " } } },
      });
    const start = await counts();
    p.setDefaultTimeout(12000);
    for (let i = 0; i < 5; i++) {
      const businessId = await setup(i, secrets[i]);
      const a = "/accounting/businesses/" + businessId;
      const op = (path, body) => call(p, path, body).then(ok);
      const analysis = "/analysis/businesses/" + businessId;
      await p.selectOption("#hd-client", businessId);
      await p.goto("/dashboard");
      await p.waitForSelector("#hd-client");
      const heads = await db.account.findMany({ where: { businessId } });
      const id = (c) => heads.find((h) => h.code === String(c)).id;
      const centre = (
        await db.costCentre.findFirstOrThrow({
          where: { businessId, code: "OPS" },
        })
      ).id;
      const customers = await db.customer.findMany({
          where: { businessId },
          orderBy: { code: "asc" },
        }),
        vendors = await db.vendor.findMany({
          where: { businessId },
          orderBy: { code: "asc" },
        });
      const customerId = customers[0].id,
        vendorId = vendors[0].id;
      const ledger = (type, partyId) =>
        a + "/party-subledgers/" + type + "/" + partyId;
      const count = () => db.journalEntry.count({ where: { businessId } });
      const find = (narration) =>
        db.journalEntry.findFirst({
          where: { businessId, narration },
          include: { lines: true },
        });
      const opening = await find("Synthetic opening balances");
      const debitLine = opening.lines.find((l) => l.accountId === id(1100)),
        creditLine = opening.lines.find((l) => l.accountId === id(2000));
      for (const [kind, list, line, amounts] of [
        ["customer", customers, debitLine, ["1000", "500"]],
        ["vendor", vendors, creditLine, ["400", "100"]],
      ]) {
        for (let j = 0; j < 2; j++) {
          if (
            !(await db.partyOpeningSplit.findFirst({
              where: { businessId, lineId: line.id, partyId: list[j].id },
            }))
          )
            await op(ledger(kind, list[j].id), {
              operationId: randomUUID(),
              action: "assignOpening",
              lineId: line.id,
              amount: amounts[j],
            });
        }
      }
      const voucher = async (
        label,
        voucherType,
        head,
        counter,
        amount,
        partyId,
        date = "2026-11-20",
      ) => {
        const prior = await find(label);
        if (prior) return prior;
        const result = await op(a + "/treasury-vouchers", {
          operationId: randomUUID(),
          date,
          voucherType,
          treasuryAccountId: id(head),
          counterAccountId: id(counter),
          amount,
          partyId,
          narration: label,
          counterCostCentreId: centre,
        });
        return result.entry;
      };
      const priorCount = await db.journalEntry.count({
        where: { businessId, isSystemGenerated: false },
      });
      const closed = await call(p, a + "/treasury-vouchers", {
        operationId: randomUUID(),
        date: "2025-12-10",
        voucherType: "CPV",
        treasuryAccountId: id(1000),
        counterAccountId: id(5100),
        amount: 1800,
        narration: "Closed period test",
      });
      assert.equal(closed.status, 400);
      assert.match(closed.data.message, /closed/i);
      assert.equal(
        await db.journalEntry.count({
          where: { businessId, isSystemGenerated: false },
        }),
        priorCount,
      );
      assert.equal(
        await db.journalEntry.count({
          where: {
            businessId,
            isSystemGenerated: true,
            sourceType: "opening_balance",
          },
        }),
        1,
      );
      assert.equal(await find("Closed period test"), null);
      await voucher(
        "Current year operating cost",
        "CPV",
        1000,
        5100,
        1800 + i * 10,
      );
      const item = (name, code, unitPrice, taxAmount = 0) => ({
        description: name,
        quantity: 1,
        unitPrice,
        taxAmount,
        accountId: id(code),
        costCentreId: centre,
      });
      let sale = await db.invoice.findFirst({ where: { businessId } });
      if (!sale) {
        const body = {
          operationId: randomUUID(),
          customerId,
          invoiceDate: "2026-11-01",
          dueDate: "2026-11-15",
          receivableAccountId: id(1100),
          items: [item(profiles[i][3], 4000, 5000 + i * 500, 250)],
        };
        const results = await Promise.all([
          call(p, "/invoices/businesses/" + businessId, body),
          call(p, "/invoices/businesses/" + businessId, body),
        ]);
        sale = ok(results[0].status < 300 ? results[0] : results[1]);
        const replay = await op("/invoices/businesses/" + businessId, body);
        assert.equal(sale.id, replay.id);
        assert.equal(await db.invoice.count({ where: { businessId } }), 1);
      }
      const saleRef = (
        await db.businessReference.findFirstOrThrow({
          where: { businessId, entityType: "invoice", entityId: sale.id },
        })
      ).referenceNo;
      const bill = {
        kind: "purchase",
        operationId: randomUUID(),
        vendorId,
        date: "2026-11-02",
        dueDate: "2026-11-16",
        paymentMode: "payable",
        paymentAccountId: id(2000),
        supplierReference: "S-226",
        taxTreatment: "recoverable",
        items: [item(profiles[i][2], 1200, 180, 18), item("Freight", 5040, 50)],
      };
      let expense = await db.expense.findFirst({
        where: { businessId, kind: "purchase" },
      });
      if (!expense) expense = await op(a + "/commercial-purchases", bill);
      const billEntry = await db.journalEntry.findFirstOrThrow({
        where: { businessId, sourceType: "purchase", sourceId: expense.id },
        include: { lines: true },
      });
      for (const [acct, dr, cr] of [
        [1200, 180, 0],
        [5040, 50, 0],
        [1700, 18, 0],
        [2000, 0, 248],
      ]) {
        const lines = billEntry.lines.filter((l) => l.accountId === id(acct));
        assert.equal(
          lines.reduce((s, l) => s + Number(l.debit), 0),
          dr,
        );
        assert.equal(
          lines.reduce((s, l) => s + Number(l.credit), 0),
          cr,
        );
      }
      assert(
        [400, 409].includes(
          (
            await call(p, a + "/commercial-purchases", {
              ...bill,
              operationId: randomUUID(),
              supplierReference: " s-226 ",
            })
          ).status,
        ),
      );
      if (
        !(await db.expense.findFirst({
          where: { businessId, kind: "expense" },
        }))
      )
        await op(a + "/commercial-purchases", {
          kind: "expense",
          date: "2026-11-04",
          operationId: randomUUID(),
          paymentMode: "paid",
          paymentAccountId: id(1000),
          taxTreatment: "nonrecoverable",
          items: [item(profiles[i][4], 5000, 100, 5)],
        });
      const paid = await voucher(
        "Supplier payment",
        "BPV",
        1010,
        2000,
        100,
        vendorId,
      );
      const received = await voucher(
        "Trade receipt",
        "BRV",
        1010,
        1100,
        1000,
        customerId,
      );
      await voucher("Cash advance", "CRV", 1000, 1100, 450, customers[1].id);
      await voucher("Cash office payment", "CPV", 1000, 5200, 550);
      await voucher("Cash deposit", "CV", 1000, 1010, 3100);
      const saleEntry = await db.journalEntry.findFirstOrThrow({
        where: { businessId, sourceType: "invoice", sourceId: sale.id },
        include: { lines: true },
      });
      for (const [kind, party, doc, settle, amount, net] of [
        ["customer", customerId, saleEntry, received, "1000", 4250 + i * 500],
        ["vendor", vendorId, billEntry, paid, "100", 148],
      ]) {
        const openLineId = doc.lines.find((l) => l.partyId === party).id,
          creditLineId = settle.lines.find((l) => l.partyId === party).id;
        const before = await count();
        if (
          !(await db.partySettlement.findFirst({
            where: { businessId, openLineId, creditLineId },
          }))
        )
          await op(ledger(kind, party), {
            action: "allocate",
            operationId: randomUUID(),
            openLineId,
            creditLineId,
            amount,
          });
        assert.equal(await count(), before);
        const detail = await op(ledger(kind, party) + "?asOf=" + today);
        assert.equal(
          Number(detail.items.find((l) => l.lineId === openLineId).remaining),
          net,
        );
        assert.equal(Number(detail.reconciliation.difference), 0);
      }
      const jv = {
        operationId: randomUUID(),
        date: "2026-11-21",
        narration: "Utilities accrual",
        lines: [
          {
            accountId: id(5200),
            debit: 923.75,
            credit: 0,
            costCentreId: centre,
          },
          {
            accountId: id(2000),
            partyType: "vendor",
            partyId: vendors[1].id,
            credit: 923.75,
            debit: 0,
          },
        ],
      };
      if (!(await find(jv.narration))) await op(a + "/journals", jv);
      const filename = "Supporting evidence " + i + ".txt";
      await p.goto("/invoices/reference/" + saleRef + "?company=" + businessId);
      if (
        !(await db.document.findFirst({
          where: { businessId, linkedEntityId: sale.id },
        }))
      ) {
        await p.getByRole("button", { name: "Open supporting files" }).click();
        await p
          .getByLabel("New supporting file")
          .setInputFiles({
            name: filename,
            mimeType: "text/plain",
            buffer: Buffer.from(
              "Sample delivery receipt for " + profiles[i][0],
            ),
          });
        await p.getByRole("button", { name: "Upload and link" }).click();
        await p.getByRole("link").filter({ hasText: filename }).waitFor();
      }
      await p.goto("/reports/statements");
      await p.getByRole("button", { name: "Download report" }).waitFor();
      const download = p.waitForEvent("download");
      await p.getByRole("button", { name: "Download report" }).click();
      const data = require("fs").readFileSync(await (await download).path());
      assert.equal(data.slice(0, 2).toString(), "PK");

      for (const kind of [
        "receivables",
        "payables",
        "centres",
        "ledger",
        "statements",
      ]) {
        const r = await op(analysis + "/view", {
          kind,
          from: "2026-11-01",
          to: today,
          basis: "ifrs",
        });
        assert.equal(r.businessId, businessId);
        assert(r.report.tables.length >= 2);
        if (kind === "statements")
          assert.equal(r.report.tables[0].rows[3][1], 0);
      }
      const entries = await db.journalEntry.findMany({
        where: { businessId },
        include: { lines: true },
      });
      for (const row of entries) {
        assert.equal(
          row.lines.reduce((v, l) => v + Number(l.debit) - Number(l.credit), 0),
          0,
        );
        assert(row.lines.every((l) => heads.some((h) => h.id === l.accountId)));
      }
      const oldRefs = await db.businessReference.findMany({
        where: { businessId, entityType: "journal" },
      });
      await p.goto("/journals");
      await p.getByRole("button", { name: "Apply" }).waitFor();
      await p.locator("input[type=date]").first().fill("2025-01-01");
      const loaded = p.waitForResponse(
        (r) =>
          r.url().includes("/views/journal-entries?from=2025-01-01") &&
          r.request().method() === "GET",
      );
      await p.getByRole("button", { name: "Apply" }).click();
      const reply = await (await loaded).json();
      assert.equal(reply.rows.length, entries.length);
      assert(!reply.rows.some((r) => r.entryNo === "JE-PENDING"));
      const reloaded = await op(
        a + "/views/journal-entries?from=2025-01-01&to=" + today,
      );
      assert.deepEqual(
        reloaded.rows.map((r) => r.entryNo).sort(),
        reply.rows.map((r) => r.entryNo).sort(),
      );
      assert(
        oldRefs.every((r) =>
          reply.rows.some((e) => e.entryNo === r.referenceNo),
        ),
      );
      assert.equal(
        await db.businessReference.count({
          where: { businessId, entityType: "journal" },
        }),
        entries.length,
      );
      const ctx = await browser.newContext({
        baseURL: web,
        serviceWorkers: "block",
      });
      await ctx.route("**/*", (r) =>
        [api, web].includes(new URL(r.request().url()).origin)
          ? r.continue()
          : r.abort(),
      );
      const q = await ctx.newPage();
      q.setDefaultTimeout(8000);
      await q.goto("/login");
      await q.fill("input[type=email]", "demo" + (i + 1) + "@example.invalid");
      await q.fill("input[type=password]", secrets[i]);
      await q.click("[type=submit]");
      await q.waitForSelector("#hd-client");
      await q.waitForURL("**/dashboard");
      assert.equal(await q.locator("#hd-client option").count(), 2);
      assert.equal(await q.locator("#hd-client").inputValue(), businessId);
      const restricted = [1, 3].includes(i);
      assert.equal(
        ok(await call(q, a + "/journal-options?scope=permission")).canPost,
        !restricted,
      );
      if (restricted)
        assert.equal(
          (await call(q, a + "/journals", { ...jv, operationId: randomUUID() }))
            .status,
          403,
        );
      assert.equal((await call(other, a + "/journal-options")).status, 403);
      await ctx.close();
      console.log(
        "PASS demo",
        i + 1,
        profiles[i][1],
        entries.length,
        "balanced journals, allocated 100 leaves 148, tax, period isolation, roles, supporting evidence, reports, XLSX",
      );
    }
    assert.equal(await counts(), start);
    console.log(
      "PASS five companies, two fiscal calendars, prior periods, existing test books unchanged",
    );
  } finally {
    await browser.close();
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error(
    "Isolated demo verification failed. Check fixture prerequisites and local service health.",
  );
  process.exitCode = 1;
});
