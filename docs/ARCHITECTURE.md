# Arquitectura propuesta
- Monorepo pnpm/Turborepo; apps/web Next.js React TypeScript Tailwind shadcn; apps/api NestJS REST/OpenAPI; apps/worker BullMQ.
- PostgreSQL/Prisma, Redis, almacenamiento privado S3-compatible, proveedor multimodal detrás de adaptador.
- Docker Compose local primero. Hosting y pasarela por definir.
- Módulos: auth, organizations, supplier, subscription, catalog, search, ingestion, matching, comparison, rfq, admin, audit.
- Autorización por propietario y tenant en API; transacciones para contador anónimo; colas idempotentes; logs estructurados sin secretos.
- Conectores autorizados y crawlers con protección SSRF, límites, verificación de fuentes, condiciones de uso.
- Tests unitarios/integración/E2E (Vitest/Jest, Playwright); CI lint/typecheck/migrations.
