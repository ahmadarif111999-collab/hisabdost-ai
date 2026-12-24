"use client";
import Link from "next/link";
import { useState, useEffect, useRef } from "react";
import { api, getBusinessId } from "@/lib/api";
type Route = { label: string; href: string };
const create: Route[] = [
  ["Journal voucher", "/journal-voucher"],
  ["Sales invoice", "/invoices/new"],
  ["Paid sale", "/transactions/paid-sale"],
  ["Supplier invoice", "/purchases/new"],
  ["Expense", "/expenses/new"],
  ["Order or draft", "/orders"],
  ["Sales return", "/invoices"],
  ["Purchase return", "/purchases"],
  ["Bank receipt", "/treasury-voucher?type=BRV"],
  ["Bank payment", "/treasury-voucher?type=BPV"],
  ["Cash receipt", "/treasury-voucher?type=CRV"],
  ["Cash payment", "/treasury-voucher?type=CPV"],
  ["Contra", "/treasury-voucher?type=CV"],
  ["Customer", "/customers"],
  ["Vendor", "/vendors"],
  ["Supporting document", "/documents"],
].map(([label, href]) => ({ label, href }));
export function Commands({
  company,
  firm,
  routes,
}: {
  company: string;
  firm: boolean;
  routes: Route[];
}) {
  const [mode, setMode] = useState(""),
    [q, setQ] = useState(""),
    [canPost, setAccess] = useState<boolean>(),
    [hits, setHits] = useState<Route[]>([]),
    [note, setNote] = useState(""),
    [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null),
    search = useRef<HTMLInputElement>(null);
  const term = q.trim().toLowerCase();
  function open(next: string) {
    if (next === mode) {
      search.current?.focus();
      return;
    }
    setMode(next);
    setQ("");
    setIndex(0);
    setHits([]);
    setNote("");
    setAccess(undefined);
  }
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open("Search");
      }
      if (e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        open("Create");
      }
    }
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [mode]);
  useEffect(() => {
    if (!mode) return;
    const el = dialog.current!;
    el.showModal();
    search.current?.focus();
    if (!company || firm) return;
    const abort = new AbortController();
    api<{ businessId: string; canPost: boolean }>(
      "/accounting/businesses/" + company + "/journal-options?scope=permission",
      { signal: abort.signal },
    )
      .then((r) => {
        if (!abort.signal.aborted)
          setAccess(r.businessId === company && r.canPost);
      })
      .catch(() => {
        if (!abort.signal.aborted) setAccess(false);
      });
    return () => abort.abort();
  }, [mode, company, firm]);
  useEffect(() => {
    setHits([]);
    setNote("");
    if (mode !== "Search" || !canPost || term.length < 2) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      setNote("Searching…");
      api<Route[]>("/workspace/search", {
        method: "POST",
        body: JSON.stringify({ businessId: company, term }),
        signal: stop.signal,
      })
        .then((rows) => {
          if (!stop.signal.aborted && getBusinessId() === company) {
            setHits(rows);
            setNote(rows.length ? "" : "No matching records.");
          }
        })
        .catch(() => {
          if (!stop.signal.aborted) setNote("Company search unavailable.");
        });
    }, 250);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [company, term, canPost, mode]);
  const options =
    mode === "Create"
      ? firm
        ? routes.filter((r) =>
            ["/firm/billing", "/onboarding"].includes(r.href),
          )
        : canPost
          ? create
          : []
      : routes.filter((r) => !create.some((c) => c.href === r.href) || canPost);
  const links = [
    ...hits,
    ...options.filter((r) => r.label.toLowerCase().includes(term)),
  ];
  const selected = Math.min(index, Math.max(links.length - 1, 0));
  const close = () => {
    dialog.current?.close();
    setMode("");
  };
  return (
    <div className="flex gap-1 text-xs">
      {["Search", "Create"].map((x) => (
        <button
          className="rounded border border-white/30 px-2 py-2 hover:bg-white/10"
          type="button"
          key={x}
          title={x === "Search" ? "Ctrl + K" : "Alt + N"}
          onClick={() => open(x)}
        >
          {x}
        </button>
      ))}
      <dialog
        ref={dialog}
        onClose={() => setMode("")}
        aria-label="Workspace commands"
        className="m-auto max-h-[82vh] w-[95vw] max-w-xl rounded-xl p-4 text-slate-900 shadow-lg backdrop:bg-slate-900/50"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-bold text-lg">{mode}</h2>
          <button type="button" onClick={close}>
            Close · Esc
          </button>
        </div>
        <input
          ref={search}
          aria-label="Find a command or record"
          value={q}
          maxLength={72}
          className="w-full rounded border px-3 py-2 text-base"
          placeholder={
            mode === "Search" && canPost
              ? "Page, name, account code or reference"
              : "Find a page"
          }
          onChange={(e) => {
            setHits([]);
            setQ(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) {
              e.preventDefault();
              if (!links.length) return;
              const i =
                (selected + (e.key === "ArrowUp" ? -1 : 1) + links.length) %
                links.length;
              const anchors = dialog.current?.querySelectorAll("a");
              if (e.key === "Enter") anchors?.[selected]?.click();
              else {
                setIndex(i);
                anchors?.[i]?.scrollIntoView({ block: "nearest" });
              }
            }
          }}
        />
        <p role="status" className="my-2 text-slate-600">
          {!firm && !company
            ? "Select a company to see records."
            : !firm && canPost === undefined
              ? "Checking access…"
              : !firm && !canPost
                ? "Posting commands and record search require accounting access."
                : note}
        </p>
        <div className="max-h-[48vh] overflow-y-auto text-sm">
          {links.map((r, i) => (
            <Link
              key={r.href + i}
              prefetch={false}
              className={
                "block break-words rounded px-3 py-2 hover:bg-slate-100 " +
                (i === selected ? "bg-emerald-100 text-emerald-900" : "")
              }
              href={r.href}
              onClick={close}
            >
              {r.label}
            </Link>
          ))}
        </div>
        <p className="mt-3 border-t pt-2 text-slate-600">
          Ctrl + K search · Alt + N create · ↑ ↓ move · Enter open
        </p>
      </dialog>
    </div>
  );
}
