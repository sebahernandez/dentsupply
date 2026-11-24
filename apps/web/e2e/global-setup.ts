import { seedCatalog } from './support/catalog';

// Runs once, after the API (which applies the migrations) is up and before any
// test: the catalog tests need the same fictitious publications every run.
export default async function globalSetup(): Promise<void> {
  await seedCatalog();
}
