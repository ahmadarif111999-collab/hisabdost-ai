const assert = require("node:assert/strict");
const {
  freeConfig,
  guideSize,
  instruction,
  workersGuide,
  reserve,
  askGuide,
  provider,
} = require("../dist/modules/accounting/free-guide");
const { enforceAction } = require("../dist/common/auth/action-access");
const c = { account: "a".repeat(32), token: "x".repeat(40), free: true };
const q = {
  subject: "profit",
  mode: "cloudflare",
  style: "explain",
  language: "en",
};
const s = { businessId: "sample", organizationId: "org", userId: "u" };
async function main() {
  process.env.HD_WORKERS_FREE = JSON.stringify(c);
  process.env.VERCEL_ENV = "preview";
  assert.equal(freeConfig(), null);
  process.env.VERCEL_ENV = "production";
  process.env.CLIENT_DEMO_ONLY = "1";
  assert.equal(freeConfig(), null);
  delete process.env.CLIENT_DEMO_ONLY;
  assert.equal(freeConfig().account, c.account);
  process.env.HD_WORKERS_FREE = JSON.stringify({ ...c, free: false });
  assert.equal(freeConfig(), null);
  for (const handler of [
    "Intelligence.guide",
    "Intelligence.provider",
    "Intelligence.configure",
  ]) {
    for (const right of ["ANALYSIS", "INTELLIGENCE"])
      assert.throws(() =>
        enforceAction(handler, { body: {} }, ["LIMIT_" + right]),
      );
  }
  assert.throws(() =>
    enforceAction("Intelligence.review", { body: { topic: "liquidity" } }, [
      "LIMIT_cash-bank",
    ]),
  );
  const raw = "never include personal data";
  assert.deepEqual(instruction({ ...q, raw }), instruction(q));
  let calls = 0;
  const mock =
    (content, finish_reason = "stop") =>
    async (url, opt) => {
      calls++;
      assert.equal(
        url,
        "https://api.cloudflare.com/client/v4/accounts/" +
          c.account +
          "/ai/v1/chat/completions",
      );
      assert.equal(opt.redirect, "error");
      assert.equal(opt.headers.Authorization, "Bearer " + c.token);
      const json = JSON.parse(opt.body);
      assert(!opt.body.includes(raw));
      assert.equal(json.max_tokens, 640);
      assert.equal(json.model, "@cf/openai/gpt-oss-120b");
      assert(!json.tools);
      return {
        ok: true,
        json: async () => ({
          choices: [{ finish_reason, message: { content } }],
        }),
      };
    };
  assert.equal(guideSize({ ...q, subject: "electricity" }), 20);
  const good = "Review sales and costs.";
  assert.equal(await workersGuide({ ...q, raw }, c, mock(good)), good);
  for (const bad of [
    null,
    {},
    42,
    "",
    "PKR 100",
    "منافع ۲۵",
    "https://example.com",
    "<strong>",
    "password please",
    "x".repeat(701),
  ])
    assert.equal(await workersGuide(q, c, mock(bad)), null);
  assert.equal(await workersGuide(q, c, mock(good, "length")), null);
  assert.equal(
    await workersGuide(q, c, async () => ({ ok: false, status: 429 })),
    null,
  );
  assert.equal(
    await workersGuide(q, c, async () => {
      throw Error();
    }),
    null,
  );
  const rows = [];
  const db = {
    organizationMember: { findFirst: async () => null },
    auditLog: {
      findFirst: async () => ({ afterJson: { mode: "cloudflare" } }),
      findMany: async () => rows,
      create: async ({ data }) => {
        rows.push({ ...data, createdAt: new Date() });
      },
    },
    $transaction: (cb) => cb(db),
    $queryRaw: async () => {},
  };
  await assert.rejects(() => provider(db, s, "ollama"));
  await assert.rejects(() => askGuide(db, s, { ...q, mode: "ollama" }));
  for (let i = 0; i < 5; i++) assert(await reserve(db, s, 20));
  assert.equal(await reserve(db, s, 20), false);
  for (let i = 5; i < 80; i++)
    assert(await reserve(db, { ...s, userId: "u" + i }, 120));
  assert.equal(
    await reserve(db, { ...s, businessId: "second", userId: "v" }, 20),
    false,
  );
  assert.equal(rows.length, 80);
  assert(!JSON.stringify(rows).includes("profit"));
  console.log(
    "PASS guide privacy, company policy, model routing, response safety, outage, user and shared daily limits.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
