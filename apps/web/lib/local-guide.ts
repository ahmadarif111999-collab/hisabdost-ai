const localModels = ["qwen3.5:4b", "qwen3:4b"] as const;
type Message = { role: string; content: string };

// The device, model names and endpoint are fixed. Never pass a browser token,
// accounting records, raw questions or chat history to the local server.
export async function localGuide(
  messages: Message[],
  signal: AbortSignal,
  send: typeof fetch = fetch,
) {
  for (const model of localModels) {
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
        messages,
        stream: false,
        think: false,
        options: { temperature: 0.2, num_ctx: 4096, num_predict: 240 },
      }),
    });
    // Older company devices may have only the original Qwen 3 model.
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
