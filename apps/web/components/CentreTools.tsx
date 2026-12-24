"use client";
import { useState } from "react";
import { centreSplit, type SplitLine } from "@/lib/centre-split";
type Centre = { id: string; code?: string | null; name: string };
export function CentreTools<T extends SplitLine>({
  rows,
  set,
  options,
  locked,
  allocate,
  defaultId,
  chooseDefault,
  max,
}: {
  rows: T[];
  set: (rows: T[]) => void;
  options: Centre[];
  locked: boolean;
  allocate: () => number;
  defaultId: string;
  chooseDefault: (id: string) => void;
  max: number;
}) {
  const [key, select] = useState(""),
    [mode, setMode] = useState("percent"),
    [part, amount] = useState(""),
    [one, first] = useState(""),
    [two, second] = useState(""),
    [notice, note] = useState("");
  if (!options.length) return null;
  const choices = options.map((c) => (
    <option key={c.id} value={c.id}>
      {c.code} · {c.name}
    </option>
  ));
  const valid = (id: string) => options.some((c) => c.id === id);
  function split() {
    try {
      const index = rows.findIndex((r) => String(r.key) === key);
      if (index === -1 || !valid(one) || !valid(two) || rows.length >= max)
        throw Error(
          "Select a current line and both cost centres within the line limit.",
        );
      const pair = centreSplit(
        rows[index],
        one,
        two,
        part,
        mode === "percent",
        allocate(),
      );
      set([...rows.slice(0, index), ...pair, ...rows.slice(index + 1)]);
      select("");
      amount("");
      note("Split into two editable lines. Verify both before posting.");
    } catch (e) {
      note(e instanceof Error ? e.message : "Check the split.");
    }
  }
  const field = "block max-w-60 rounded border bg-white p-2";
  return (
    <details className="mt-3 rounded border bg-slate-50 p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-emerald-800">
        Cost centre defaults and splits
      </summary>
      <fieldset disabled={locked} className="mt-3 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label>
            Default for new lines
            <select
              className={field}
              value={defaultId}
              onChange={(e) => chooseDefault(e.target.value)}
            >
              <option value="">None</option>
              {choices}
            </select>
          </label>
          <button
            className="p-2 underline disabled:opacity-50"
            type="button"
            disabled={!valid(defaultId)}
            onClick={() => {
              set(
                rows.map((r) =>
                  r.costCentreId ? r : { ...r, costCentreId: defaultId },
                ),
              );
              note("Filled unassigned lines. Existing assignments retained.");
            }}
          >
            Fill unassigned lines
          </button>
        </div>
        {options.length > 1 && (
          <>
            <p>
              Split the gross amount of one line. The second centre receives the
              remainder after rounding. Check any fractional quantities.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <label>
                Line to split
                <select
                  className={field}
                  value={key}
                  onChange={(e) => {
                    select(e.target.value);
                    first(
                      rows.find((r) => String(r.key) === e.target.value)
                        ?.costCentreId || defaultId,
                    );
                    note("");
                  }}
                >
                  <option value="">Select line</option>
                  {rows.map((r, i) => (
                    <option key={r.key} value={r.key}>
                      {i + 1} · {r.description.slice(0, 22)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                First centre
                <select
                  className={field}
                  value={one}
                  onChange={(e) => first(e.target.value)}
                >
                  <option value="">Select centre</option>
                  {choices}
                </select>
              </label>
              <label>
                Split by
                <select
                  className={field}
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value);
                    amount("");
                  }}
                >
                  <option value="percent">Percentage</option>
                  <option value="amount">Amount</option>
                </select>
              </label>
              <label>
                First share {mode === "percent" ? "(%)" : ""}
                <input
                  className={field + " w-28"}
                  inputMode="decimal"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      split();
                    }
                  }}
                  value={part}
                  onChange={(e) => amount(e.target.value)}
                />
              </label>
              <label>
                Second centre
                <select
                  className={field}
                  value={two}
                  onChange={(e) => second(e.target.value)}
                >
                  <option value="">Select centre</option>
                  {choices}
                </select>
              </label>
              <button
                className="rounded bg-slate-800 px-3 py-2 text-white"
                type="button"
                onClick={split}
              >
                Split line
              </button>
            </div>
          </>
        )}
        {notice && <p role="status">{notice}</p>}
      </fieldset>
    </details>
  );
}
