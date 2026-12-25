"use client";
import { CentreTools } from "@/components/CentreTools";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/AppShell";
import { AccountSelector } from "@/components/AccountSelector";
import { Button, Card, Input, Select } from "@/components/Card";
import { api, getBusinessId, postAccounting } from "@/lib/api";

type Kind = "customer" | "vendor";
type Option = { id: string; name: string; code: string | null };
type Account = {
  id: string;
  code: string;
  name: string;
  type: string;
  requiresReview: boolean;
  partyKind: Kind | null;
};
export type Options = {
  businessId: string;
  currency: string;
  canPost: boolean;
  canPostReviewAccounts: boolean;
  accounts: Account[];
  customers: Option[];
  vendors: Option[];
  costCentres: Option[];
};
type Line = {
  key: number;
  accountId: string;
  partyType: Kind | "";
  partyId: string;
  costCentreId: string;
  description: string;
  debit: string;
  credit: string;
};
type Result = {
  message: string;
  entry: { id: string; entryNo: string; referenceNo: string };
};
type Payload = {
  date: string;
  narration: string;
  lines: Array<{
    accountId: string;
    partyType?: Kind;
    partyId?: string;
    costCentreId?: string;
    description?: string;
    debit: number;
    credit: number;
  }>;
};
const today = () =>
  new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
const blank = (key: number): Line => ({
  key,
  accountId: "",
  partyType: "",
  partyId: "",
  costCentreId: "",
  description: "",
  debit: "",
  credit: "",
});
// Convert decimal text to integer minor units before calculating totals.
function cents(raw: string): number | null {
  if (!raw) return 0;
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
const money = (n: number) =>
  new Intl.NumberFormat("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n / 100);
const linkClass =
  "rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50";
export function JournalEditor({
  businessId,
  initial,
  initialOptions,
  onAttempt,
  onAgain,
}: {
  businessId: string;
  initial?: { date: string; narration: string; lines: Line[] };
  initialOptions?: Options;
  onAttempt?: () => void;
  onAgain?: () => void;
}) {
  const { selectedBusiness } = useWorkspace();
  const [options, setOptions] = useState<Options | null>(
      initialOptions || null,
    ),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(!initialOptions);
  const [date, setDate] = useState(initial?.date || today()),
    [narration, setNarration] = useState(initial?.narration || ""),
    [lines, setLines] = useState<Line[]>(
      initial?.lines || [blank(1), blank(2)],
    );
  const [busy, setBusy] = useState(false),
    [pending, setPending] = useState<Payload | null>(null),
    [posted, setPosted] = useState<Result | null>(null);
  const [reload, setReload] = useState(0);
  const [defaultCentre, setDefaultCentre] = useState("");
  const nextKey = useRef(3),
    inFlight = useRef(false),
    mounted = useRef(true);
  const endpoint = `/accounting/businesses/${encodeURIComponent(businessId)}`;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (initialOptions) return;
    let live = true;
    setLoading(true);
    setError("");
    setOptions(null);
    api<Options>(`${endpoint}/journal-options`)
      .then((data) => {
        if (live && data.businessId === businessId) setOptions(data);
      })
      .catch((e) => {
        if (live)
          setError(
            e instanceof Error ? e.message : "Could not load journal options.",
          );
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [endpoint, businessId, reload, initialOptions]);
  const locked = busy || !!pending || !!posted || !options?.canPost || loading;
  const accounts = (options?.accounts || []).filter(
    (a) => !a.requiresReview || options?.canPostReviewAccounts,
  );
  const update = (key: number, patch: Partial<Line>) =>
    setLines((old) => old.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const selectedAccount = (id: string) => accounts.find((a) => a.id === id);
  const totalDebit = lines.reduce((s, l) => s + (cents(l.debit) ?? 0), 0),
    totalCredit = lines.reduce((s, l) => s + (cents(l.credit) ?? 0), 0);
  const unassigned = lines.filter(
    (l) => selectedAccount(l.accountId)?.partyKind && !l.partyId,
  ).length;
  const valid =
    (!initial || unassigned === 0) &&
    !!options &&
    options.canPost &&
    !!date &&
    !!narration.trim() &&
    lines.length >= 2 &&
    totalDebit === totalCredit &&
    totalDebit > 0 &&
    lines.every((l) => {
      const account = selectedAccount(l.accountId),
        d = cents(l.debit),
        c = cents(l.credit);
      const parties =
        l.partyType === "customer" ? options.customers : options.vendors;
      return (
        !!account &&
        d !== null &&
        c !== null &&
        d > 0 !== c > 0 &&
        ((!l.partyType && !l.partyId) ||
          (!!l.partyType && parties.some((p) => p.id === l.partyId))) &&
        (!account.partyKind ||
          !l.partyType ||
          account.partyKind === l.partyType) &&
        (!l.costCentreId ||
          options.costCentres.some((p) => p.id === l.costCentreId))
      );
    });
  function reset() {
    if (onAgain) {
      onAgain();
      return;
    }
    setDate(today());
    setNarration("");
    setDefaultCentre("");
    setLines([blank(nextKey.current++), blank(nextKey.current++)]);
    setPosted(null);
    setPending(null);
    setError("");
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (
      inFlight.current ||
      posted ||
      !options?.canPost ||
      getBusinessId() !== businessId ||
      (!pending && !valid)
    )
      return;
    if (
      !pending &&
      !window.confirm(
        initial ? "Submit this unposted journal for independent review?" : `Post balanced journal voucher for ${selectedBusiness?.name || "this company"} on ${date}?${unassigned ? " Some control-account lines have no party; those amounts will appear as unassigned." : ""}`,
      )
    )
      return;
    const payload: Payload = pending || {
      date,
      narration: narration.trim(),
      lines: lines.map((l) => ({
        accountId: l.accountId,
        partyType: l.partyType || undefined,
        partyId: l.partyId || undefined,
        costCentreId: l.costCentreId || undefined,
        description: l.description.trim() || undefined,
        debit: (cents(l.debit) || 0) / 100,
        credit: (cents(l.credit) || 0) / 100,
      })),
    };
    onAttempt?.();
    inFlight.current = true;
    setBusy(true);
    setPending(payload);
    setError("");
    try {
      // Existing helper preserves a payload-specific operation ID on failure/reload.
      const result = await postAccounting<Result>(
        initial ? `/ai/businesses/${businessId}/journal-review` : `${endpoint}/journals`,
        payload,
      );
      if (mounted.current) {
        setPosted(result);
        setPending(null);
      }
    } catch (e) {
      if (mounted.current)
        setError(
          `${e instanceof Error ? e.message : "Posting request failed."} Review the journal register before changing this voucher. Retry unchanged to reuse its posting operation.`,
        );
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
              Accounting / Transaction centre
            </p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">
              {initial ? "Review journal proposal" : "New journal voucher"}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {selectedBusiness?.name} · Direct double-entry posting · Permanent
              JE reference assigned on posting
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/transactions" className={linkClass}>
              Transaction centre
            </Link>
            <Link href="/journals" className={linkClass}>
              Journal register
            </Link>
          </div>
        </div>
      </Card>
      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}
      {loading && <Card>Loading accounts, parties and cost centres…</Card>}
      {!loading && !options && (
        <Button onClick={() => setReload((x) => x + 1)}>
          Retry loading options
        </Button>
      )}
      {options && !options.canPost && (
        <Card>Only authorized accounting users may post journal vouchers.</Card>
      )}
      {posted && (
        <Card className="border-emerald-200">
          <p className="font-semibold text-emerald-800">{posted.message}</p>
          <div className="mt-3 flex gap-3">
            {initial?<Link className={linkClass} href="/approvals">View review queue</Link>:<Link
              className={linkClass}
              href={`/journals/reference/${encodeURIComponent(posted.entry.referenceNo || posted.entry.entryNo)}`}
            >
              View posted journal
            </Link>}
            <Button type="button" onClick={reset}>
              Create another voucher
            </Button>
          </div>
        </Card>
      )}
      {options && (
        <form
          onKeyDown={(e) => {
            if (
              e.altKey &&
              e.key === "Insert" &&
              !locked &&
              lines.length < 200
            ) {
              e.preventDefault();
              setLines((old) => [
                ...old,
                { ...blank(nextKey.current++), costCentreId: defaultCentre },
              ]);
            }
          }}
          onSubmit={submit}
          className="space-y-4"
        >
          <Card>
            <div className="grid gap-4 md:grid-cols-[200px_1fr]">
              <label className="space-y-1 text-sm font-medium">
                Accounting date
                <Input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  disabled={locked}
                />
              </label>
              <label className="space-y-1 text-sm font-medium">
                Voucher narration
                <Input
                  required
                  maxLength={1000}
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                  disabled={locked}
                  placeholder="Purpose of the journal voucher"
                />
              </label>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              The server validates the accounting period, permissions and all
              selections before posting. {options.currency} · Journal voucher
              (JV).
            </p>
          </Card>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-900">Journal lines</h2>
              <Button
                type="button"
                disabled={locked || lines.length >= 200}
                onClick={() =>
                  setLines((old) => [
                    ...old,
                    {
                      ...blank(nextKey.current++),
                      costCentreId: defaultCentre,
                    },
                  ])
                }
                title="Alt + Insert"
              >
                + Add line
              </Button>
            </div>
            <div className="mt-3 overflow-x-auto rounded-md border border-slate-200">
              <table className="hd-journal w-full min-w-[880px] text-left text-sm">
                <thead className="bg-slate-100 text-xs uppercase text-slate-600">
                  <tr>
                    {[
                      "#",
                      "Account head",
                      "Party",
                      "Cost centre",
                      "Line narration",
                      "Debit",
                      "Credit",
                      "",
                    ].map((x, i) => (
                      <th key={i} className="p-2">
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => {
                    const account = selectedAccount(l.accountId),
                      parties =
                        l.partyType === "customer"
                          ? options.customers
                          : l.partyType === "vendor"
                            ? options.vendors
                            : [];
                    return (
                      <tr key={l.key} className="border-t align-top">
                        <td className="p-2 pt-4 text-slate-500">{i + 1}</td>
                        <td className="min-w-[235px] p-2">
                          <AccountSelector
                            accounts={accounts}
                            value={l.accountId}
                            disabled={locked}
                            emptyLabel="Select account"
                            onChange={(id) => {
                              const kind = selectedAccount(id)?.partyKind;
                              update(l.key, {
                                accountId: id,
                                partyType: kind || "",
                                partyId: "",
                              });
                            }}
                          />
                        </td>
                        <td className="min-w-[180px] space-y-1 p-2">
                          <Select
                            aria-label={`Party type line ${i + 1}`}
                            value={l.partyType}
                            disabled={locked || !l.accountId}
                            onChange={(e) =>
                              update(l.key, {
                                partyType: e.target.value as Kind | "",
                                partyId: "",
                              })
                            }
                          >
                            <option value="">No party</option>
                            {(!account?.partyKind ||
                              account.partyKind === "customer") && (
                              <option value="customer">Customer</option>
                            )}
                            {(!account?.partyKind ||
                              account.partyKind === "vendor") && (
                              <option value="vendor">Vendor</option>
                            )}
                          </Select>
                          {l.partyType && (
                            <Select
                              aria-label={`Party line ${i + 1}`}
                              value={l.partyId}
                              disabled={locked}
                              onChange={(e) =>
                                update(l.key, { partyId: e.target.value })
                              }
                            >
                              <option value="">Select party</option>
                              {parties.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.code ? `${p.code} — ` : ""}
                                  {p.name}
                                </option>
                              ))}
                            </Select>
                          )}
                        </td>
                        <td className="min-w-[175px] p-2">
                          <Select
                            aria-label={`Cost centre line ${i + 1}`}
                            value={l.costCentreId}
                            disabled={locked}
                            onChange={(e) =>
                              update(l.key, { costCentreId: e.target.value })
                            }
                          >
                            <option value="">Not assigned</option>
                            {options.costCentres.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.code} — {p.name}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="min-w-[160px] p-2">
                          <Input
                            aria-label={`Narration line ${i + 1}`}
                            value={l.description}
                            maxLength={1000}
                            disabled={locked}
                            onChange={(e) =>
                              update(l.key, { description: e.target.value })
                            }
                          />
                        </td>
                        <td className="min-w-[120px] p-2">
                          <Input
                            inputMode="decimal"
                            aria-label={`Debit line ${i + 1}`}
                            aria-invalid={cents(l.debit) === null}
                            value={l.debit}
                            disabled={locked}
                            onChange={(e) =>
                              update(l.key, { debit: e.target.value })
                            }
                            className="text-right tabular-nums"
                            placeholder="0.00"
                          />
                        </td>
                        <td className="min-w-[120px] p-2">
                          <Input
                            inputMode="decimal"
                            aria-label={`Credit line ${i + 1}`}
                            aria-invalid={cents(l.credit) === null}
                            value={l.credit}
                            disabled={locked}
                            onChange={(e) =>
                              update(l.key, { credit: e.target.value })
                            }
                            className="text-right tabular-nums"
                            placeholder="0.00"
                          />
                        </td>
                        <td className="p-2">
                          <button
                            type="button"
                            className="text-xs text-red-700 disabled:opacity-40"
                            disabled={locked || lines.length <= 2}
                            onClick={() =>
                              setLines((old) =>
                                old.filter((x) => x.key !== l.key),
                              )
                            }
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t bg-slate-50 font-semibold">
                  <tr>
                    <td colSpan={5} className="p-3 text-right">
                      Total ({options.currency})
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {money(totalDebit)}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {money(totalCredit)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            <CentreTools
              key={lines[0].key}
              rows={lines}
              set={setLines}
              options={options.costCentres}
              locked={locked}
              allocate={() => nextKey.current++}
              defaultId={defaultCentre}
              chooseDefault={setDefaultCentre}
              max={200}
            />
            <p className="mt-3 text-xs text-slate-500">
              Enter exactly one positive debit or credit per line, with up to
              two decimal places. Parties on receivable/payable control accounts
              affect subledger balances; tags on other accounts do not.{" "}
            </p>
            {unassigned > 0 && (
              <p className="mt-2 text-sm text-amber-800">
                {unassigned} control-account line(s) have no party assigned.{" "}
                {initial
                  ? "Choose a party before posting this proposal."
                  : "These will be reported as unassigned movements."}
              </p>
            )}
          </Card>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase text-slate-500">
                  Debit / credit difference
                </p>
                <p
                  className={`text-xl font-bold tabular-nums ${valid ? "text-emerald-700" : "text-slate-800"}`}
                >
                  {money(totalDebit - totalCredit)}
                </p>
                <p className="text-xs text-slate-500">
                  {valid
                    ? "Voucher balanced and ready for confirmation"
                    : "Complete all required fields and balance the voucher."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {error && <p className="w-full text-sm font-medium text-red-800">{error}</p>}
                {pending && !busy && (
                  <button
                    type="button"
                    className={linkClass}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Only unlock after checking the journal register and confirming that this posting did not succeed. Continue?",
                        )
                      ) {
                        setPending(null);
                        setError("");
                      }
                    }}
                  >
                    Unlock for correction
                  </button>
                )}
                <Button
                  type="submit"
                  disabled={
                    busy || !!posted || !options.canPost || (!pending && !valid)
                  }
                >
                  {busy
                    ? "Posting…"
                    : pending
                      ? "Retry unchanged voucher"
                      : initial
                        ? "Submit for independent review"
                        : "Post journal voucher"}
                </Button>
              </div>
            </div>
          </Card>
        </form>
      )}
    </div>
  );
}
