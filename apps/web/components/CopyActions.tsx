"use client";
import { useRef, useState } from "react";
import { useWorkspace } from "./AppShell";
import { api, downloadBase64File, getBusinessId } from "@/lib/api";
type Copy = { filename: string; mimeType: string; contentBase64: string };
type Event = { createdAt: string; action: string; user?: { name: string } };
export function CopyActions({
  scope,
  reference,
}: {
  scope: string;
  reference: string;
}) {
  const { firmAccess } = useWorkspace();
  const [events, setEvents] = useState<Event[]>([]),
    [show, setShow] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    attempt = useRef({ format: "", operationId: "" });
  if (!firmAccess) return null;
  const path =
    "/copies/" +
    encodeURIComponent(scope) +
    "/" +
    encodeURIComponent(reference);
  const active = () => scope === "firm" || getBusinessId() === scope;
  async function run(format: string) {
    if (lock.current || !active()) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (format !== "history") {
        if (attempt.current.format !== format)
          attempt.current = { format, operationId: crypto.randomUUID() };
        const result = await api<Copy>(path, {
          method: "POST",
          body: JSON.stringify(attempt.current),
        });
        if (!active()) return;
        downloadBase64File(
          result.filename,
          result.mimeType,
          result.contentBase64,
        );
        attempt.current.format = "";
      }
      const history = await api<Event[]>(path);
      if (active()) {
        setShow(true);
        setEvents(history);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Copy unavailable.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 text-sm print:hidden">
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-emerald-800">
        {Object.entries({
          pdf: "Download PDF",
          sandbox: "Prepare sandbox email",
          history: "Copy history",
        }).map(([key, text]) => (
          <button
            type="button"
            className="underline disabled:opacity-50"
            key={key}
            onClick={() => run(key)}
            disabled={busy}
          >
            {text}
          </button>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Sandbox email downloads a test message with the PDF attached. No email
        is sent.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-red-700">
          {error}
        </p>
      )}
      {show && (
        <div className="mt-2 max-h-32 overflow-auto rounded bg-slate-50 p-2 text-xs">
          {events.length
            ? events.map((e, i) => (
                <p key={i}>
                  {e.action === "PDF_GENERATED"
                    ? "PDF generated"
                    : "Sandbox email prepared"}{" "}
                  · {e.user?.name} · {new Date(e.createdAt).toLocaleString()}
                </p>
              ))
            : "No copies recorded."}
        </div>
      )}
    </div>
  );
}
