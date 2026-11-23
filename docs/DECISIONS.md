# Decisiones aprobadas
- Dos búsquedas anónimas válidas, una vez; mejor esfuerzo antifraude.
- Privacidad individual en clínicas; administradores ven miembros e invitaciones, no actividad.
- En listas de 30 ítems con 3 ambiguos, mostrar los 30 y permitir corregir los 3; confirmación final de lista completa.
- Ninguna alternativa es intercambiable automáticamente.
- Asociados de pago con aprobación; externos indexados cuando esté permitido; neutralidad de matching.
- Vencimiento suspende panel/integraciones; históricos no vigentes; indexación pública separada permitida.
- Dos estrategias de comparación simultáneas.
- Precio desconocido: mostrar “Precio por consultar”, incluir en RFQ, excluir de subtotal numérico y advertir total incompleto.
- Analítica de proveedores solo agregada y con umbral mínimo de privacidad.
- (23-11-2026) Producto renombrado a DentSupply y dedicado solo al área odontológica; mismas funciones que la v1. Reemplaza el alcance multi-especialidad de MedSupply AI.
- (23-11-2026) Base de datos PostgreSQL propia, local con Docker Compose, gestionada con Prisma.
- (23-11-2026) Identidad con Better Auth sobre la misma base PostgreSQL (adaptador Prisma): email/contraseña con verificación, recuperación con token de un uso, OIDC, CSRF y sesiones en base de datos con revocación inmediata. Integración NestJS vía @thallesp/nestjs-better-auth. Better Auth solo autentica: roles, clínicas, invitaciones y autorización por propietario y tenant se modelan en el dominio propio de la API, sin el plugin de organizaciones. Reemplaza la elección previa de Supabase Auth.
- (23-11-2026) HU-007: contraseña de 12 a 128 caracteres sin reglas de composición (NIST 800-63B); enlace de verificación de un uso con vigencia de 24 horas; catálogo de especialidades: Odontología general, Ortodoncia, Endodoncia, Periodoncia, Implantología, Rehabilitación oral, Odontopediatría, Cirugía maxilofacial, Radiología oral, Otra. Límite de registros por IP y verificación de contraseñas filtradas quedan abiertos.
# Abiertas
- Precio y pasarela de suscripciones, gracia y reactivación.
- Límites de carga, modelo IA, presupuesto y retención.
- Dominios y permisos concretos de fuentes públicas; proveedores piloto.
- Umbrales de matching y privacidad estadística; impuestos, divisas y despacho.
- Infraestructura final, respaldos, regulación y revisión legal.
