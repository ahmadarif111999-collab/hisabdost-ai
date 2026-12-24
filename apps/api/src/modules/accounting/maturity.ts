import { BadRequestException, ConflictException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import type { Cell, Table } from "./report-files";

// The browser supplies only the magnitude of the current portion. Balances,
// signs, ordering and the residual non-current amounts come from the ledger.
export function maturitySchedule(businessId:string, from:string, to:string, position:Table, selection?:string) {
  const key = createHash("sha256").update(JSON.stringify([businessId,from,to,position])).digest("hex");
  const rows: Cell[][] = [];
  for (const [i,date] of position.columns.slice(2).entries()) {
    for (const [group,account,...values] of position.rows) {
      if ((group !== "Assets" && group !== "Liabilities") || account === "Total" || !values[i]) continue;
      rows.push([date,group,account,values[i],"","",values[i]]);
    }
  }
  if (selection !== undefined) {
    let choices:unknown;
    try { choices = JSON.parse(selection); }
    catch { throw new BadRequestException("Invalid classification schedule."); }
    if (!Array.isArray(choices) || choices[0] !== key || choices.length !== rows.length+1)
      throw new ConflictException("Position changed. Run the report again before classifying balances.");
    rows.forEach((row,i)=>{
      const v = choices[i+1];
      if (v === "") return;
      if (typeof v !== "string" || !/^\d{1,13}(?:\.\d{1,2})?$/.test(v))
        throw new BadRequestException("Enter a positive amount or zero with up to two decimal places.");
      const balance = new Prisma.Decimal(row[3]);
      const amount = new Prisma.Decimal(v);
      if (amount.gt(balance.abs()))
        throw new BadRequestException("The current portion exceeds its account balance.");
      const current = balance.isNegative() ? amount.negated() : amount;
      row[4] = current.toNumber();
      row[5] = balance.minus(current).toNumber();
      row[6] = 0;
    });
  }
  const summary: Cell[][] = [];
  for(const date of position.columns.slice(2)) {
    for(const group of ["Assets","Liabilities"]) {
      const section = rows.filter(r=>r[0]===date && r[1]===group);
      const totals = [3,4,5,6].map(i=>section.reduce((s,r)=>s.plus(r[i] || 0),new Prisma.Decimal(0)));
      if (!totals[0].eq(totals[1].plus(totals[2]).plus(totals[3])))
        throw new ConflictException("Review the statement classification totals.");
      summary.push([date,group,...totals.map(t=>t.toNumber()),section.filter(r=>r[4]==="").length.toString()]);
    }
  }
  const detail:Table = {
    title:"Maturity by account",
    columns:["Date","Class","Account","Balance","Current","Non-current","Unclassified"],
    rows,
    note:"Signed amounts. Blank portions await review of settlement terms and operating cycles. Classifications are working papers for this export only.",
  };
  const totals:Table = {
    title:"Maturity summary",
    columns:["Date","Class","Balance","Current","Non-current","Unclassified","Open items"],
    rows:summary,
    note:"Open items count accounts still awaiting review, even when debit and credit balances offset.",
  };
  return {key, detail, totals};
}
