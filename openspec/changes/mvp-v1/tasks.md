# Plan de tareas
- [x] 01. Validar formato OpenSpec con CLI y decisiones bloqueantes (decisiones de fases 06–10 se cierran al iniciar cada fase)
- [x] 02. Inicializar pnpm/Turborepo, Next.js, NestJS, workers y Docker Compose
- [x] 03. Configurar CI, linters, tests, Prisma y observabilidad
- [x] 04. Implementar identidad, organizaciones, sesiones y permisos (HU-007–015)
- [x] 06. Implementar catálogo canónico y revisión de matches (HU-024–029), con la entidad mínima de proveedor que requieren las publicaciones
- [x] 05. Implementar búsqueda, límite anónimo atómico e historial (HU-001–006). Se implementa después de la 06 porque busca sobre el catálogo canónico y su clasificación; los canales de contacto de HU-005 dependen de los datos de proveedor de la 07
- [x] 07. Implementar proveedores, Shopify/WooCommerce y fuentes públicas permitidas (HU-030–042)
- [x] 08. Implementar carga privada, extracción, edición y confirmación (HU-016–023)
  - [x] 08a. Backend y worker: carga, procesamiento, lectores deterministas, OCR local, ambigüedades, edición, confirmación, historial y errores
  - [x] 08b. Pantallas web de carga, revisión, edición, confirmación e historial
- [x] 09. Implementar comparación dual y RFQ editable (HU-043–050)
  - [x] 09a. Backend: comparación con ambas estrategias, aprobaciones, selección, borradores RFQ, enlaces e historial
  - [x] 09b. Pantallas web de comparación, aprobaciones, selección, borradores RFQ e historial
- [ ] 10. Implementar paneles, roles, suscripciones y agregación privada (HU-051–060)
  - [x] 10a. Backend y worker: resumen del panel, catálogo propio, salud y reconexión de integraciones, sincronización manual, analítica agregada con umbral, revocación e historial de fuentes, lectura e inmutabilidad de auditoría y casos de aislamiento
  - [ ] 10b. Pantallas web del panel, catálogo propio, integraciones, analítica, auditoría y fuentes de plataforma
- [ ] 11. Completar pruebas E2E de aislamiento, SSRF, concurrencia, fallos y frescura
- [ ] 12. Ejecutar piloto odontológico y validar resultados

> Orden de ejecución (23-11-2026): la 06 se implementa antes que la 05. Se conserva la numeración original para no romper referencias.
