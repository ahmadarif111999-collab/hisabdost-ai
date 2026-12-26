import assert from "node:assert/strict";
import { localGuide } from "../lib/local-guide";

async function main() {
  const signal = new AbortController().signal;
  const messages = [{ role: "user", content: "Explain a profit variance." }];
  const seen: string[] = [];
  function simulate(
    first: number,
    override: Record<string, unknown> = {},
  ): typeof fetch {
    seen.length = 0;
    return async (url, init) => {
      assert.equal(url, "http://127.0.0.1:11434/api/chat");
      assert.equal(init?.redirect, "error");
      assert.equal(init?.credentials, "omit");
      assert.equal(init?.referrerPolicy, "no-referrer");
      assert.equal(init?.signal, signal);
      assert.deepEqual(init?.headers, { "Content-Type": "application/json" });
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.messages, messages);
      assert.equal(body.options.num_ctx, 4096);
      assert.equal(body.think, false);
      assert.equal(body.tools, undefined);
      seen.push(body.model);
      return Response.json(
        {
          model: body.model,
          done: true,
          done_reason: "stop",
          message: { content: "Compare income and costs." },
          ...override,
        },
        { status: seen.length === 1 ? first : 200 },
      );
    };
  }
  assert.equal(
    (await localGuide(messages, signal, simulate(200))).model,
    "qwen3.5:4b",
  );
  assert.deepEqual(seen, ["qwen3.5:4b"]);
  assert.equal(
    (await localGuide(messages, signal, simulate(404))).model,
    "qwen3:4b",
  );
  assert.deepEqual(seen, ["qwen3.5:4b", "qwen3:4b"]);
  for (const options of [
    simulate(503),
    simulate(200, { done_reason: "length" }),
    simulate(200, { model: "other" }),
    simulate(200, { done: false }),
  ]) {
    seen.length = 0;
    await assert.rejects(localGuide(messages, signal, options), /unavailable/);
    assert.deepEqual(seen, ["qwen3.5:4b"]);
  }
  await assert.rejects(
    localGuide(messages, signal, async () => {
      throw new Error("offline");
    }),
    /offline/,
  );
  console.log(
    "Local-only guide endpoint, model choice, legacy compatibility and offline handling passed.",
  );
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
