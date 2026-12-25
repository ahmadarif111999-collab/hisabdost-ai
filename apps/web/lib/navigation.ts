// These are search synonyms, never new destinations. Only return menu items
// supplied by the currently authorized workspace.
export type Destination = { label: string; href: string; section?: string };
const synonyms: Record<string, string[]> = {
  "/invoices": ["invoice register", "sales register", "invoice list", "sales invoices", "invoice", "sales history", "bikri"],
  "/invoices/new": ["new invoice", "create invoice", "make invoice", "invoice banao"],
  "/purchases": ["purchase register", "supplier bills", "purchase invoices", "purchase invoice register", "khareed"],
  "/purchases/new": ["new purchase invoice", "enter supplier bill"],
  "/expenses": ["expenses", "expense list", "kharchay"],
  "/customers": ["customer list", "customer directory", "debtors"],
  "/vendors": ["suppliers", "vendor list", "creditors"],
  "/journal-voucher": ["jv", "new journal", "journal voucher"],
  "/journals": ["journal register", "journal entries", "voucher history"],
  "/treasury-voucher": ["bpv", "brv", "cpv", "crv", "bank payment voucher", "bank receipt voucher", "cash payment voucher", "cash receipt voucher", "contra"],
  "/accounts": ["coa", "account heads", "chart of accounts"],
  "/cost-centres": ["cc", "cost centers", "cost centre list"],
  "/ledgers": ["general ledger", "gl", "khata"],
  "/intelligence": ["financial intelligence", "explain profit", "profit change", "reconciliation", "month end review", "audit checklist", "financial analysis"],
  "/financial-statements": ["balance sheet", "income statement", "profit and loss", "cash flow"],
  "/reports/receivables": ["receivables", "customer ageing", "customer aging"],
  "/reports/payables": ["payables", "vendor ageing", "supplier aging"],
  "/documents": ["files", "attachments", "receipts"],
  "/periods": ["financial year", "fiscal year", "periods"],
  "/onboarding": ["add client", "new company"],
  "/accountant": ["access rights", "manage users", "invite users", "add partner"],
};
const filler = /^(please|where|can|i|do|how|to|find|open|take|me|the|is|my|show|go|page|a|want|see|view|looking|for|are|ka|ki|ke|kahan|kidhar|hai|hain|dikhao|mujhe|chahiye|khol|milay|ga)$/;

// Allow one missing, extra or changed letter in longer words.
function similar(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (a[i] === b[i]) i++;
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
}

export function findPages(routes: Destination[], term: string) {
  if (!term) return routes;
  const tokens = term.toLowerCase().match(/[a-z0-9]+/g)?.filter(w => !filler.test(w)) || [];
  if (!tokens.length) return [];
  function rank(label: string) {
    const words = label.toLowerCase().match(/[a-z0-9]+/g) || [];
    if (words.join(" ") === tokens.join(" ")) return 100;
    if (tokens.length === words.length && tokens.every((w, i) => similar(w, words[i]))) return 90;
    if (label.toLowerCase().includes(term)) return 75;
    if (tokens.every(w => words.some(v => v.startsWith(w) || similar(w, v)))) return 60;
    return 0;
  }
  return routes.map(route => ({
    route,
    score: Math.max(rank(route.label), ...(synonyms[route.href] || []).map(rank)),
  })).filter(item => item.score > 0).sort((a, b) => b.score - a.score).map(item => item.route);
}
