import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreateInvoiceItemDto } from './dto/create-invoice.dto';

const zero = () => new Prisma.Decimal(0);
function decimal(raw: number, scale: number) {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 999999999.99) throw new BadRequestException('Invalid invoice quantity or amount.');
  const n = new Prisma.Decimal(raw);
  if (n.decimalPlaces() > scale) throw new BadRequestException(`Use at most ${scale} decimal places.`);
  return n;
}
// Gross is rounded per line. Discount reduces revenue; explicitly entered tax
// is added to the discounted net and posted separately to sales tax payable.
export function invoiceAmounts(items: CreateInvoiceItemDto[]) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) throw new BadRequestException('Enter 1 to 100 invoice lines.');
  const rows = items.map(item => {
    if (!item || typeof item.description !== 'string' || !item.description.trim() || item.description.length > 500) throw new BadRequestException('Enter an item description (up to 500 characters).');
    const quantity = decimal(item.quantity, 4), rate = decimal(item.unitPrice, 2);
    if (!quantity.gt(0)) throw new BadRequestException('Invoice quantity must be positive.');
    const gross = quantity.mul(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const discount = decimal(item.discountAmount ?? 0, 2), tax = decimal(item.taxAmount ?? 0, 2);
    if (discount.gt(gross)) throw new BadRequestException('Discount cannot exceed the line gross amount.');
    const net = gross.minus(discount);
    if (net.eq(0) && tax.gt(0)) throw new BadRequestException('A zero net line cannot include sales tax in this workflow.');
    if(item.taxCategory!=null||item.taxRate!=null){
      const category=item.taxCategory||'',pct=decimal(item.taxRate??0,4);
      const zeroTax=['Zero rated','Exempt'].includes(category);
      if(!['Standard','Reduced','Provincial','Other','Zero rated','Exempt'].includes(category)||pct.gt(100)||pct.eq(0)!==zeroTax||!net.mul(pct).div(100).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP).eq(tax))throw new BadRequestException('Review the category, rate and tax after discount.');
      const description=item.description.trim()+' ['+category+' '+pct.toString()+'%]';
      if(description.length>500)throw new BadRequestException('Leave space for the tax category in the line description.');
      item={...item,description};
    }
    return { item, quantity, rate, gross, discount, tax, net };
  });
  const subtotal = rows.reduce((s,r)=>s.plus(r.gross),zero());
  const discount = rows.reduce((s,r)=>s.plus(r.discount),zero());
  const tax = rows.reduce((s,r)=>s.plus(r.tax),zero());
  const total = subtotal.minus(discount).plus(tax);
  if (!total.gt(0) || subtotal.gt('999999999999.99') || total.gt('999999999999.99')) throw new BadRequestException('Invoice total must be positive and within the supported amount limit.');
  return { rows, subtotal, discount, tax, total };
}
