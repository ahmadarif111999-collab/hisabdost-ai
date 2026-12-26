import { library, type Language } from "./local-accounting";
export type PreferenceMode = "auto" | "fast" | "deep";
const fast = "qwen3.5:4b",
  deep = "qwen3.5:9b-q4_K_M",
  legacy = "qwen3:4b";
export type Route = {
  mode: PreferenceMode;
  subject: string;
  language: Language;
  style: string;
};
export function routeModels(route?: Route) {
  const complex =
    !!route &&
    ([
      "profit",
      "margin",
      "controls",
      "audit",
      "trend",
      "liquidity",
      "working",
      "close",
      "accrual",
      "depreciation",
    ].includes(route.subject) ||
      route.style === "example");
  if (route?.mode === "deep" || (route?.mode === "auto" && complex))
    return [deep, fast, legacy];
  return route?.mode === "auto" ? [fast, deep, legacy] : [fast, legacy];
}

type Message = { role: string; content: string };

// The device, model names and endpoint are fixed. Never pass a browser token,
// accounting records, raw questions or chat history to the local server.
export async function localGuide(
  messages: Message[],
  signal: AbortSignal,
  send: typeof fetch = fetch,
  route?: Route,
) {
  const card = library.find((c) => c.id === route?.subject);
  const context =
    card && route && !card.id.toLowerCase().includes("tax")
      ? card[route.language]
      : undefined;
  const requestMessages = context
    ? messages.map((m) =>
        m.role === "system"
          ? {
              ...m,
              content:
                m.content +
                " Use only this general reference for the accounting treatment. " +
                context,
            }
          : m,
      )
    : messages;
  for (const model of routeModels(route)) {
    const result = await send("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      credentials: "omit",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: requestMessages,
        keep_alive: "3m",
        stream: false,
        think: false,
        options: {
          temperature: 0,
          num_ctx: route ? 2048 : 4096,
          num_predict: 240,
        },
      }),
    });
    // Missing local models are the only reason to try another fixed model.
    if (result.status === 404) continue;
    if (!result.ok) break;
    const body = await result.json();
    if (
      body.model === model &&
      body.done === true &&
      body.done_reason === "stop" &&
      typeof body.message?.content === "string"
    ) {
      return { model, tip: body.message.content as string };
    }
    break;
  }
  throw new Error("Local guidance unavailable");
}
