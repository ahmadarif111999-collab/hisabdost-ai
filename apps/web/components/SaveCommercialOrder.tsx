"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getBusinessId } from "@/lib/api";

type Props = {
  sales: boolean;
  businessId: string;
  disabled: boolean;
  valid: boolean;
  block: (locked: boolean) => void;
  partyId: string;
  controlId: string;
  date: string;
  due: string;
  notes: string;
  supplierReference?: string;
  taxTreatment?: string;
  lines: {
    description: string;
    accountId: string;
    costCentreId: string;
    quantity: string;
    unitPrice: string;
    tax: string; category?:string; rate?:string;
    discount: string;
  }[];
};

export function SaveCommercialOrder(p: Props) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const saving = useRef(false);
  const last = useRef({ body: "", id: "" });
  async function save(order: boolean) {
    if (
      saving.current ||
      !p.valid ||
      p.disabled ||
      getBusinessId() !== p.businessId
    )
      return;
    saving.current = true;
    p.block(true);
    setError("");
    const data = {
      kind: (p.sales ? "sales" : "purchase") + (order ? "_order" : "_draft"),
      partyId: p.partyId,
      controlId: p.controlId,
      date: p.date,
      dueDate: p.due || undefined,
      notes: p.notes.trim() || undefined,
      supplierReference: p.supplierReference?.trim() || undefined,
      taxTreatment: p.taxTreatment,
      items: p.lines.map((l) => ({
        description: l.description.trim(),
        accountId: l.accountId,
        costCentreId: l.costCentreId || undefined,
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        discountAmount: Number(l.discount || 0),
        taxAmount: Number(l.tax || 0),taxCategory:l.category||undefined,taxRate:l.category?Number(l.rate||0):undefined,
      })),
    };
    const body = JSON.stringify(data);
    if (last.current.body !== body)
      last.current = { body, id: crypto.randomUUID() };
    try {
      const result = await api<{ id: string; businessId: string }>(
        "/commercial-orders/businesses/" + encodeURIComponent(p.businessId),
        {
          method: "POST",
          body: JSON.stringify({ ...data, requestId: last.current.id }),
        },
      );
      if (result.businessId !== p.businessId || !result.id)
        throw new Error("Check the order register before retrying.");
      if (getBusinessId() !== p.businessId) return;
      setSaved(true);
      router.push("/orders?document=" + encodeURIComponent(result.id));
    } catch (e) {
      saving.current = false;
      p.block(false);
      setError(
        e instanceof Error
          ? e.message
          : "Save failed. Check the order register.",
      );
    }
  }
  const cls =
    "rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
  return (
    <div className="mr-auto flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={cls}
        disabled={p.disabled || !p.valid || saved}
        onClick={() => save(false)}
      >
        Save draft
      </button>
      <button
        type="button"
        className={cls}
        disabled={p.disabled || !p.valid || saved}
        onClick={() => save(true)}
      >
        Save {p.sales ? "sales" : "purchase"} order
      </button>
      <span className="text-xs text-slate-600">Saves without posting</span>
      {error && (
        <p role="alert" className="w-full text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
