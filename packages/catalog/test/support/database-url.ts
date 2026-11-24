// A dedicated database: the API e2e suite truncates `dentsupply` and the web
// e2e suite uses `dentsupply_web_e2e`.
export const CATALOG_E2E_DATABASE_URL =
  process.env.CATALOG_E2E_DATABASE_URL ??
  'postgresql://dentsupply:dentsupply@localhost:5432/dentsupply_catalog_e2e';
