"use client";
import { LocalReference } from "@/components/LocalReference";
import { scan, expenseTypes, library } from "@/lib/local-accounting";
import { ExpenseMemory } from "./expense-memory";
import Link from "next/link";
import { useEffect, useState, FormEvent, useRef } from "react";
import { useWorkspace } from "@/components/AppShell";
import { ClientRequired } from "@/components/ClientRequired";
import { Button, Card } from "@/components/Card";
import { JournalEditor, type Options } from "@/components/JournalEditor";
import { api, getBusinessId } from "@/lib/api";
import { Provider, Explain, type ProfileState } from "../intelligence/guide";
import { propose } from "@/lib/proposal";

const help: Record<string, [string, string, string]> = {
  Sales: [
    "Start a sales invoice for customer terms and due dates.",
    "Sales invoice",
    "/invoices/new",
  ],
  Purchasing: [
    "Use a supplier bill for tax and vendor terms.",
    "Supplier invoice",
    "/purchases/new",
  ],
  Treasury: [
    "Use a receipt or payment voucher for settlement references.",
    "Treasury vouchers",
    "/treasury-voucher",
  ],
  Reports: [
    "Compare balances and export an approved copy.",
    "Comparative reports",
    "/reports/statements",
  ],
  Documents: [
    "Link supporting evidence using the original reference.",
    "Document vault",
    "/documents",
  ],
  Accounting: [
    "Open the register to check an earlier entry.",
    "Journal register",
    "/journals",
  ],
};
type Draft = ReturnType<typeof propose>;
export default function Assistant() {
  const { businessId } = useWorkspace();
  return (
    <ClientRequired>
      <Chat key={businessId} id={businessId} />
    </ClientRequired>
  );
}
function Chat({ id }: { id: string }) {
  const { selectedBusiness } = useWorkspace();
  const [source, setSource] = useState("Accounting"),
    [message, setMessage] = useState(""),
    [err, setErr] = useState(""),
    [opts, setOpts] = useState<Options>(),
    [draft, setDraft] = useState<Draft>(),
    [busy, setBusy] = useState(false),
    [profile, setProfile] = useState<ProfileState>(),
    [locked, setLocked] = useState(false);
  const live = useRef(false);
  const [edition, bump] = useState(0);
  const facts = scan(message);
  const card = library.find((c) => c.id === facts.type);
  const matchBill =
    facts.settlement && (facts.bill || facts.has("outstanding"));
  const prompt =
    facts.language === "ur"
      ? "ادائیگی کا ایک طریقہ اور اصل بل کی تصدیق کریں۔"
      : facts.language === "roman"
        ? "Payment ka aik tareeqa aur asal bill confirm karein."
        : "Confirm the original bill and one payment method.";
  useEffect(() => {
    live.current = true;
    const from = new URLSearchParams(location.search).get("from") || "";
    if (Object.hasOwn(help, from)) setSource(from);
    const abort = new AbortController();
    const path =
      "/accounting/businesses/" + encodeURIComponent(id) + "/journal-options";
    (async () => {
      const permission = await api<{ businessId: string; canPost: boolean }>(
        path + "?scope=permission",
        { signal: abort.signal },
      );
      if (!permission.canPost || permission.businessId !== id)
        throw Error(
          "Journal assistance requires posting access. Ask your accountant for help.",
        );
      const response = await api<Options>(path, { signal: abort.signal });
      if (!response.canPost || response.businessId !== id)
        throw Error("Confirm the company before continuing.");
      if (!abort.signal.aborted) setOpts(response);
    })().catch((e) => {
      if (!abort.signal.aborted) setErr(e.message);
    });
    return () => {
      live.current = false;
      abort.abort();
    };
  }, [id]);
  async function prepare(e: FormEvent) {
    e.preventDefault();
    if (!opts || busy || locked || getBusinessId() !== id) return;
    setBusy(true);
    setErr("");
    setDraft(undefined);
    try {
      const proposal = propose(
        message,
        opts,
        new Date(Date.now() + 18000000).toISOString().slice(0, 10),
      );
      if (live.current && id === getBusinessId()) setDraft(proposal);
    } catch (e) {
      if (live.current)
        setErr(
          e instanceof Error ? e.message : "Could not prepare a proposal.",
        );
    } finally {
      if (live.current) setBusy(false);
    }
  }
  const [tip, name, url] = help[source];
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm text-emerald-800">
              {selectedBusiness?.name} · {source}
            </p>
            <h1 className="text-2xl font-bold">AI Assistant</h1>
            <button
              type="button"
              className="mt-2 text-sm font-semibold text-emerald-800 underline"
              onClick={() => window.dispatchEvent(new Event("hisabdost-guide"))}
            >
              Ask where to find a page
            </button>
          </div>
          <Link
            className="text-sm font-semibold text-emerald-800 underline"
            href="/intelligence"
          >
            Financial Intelligence
          </Link>
          <Link className="text-sm underline" href="/transactions">
            Transaction centre
          </Link>
        </div>
        {opts && (
          <>
            <p className="mt-3 text-sm">
              {tip}{" "}
              <Link className="text-emerald-800 underline" href={url}>
                {name}
              </Link>
            </p>
            <form onSubmit={prepare} className="mt-4 space-y-3">
              <label className="text-sm font-medium">
                Describe one journal entry
                <textarea
                  dir="auto"
                  className="mt-1 block w-full rounded border border-slate-300 p-3"
                  rows={2}
                  maxLength={800}
                  value={message}
                  required
                  onChange={(e) => setMessage(e.target.value)}
                  disabled={busy || !!draft}
                  placeholder="Paid rent 2,500 by bank today"
                />
              </label>
              {!draft && message.trim() && (card || matchBill) && (
                <aside
                  className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm"
                  aria-label="Local transaction check"
                >
                  <strong>{card?.title ?? "Check settlement details"}</strong>
                  <p dir="auto" className="mt-1 leading-6">
                    {card?.[facts.language] ?? prompt}
                  </p>
                  {matchBill && (
                    <Link
                      prefetch={false}
                      className="mt-2 inline-block font-semibold text-emerald-900 underline"
                      href="/treasury-voucher"
                    >
                      Review receipt or payment voucher
                    </Link>
                  )}
                </aside>
              )}
              {!draft && (
                <div className="flex flex-wrap gap-2">
                  {[
                    "Paid rent 2,500 by bank today",
                    "Aaj cash sale 4500",
                    "آج بینک سے کرایہ ۲۵۰۰ ادا کیا",
                  ].map((t) => (
                    <button
                      type="button"
                      disabled={busy}
                      className="rounded bg-slate-100 px-3 py-2 text-sm"
                      key={t}
                      onClick={() => setMessage(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                {!draft ? (
                  <>
                    <Button disabled={busy || !message.trim()}>
                      {busy ? "Preparing…" : "Preview journal"}
                    </Button>
                    <span className="text-xs text-slate-600">
                      Your description stays on this device until you submit the
                      draft for review.
                    </span>
                  </>
                ) : (
                  !locked && (
                    <button
                      className="text-sm underline"
                      type="button"
                      onClick={() => {
                        if (
                          confirm(
                            "Discard this unposted proposal and edit the description?",
                          )
                        )
                          setDraft(undefined);
                      }}
                    >
                      Edit description
                    </button>
                  )
                )}
              </div>
              <p className="text-xs text-slate-600">
                Local matching uses this company’s active accounts. A journal
                does not issue an invoice or allocate a payment. Check the lines
                before confirming.
              </p>
            </form>
          </>
        )}
        {!opts && !err && <p role="status">Checking access…</p>}
        {err && (
          <p role="alert" className="mt-3 text-red-800">
            {err}
          </p>
        )}
      </Card>
      {opts && !draft && <LocalReference language={facts.language} />}
      {opts && draft && (
        <>
          <Card>
            <h2 className="font-bold">Before you submit</h2>
            <p className="my-2 text-sm">
              {draft.intent === "receive" || draft.intent === "pay"
                ? "Use a receipt or payment voucher for invoice matching. This journal will leave settlement allocations unchanged."
                : draft.intent === "sale" || draft.intent === "purchase"
                  ? "Use a commercial invoice or supplier bill if you need stock, tax or invoice tracking."
                  : "Check the expense period, funding account and department against your source document."}
            </p>
            <p className="text-xs">
              {draft.lines[0]?.costCentreId
                ? "Matched the cost centre from your description. Confirm both lines."
                : "No unique cost centre selected. Choose one on each relevant line."}
            </p>
            <Provider id={id} onChange={setProfile} />
            {!locked &&
              profile?.partner &&
              profile.businessId === id &&
              expenseTypes.some((t) => t === draft.intent) && (
                <ExpenseMemory
                  key={draft.intent}
                  options={opts}
                  category={draft.intent}
                  account={draft.lines[0].accountId}
                  centre={draft.lines[0].costCentreId}
                  apply={(v) => {
                    if (locked || getBusinessId() !== id || !live.current)
                      return;
                    setDraft({
                      ...draft,
                      lines: draft.lines.map((line, i) => ({
                        ...line,
                        accountId: i === 0 ? v.accountId : line.accountId,
                        costCentreId: v.centreId || line.costCentreId,
                      })),
                      warn: [
                        ...draft.warn.filter(
                          (t) =>
                            !t.endsWith("line 1.") &&
                            !t.startsWith("Saved rule applied"),
                        ),
                        "Saved rule applied to this preview. Verify the expense and department.",
                      ],
                    });
                    bump((x) => x + 1);
                  }}
                />
              )}
          </Card>
          <Explain
            config={profile}
            key={profile?.mode}
            subject={
              ["fuel", "internet"].includes(draft.intent)
                ? "expenses"
                : draft.intent === "pay"
                  ? "payment"
                  : draft.intent === "receive"
                    ? "receipt"
                    : draft.intent
            }
            language={facts.language}
          />
          {draft.warn.map((w) => (
            <p className="text-sm text-amber-900" key={w}>
              {w}
            </p>
          ))}
          <JournalEditor
            key={edition}
            businessId={id}
            initial={draft}
            initialOptions={opts}
            onAttempt={() => setLocked(true)}
            onAgain={() => {
              setLocked(false);
              setDraft(undefined);
              setMessage("");
            }}
          />
        </>
      )}
    </div>
  );
}
