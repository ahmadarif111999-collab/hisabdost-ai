-- Read-only format audit. No raw tax numbers or CNICs are returned.
-- Federal identifiers only; review flagged legacy values manually. Run as an authorized database operator.
WITH profiles AS (
  SELECT id AS business_id, 'Business' AS record_type, "entityType"::text AS entity_type, ntn, strn, "isSalesTaxRegistered" AS registered FROM "Business"
  UNION ALL
  SELECT "businessId", 'Customer', NULL::text, ntn, strn, "isSalesTaxRegistered" FROM "Customer"
  UNION ALL
  SELECT "businessId", 'Vendor', NULL::text, ntn, strn, "isSalesTaxRegistered" FROM "Vendor"
), cleaned AS (
  SELECT business_id, record_type, entity_type, NULLIF(regexp_replace(ntn, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') AS ntn,
    NULLIF(regexp_replace(strn, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') AS strn, registered
  FROM profiles
)
SELECT b.name AS client, c.record_type, count(*) AS profiles,
  count(*) FILTER (WHERE c.ntn IS NOT NULL AND c.ntn !~ '^[0-9]{7}(-[0-9])?$' AND
    (c.entity_type IN ('AOP','PVT_LTD') OR c.ntn !~ '^([0-9]{13}|[0-9]{5}-[0-9]{7}-[0-9])$')) AS invalid_ntn_format,
  count(*) FILTER (WHERE c.strn IS NOT NULL AND c.strn !~ '^[0-9]{13}$') AS invalid_strn_format,
  count(*) FILTER (WHERE c.registered IS TRUE AND c.strn IS NULL) AS missing_registered_strn,
  count(*) FILTER (WHERE c.registered IS FALSE AND c.strn IS NOT NULL) AS strn_with_unregistered_status
FROM cleaned c JOIN "Business" b ON b.id = c.business_id
GROUP BY b.id, b.name, c.record_type ORDER BY b.name, b.id, c.record_type;
