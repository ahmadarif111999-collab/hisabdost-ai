import { BadRequestException } from "@nestjs/common";
import { PDFDocument, PDFPage, rgb, StandardFonts } from "pdf-lib";
export type Paper = {
  title: string;
  reference: string;
  issuer: string;
  party: string;
  details: string[];
  rows: { label: string; value: string }[];
  total: string;
};
export async function documentPdf(data: Paper, created: Date) {
  const doc = await PDFDocument.create();
  doc.setCreationDate(created);
  doc.setModificationDate(created);
  doc.setTitle(data.title + " " + data.reference);
  doc.setCreator("HisabDost");
  const font = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const green = rgb(0, 0.37, 0.31),
    ink = rgb(0.1, 0.17, 0.25),
    grey = rgb(0.3, 0.37, 0.43);
  let page: PDFPage,
    y = 0;
  function draw(
    text: string,
    x: number,
    top: number,
    size = 10,
    strong = false,
    color = ink,
    right = false,
  ) {
    const type = strong ? bold : font;
    const width = type.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: right ? x - width : x,
      y: 842 - top,
      font: type,
      size,
      color,
    });
  }
  function start() {
    page = doc.addPage([595, 842]);
    page.drawRectangle({ x: 0, y: 833, width: 595, height: 9, color: green });
    draw("HISABDOST", 42, 48, 10, true, green);
    draw(data.reference, 553, 48, 11, true, green, true);
    draw(data.title, 42, 86, 22, true);
    draw("Accounting copy", 42, 804, 9, false, grey);
    draw("Page " + doc.getPageCount(), 553, 804, 9, false, grey, true);
    y = 116;
  }
  function wrap(text: string, width: number, size: number, strong = false) {
    const type = strong ? bold : font;
    const out: string[] = [];
    let current = "";
    for (const ch of text.replace(/[\r\n\t]+/g, " ")) {
      if (type.widthOfTextAtSize(current + ch, size) > width) {
        const i = current.lastIndexOf(" ");
        const end = i > 0 ? i : current.length;
        out.push(current.slice(0, end));
        current = current.slice(end).trimStart();
      }
      current += ch;
    }
    out.push(current);
    return out;
  }
  function row(label: string, value = "", heading = false) {
    const size = heading ? 12 : 10;
    const left = wrap(label, value ? 315 : 505, size, heading),
      right = wrap(value, 180, size, true);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      if (y > 762) start();
      if (left[i]) draw(left[i], 42, y, size, heading, heading ? green : ink);
      if (right[i])
        draw(right[i], 553, y, size, true, heading ? green : ink, true);
      y += 16;
    }
    y += 6;
  }
  try {
    if (!/^[a-zA-Z0-9_-]{1,60}$/.test(data.reference))
      throw new BadRequestException("Invalid reference for delivery.");
    start();
    row(data.issuer, "", true);
    row(data.party);
    for (const detail of data.details) row(detail);
    y += 8;
    for (const item of data.rows) row(item.label, item.value);
    y += 8;
    row("Total", data.total, true);
    return Buffer.from(await doc.save());
  } catch (err) {
    if (err instanceof BadRequestException) throw err;
    throw new BadRequestException(
      "This copy cannot be rendered safely with the available font. Use the browser print view for multilingual text.",
    );
  }
}
