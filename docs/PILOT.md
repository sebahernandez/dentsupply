# Piloto odontológico (tarea 12)

Guía para preparar, ejecutar y documentar el piloto del MVP. El piloto lo ejecutan personas reales (profesionales odontológicos, proveedores y staff de DentSupply); este documento no reemplaza esa ejecución ni sus resultados.

Regla del piloto: solo se usan datos reales de proveedores y profesionales participantes. No se cargan precios, stock ni despachos inventados (AGENTS.md).

## 1. Decisiones abiertas antes de empezar

Tomadas de `docs/DECISIONS.md` (sección «Abiertas»). Las marcadas como bloqueantes deben cerrarse antes de usar datos reales.

| Decisión abierta | ¿Bloquea el piloto? | Motivo |
| --- | --- | --- |
| Proveedores del piloto, sus canales de contacto y fuentes públicas concretas | Sí | Sin proveedores no hay ofertas; cada fuente pública necesita evidencia de permiso (HU-030). |
| Infraestructura final, respaldos, regulación y revisión legal | Sí | El piloto guarda documentos privados de profesionales y credenciales cifradas de tiendas. |
| Presupuesto y plazos de retención | Sí | Hoy los documentos y la auditoría se conservan sin límite. |
| Límite de solicitudes por IP y rate limiting de autenticación | Riesgo | No implementados (README, Identity). Aceptable solo con acceso restringido al piloto. |
| Impuestos, divisas y despacho | No | Se muestran tal como los declara la fuente; despacho «por confirmar». |
| Precio y pasarela de suscripciones | No | En el piloto un PLATFORM_ADMIN registra los períodos a mano (HU-040). |
| Valor de la clínica y eliminación de clínicas | No | No afectan los flujos principales. |

## 2. Preparar el entorno

Local (para ensayo interno):

```bash
cp .env.example .env              # completar secretos: BETTER_AUTH_SECRET, CREDENTIALS_ENCRYPTION_KEY, S3_*
docker compose up -d --wait       # Postgres, Redis, Mailpit, RustFS
pnpm install
pnpm db:deploy
pnpm --filter @dentsupply/catalog cli load-brands
pnpm --filter @dentsupply/catalog cli load-canonical
pnpm build && pnpm dev            # web :3000, api :3001, worker
```

Para el piloto con usuarios externos, además:

- Dominio https para web y API (`WEB_ORIGIN`, `BETTER_AUTH_URL`, `API_PUBLIC_URL`).
- SMTP real (`SMTP_*`, `MAIL_FROM`); Mailpit es solo local.
- Secretos generados para el entorno (`openssl rand -base64 48` y `openssl rand -base64 32`), fuera del repositorio y de la base de datos.
- Bucket S3 privado y respaldos de Postgres (pendiente de la decisión de infraestructura).
- Google OAuth opcional (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).

## 3. Alta de actores

1. **Staff de DentSupply**: se registra en la web y recibe su rol desde el servidor:
   `pnpm --filter @dentsupply/catalog cli grant-role --email <email> --role PLATFORM_ADMIN` (o `CATALOG_REVIEWER`).
2. **Proveedor asociado**:
   1. Crea una cuenta SUPPLIER y envía la solicitud (HU-038).
   2. Un PLATFORM_ADMIN la aprueba en `/platform` (HU-039).
   3. El PLATFORM_ADMIN registra el período de suscripción (HU-040).
   4. Shopify: el PLATFORM_ADMIN registra el client id y secret de la app custom del proveedor; el OWNER conecta la tienda (HU-031, ver `packages/integrations/README.md`). WooCommerce: el OWNER conecta con permiso de solo lectura (HU-032).
   5. El OWNER invita a sus miembros con rol MANAGER o VIEWER (HU-041).
3. **Proveedor externo con fuente pública**: un PLATFORM_ADMIN registra la fuente, adjunta la evidencia de permiso (términos de uso y robots.txt) y la activa (HU-030, HU-033).
4. **Profesionales**: crean su cuenta PROFESSIONAL con especialidad; opcionalmente se agrupan en una clínica (HU-007 a HU-015).
5. **Catálogo canónico**: el staff mantiene `data/catalog/canonical.json` y revisa coincidencias en `/catalog-review` (HU-024 a HU-029).

## 4. Guion de validación

Cada participante ejecuta los flujos con sus datos reales. Registrar cada hallazgo en la sección 6.

| Flujo | Qué observar | HU |
| --- | --- | --- |
| Búsqueda individual (anónima y con cuenta) | Relevancia, nivel EXACT/POSSIBLE/ALTERNATIVE, fuente y fecha visibles, precios y stock sin inventar | HU-001 a HU-006 |
| Carga de lista (XLSX, CSV, PDF, imagen, texto) | Ítems extraídos correctamente, ambigüedades bien marcadas, tiempo de procesamiento | HU-016 a HU-023 |
| Comparación dual | Que ambas estrategias sean comprensibles; aprobaciones de alternativas y elección de variantes | HU-043 a HU-047 |
| Borradores RFQ y envío manual | Texto útil para el proveedor; WhatsApp y correo se abren sin envío automático | HU-048 a HU-050 |
| Panel de proveedor | Catálogo propio, salud de integraciones, sincronizaciones, analítica agregada | HU-051 a HU-055 |
| Administración | Solicitudes, fuentes, suscripciones y auditoría | HU-056 a HU-059 |
| Privacidad | Ningún proveedor, administrador de clínica ni staff ve datos privados de un profesional | HU-060 |

## 5. Métricas propuestas

Propuesta para validar con el equipo antes del piloto; no hay metas aprobadas. Se calculan a partir de la base de datos y la auditoría, sin exponer datos privados fuera del equipo del piloto.

- Porcentaje de ítems de listas extraídos sin corrección manual.
- Tiempo desde la carga de una lista hasta el primer borrador RFQ.
- Porcentaje de ítems con al menos una oferta EXACT vigente.
- Porcentaje de ofertas con precio desactualizado (más de 72 horas) al momento de comparar.
- Coincidencias reportadas como incorrectas por profesionales y tiempo de corrección por el staff.
- Sincronizaciones fallidas o parciales por fuente y semana.
- Borradores RFQ abiertos por WhatsApp o correo, por profesional (conteo agregado).
- Percepción de utilidad de cada participante (entrevista breve al cierre).

## 6. Registro de resultados

| Fecha | Participante (rol) | Flujo | Resultado esperado | Resultado observado | Severidad | Acción |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

## 7. Cierre

- Criterios de éxito y de salida del piloto: por definir con el equipo junto con las métricas de la sección 5.
- Al cerrar, registrar las conclusiones y las nuevas decisiones en `docs/DECISIONS.md` y marcar la tarea 12 en `openspec/changes/mvp-v1/tasks.md`.
