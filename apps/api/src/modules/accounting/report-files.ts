import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PDFDocument, StandardFonts, rgb, PDFPage } from "pdf-lib";
import {
  buildWorkbookXlsxBase64,
  WorkbookSheet,
  XlsxRow,
} from "../../common/xlsx-export.util";
export type Cell = string | number;
export type Table = {
  title: string;
  columns: string[];
  rows: Cell[][];
  sum?: number[];
  total?: Cell[];
  note?: string;
};
export type Report = {
  company: string;
  currency: string;
  title: string;
  period: string;
  tables: Table[];
};
export function withTotals(table: Table) {
  const cols = table.sum;
  if (cols?.length)
    table.total = table.columns.map((_, i) =>
      i === 0
        ? "Total"
        : cols.includes(i)
          ? Number(
              table.rows
                .reduce<Prisma.Decimal>(
                  (v, r) => v.plus(typeof r[i] === "number" ? r[i] : 0),
                  new Prisma.Decimal(0),
                )
                .toFixed(2),
            )
          : "",
    );
  return table;
}
function csvCell(value: Cell) {
  if (typeof value === "number") return value.toFixed(2);
  let text = String(value);
  if (/^[\s\u0000-\u001f]*[=+@-]|^[\t\n\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
function excel(r: Report) {
  const sheets: WorkbookSheet[] = [
    {
      name: "Cover",
      rows: [
        { values: [r.title], style: 1 },
        { values: [r.company], style: 2 },
        { values: [r.period, r.currency] },
      ],
    },
  ];
  for (const table of r.tables) {
    const rows: XlsxRow[] = [
      { values: [r.company, table.title], style: 2 },
      { values: [r.period, r.currency] },
      { values: table.columns, style: 1 },
      ...table.rows.map((values) => ({
        values,
        comparison: table.title === "Comparatives",
      })),
    ];
    if (table.total)
      rows.push({
        values: table.total,
        style: 3,
        sumFromRow: 4,
        sumColumns: table.sum,
      });
    if (table.note) rows.push({ values: [table.note] });
    sheets.push({ name: table.title, rows });
  }
  return buildWorkbookXlsxBase64(sheets);
}
async function pdf(r: Report) {
  const doc = await PDFDocument.create(),
    font = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.08, 0.17, 0.22),
    green = rgb(0.01, 0.32, 0.28),
    white = rgb(1, 1, 1);
  doc.setTitle(r.title);
  for (const t of r.tables) {
    const landscape = t.columns.length > 5,
      w = landscape ? 842 : 595,
      h = landscape ? 595 : 842;
    const all = [...t.rows, ...(t.total ? [t.total] : [])];
    const weights = t.columns.map((v, i) =>
      Math.max(
        v.length + 3,
        ...all
          .slice(0, 300)
          .map((row) =>
            Math.min(
              typeof row[i] === "number" ? 22 : 40,
              String(row[i] ?? "").length + 4,
            ),
          ),
        11,
      ),
    );
    const units = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((n) => ((w - 56) * n) / units);
    let page: PDFPage,
      y = 0;
    const start = () => {
      page = doc.addPage([w, h]);
      y = h - 32;
      page.drawText(r.title + "  /  " + t.title, {
        x: 28,
        y,
        font: bold,
        size: 13,
        color: green,
      });
      y -= 18;
      const info = r.company + "  |  " + r.period + "  |  " + r.currency;
      page.drawText(info, {
        x: 28,
        y,
        font,
        size: Math.min(
          9,
          (w - 58) / Math.max(1, font.widthOfTextAtSize(info, 1)),
        ),
        color: ink,
      });
      page.drawText("HisabDost   /   " + doc.getPageCount(), {
        x: 28,
        y: 16,
        font,
        size: 8,
        color: ink,
      });
      y -= 25;
      page.drawRectangle({
        x: 28,
        y: y - 5,
        width: w - 56,
        height: 18,
        color: green,
      });
      let x = 31;
      t.columns.forEach((v, i) => {
        page.drawText(v, {
          x,
          y,
          font: bold,
          size: Math.min(
            8,
            (widths[i] - 6) / Math.max(1, bold.widthOfTextAtSize(v, 1)),
          ),
          color: white,
        });
        x += widths[i];
      });
      y -= 20;
    };
    const wrap = (v: string, width: number) => {
      const pieces: string[] = [];
      let line = "";
      for (const ch of v.replace(/[\r\t\n]/g, " ")) {
        if (font.widthOfTextAtSize(line + ch, 8) > width - 8) {
          pieces.push(line);
          line = "";
        }
        line += ch;
      }
      pieces.push(line);
      return pieces;
    };
    start();
    for (const row of all) {
      const cells = row.map((v, i) =>
        typeof v === "number" ? [v.toFixed(2)] : wrap(v, widths[i]),
      );
      const n = Math.max(1, ...cells.map((c) => c.length));
      if (y - 11 * n < 30 && 11 * n < h - 130) start();
      for (let j = 0; j < n; j++) {
        if (y < 33) start();
        let x = 28;
        cells.forEach((lines, i) => {
          const v = lines[j] || "",
            type = row === t.total ? bold : font;
          const size = Math.min(
            8,
            (widths[i] - 6) / Math.max(0.01, type.widthOfTextAtSize(v, 1)),
          );
          page.drawText(v, {
            x:
              x +
              (typeof row[i] === "number"
                ? widths[i] - 3 - type.widthOfTextAtSize(v, size)
                : 3),
            y,
            font: type,
            size,
            color: row === t.total ? green : ink,
          });
          x += widths[i];
        });
        y -= 11;
      }
      y -= 4;
    }
    if (t.note)
      for (const v of wrap(t.note, w - 56)) {
        if (y < 32) start();
        page!.drawText(v, { x: 28, y, font, size: 8, color: green });
        y -= 11;
      }
  }
  return Buffer.from(await doc.save());
}
export async function renderFile(r: Report, format: string) {
  if (format === "xlsx") return excel(r);
  if (format === "csv") {
    const rows: Cell[][] = [[r.company, r.title, r.period, r.currency]];
    for (const t of r.tables)
      rows.push(
        [],
        [t.title],
        t.columns,
        ...t.rows,
        ...(t.total ? [t.total] : []),
        [t.note || ""],
      );
    return {
      mimeType: "text/csv;charset=utf-8",
      contentBase64: Buffer.from(
        "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n"),
      ).toString("base64"),
    };
  }
  if (format !== "pdf")
    throw new BadRequestException("Select XLSX, PDF or CSV.");
  try {
    return {
      mimeType: "application/pdf",
      contentBase64: (await pdf(r)).toString("base64"),
    };
  } catch {
    throw new BadRequestException(
      "The PDF could not represent this report. Use Excel or CSV for unsupported scripts.",
    );
  }
}
