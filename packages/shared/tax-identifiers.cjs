'use strict';
// Federal Pakistan registration formats only. Format validation is not FBR verification.
const NTN = /^(?:[0-9]{7}|[0-9]{7}-[0-9])$/;
const CNIC = /^(?:[0-9]{13}|[0-9]{5}-[0-9]{7}-[0-9])$/;
const STRN = /^[0-9]{13}$/;
function cleanTaxIdentifier(value) {
  return typeof value === 'string' ? value.trim() || null : null;
}
function taxIdentifierErrors(current, previous) {
  const errors = {};
  const ntn = cleanTaxIdentifier(current.ntn), strn = cleanTaxIdentifier(current.strn);
  const ntnChanged = !previous || current.ntn !== previous.ntn || current.entityType !== previous.entityType;
  const strnChanged = !previous || current.strn !== previous.strn;
  const statusChanged = !previous || current.isSalesTaxRegistered !== previous.isSalesTaxRegistered;
  const company = current.entityType === 'AOP' || current.entityType === 'PVT_LTD';
  if (ntnChanged && current.ntn != null && typeof current.ntn !== 'string') errors.ntn = 'NTN/CNIC must be text, not a numeric value.';
  else if (ntnChanged && ntn && !(NTN.test(ntn) || (!company && CNIC.test(ntn)))) errors.ntn = company ? 'Enter a 7-digit NTN (optional hyphen and check digit).' : 'Enter a 7-digit NTN (optional hyphen and check digit) or 13-digit CNIC/NICOP.';
  if ((strnChanged || statusChanged) && current.strn != null && typeof current.strn !== 'string') errors.strn = 'STRN must be text, not a numeric value.';
  else if ((strnChanged || statusChanged) && strn && !STRN.test(strn)) errors.strn = 'Enter a 13-digit federal STRN, without spaces or dashes.';
  if (strnChanged || statusChanged) {
    if (current.isSalesTaxRegistered === true && !strn) errors.isSalesTaxRegistered = 'A federal STRN is required when marked sales tax registered.';
    if (current.isSalesTaxRegistered === false && strn) errors.isSalesTaxRegistered = 'A federal STRN cannot be entered for a party marked not registered. Review the status and identifier.';
  }
  return errors;
}
module.exports = { cleanTaxIdentifier, taxIdentifierErrors };
