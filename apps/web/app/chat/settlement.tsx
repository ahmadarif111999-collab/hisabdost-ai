import Link from "next/link";
import { useState } from "react";
import type { Options } from "@/components/JournalEditor";
import { getBusinessId } from "@/lib/api";
import { scan, voucherRoute } from "@/lib/local-accounting";

export function Settlement({
  facts,
  options,
}: {
  facts: ReturnType<typeof scan>;
  options: Options;
}) {
  const [party, setParty] = useState("");
  const route = voucherRoute(facts);
  if (!route) return null;
  const { type, side } = route;
  const customer = side === "customers";
  const list = options[side];
  const link = "font-semibold text-emerald-900 underline";
  return (
    <div className="mt-3 flex flex-wrap items-end gap-3">
      <label className="grid min-w-0 max-w-full gap-1">
        {customer ? "Check customer invoices" : "Check supplier bills"}
        <select
          className="min-w-0 max-w-full rounded-md border bg-white p-2"
          value={party}
          onChange={(e) => setParty(e.target.value)}
        >
          <option value="">Choose {customer ? "customer" : "supplier"}</option>
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.code ? " · " + p.code : ""}
            </option>
          ))}
        </select>
      </label>
      {party && list.some((p) => p.id === party) && (
        <Link
          prefetch={false}
          href={`/${side}/subledger?party=${encodeURIComponent(party)}&view=open`}
          className={link}
          onClick={(e) => {
            if (getBusinessId() !== options.businessId) e.preventDefault();
          }}
        >
          Review open items
        </Link>
      )}
      <Link
        prefetch={false}
        className={link}
        href={`/treasury-voucher?type=${type}`}
      >
        Review {type} {customer ? "receipt" : "payment"}
      </Link>
    </div>
  );
}
