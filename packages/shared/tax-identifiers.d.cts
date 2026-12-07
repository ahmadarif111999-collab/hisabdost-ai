export type TaxIdentifiers = { ntn?: unknown; strn?: unknown; isSalesTaxRegistered?: boolean | null; entityType?: string | null };
export type TaxIdentifierErrors = Partial<Record<'ntn' | 'strn' | 'isSalesTaxRegistered', string>>;
export function cleanTaxIdentifier(value: unknown): string | null;
export function taxIdentifierErrors(current: TaxIdentifiers, previous?: TaxIdentifiers): TaxIdentifierErrors;
