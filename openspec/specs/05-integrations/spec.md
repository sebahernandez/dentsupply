# Especificación 05-integrations
Cobertura: 13 historias

## HU-030 — Fuentes
**Requisito:** Registrar fuente, dominio, tipo, estado y política de sincronización.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «fuentes», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-031 — Shopify
**Requisito:** Conectar mediante autorización oficial, scopes mínimos y webhooks verificados.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «shopify», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-032 — WooCommerce
**Requisito:** Usar API autorizada con credenciales cifradas y sincronización idempotente.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «woocommerce», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-033 — Indexación pública
**Requisito:** Indexar solo fuentes públicas permitidas, sin evadir controles, con URL y fecha.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «indexación pública», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-034 — Precios
**Requisito:** Guardar fecha de verificación, moneda, impuestos conocidos e historial.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «precios», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-035 — Stock
**Requisito:** Distinguir confirmado, informado, desconocido y desactualizado.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «stock», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-036 — Sincronización
**Requisito:** Trabajos asíncronos, reintentos, resultados parciales y errores auditables.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «sincronización», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-037 — Procedencia
**Requisito:** Preservar atributos originales y origen antes de normalizar.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «procedencia», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-038 — Solicitud de proveedor
**Requisito:** Recibir solicitud comercial PENDING sin activar privilegios.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «solicitud de proveedor», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-039 — Aprobación
**Requisito:** Solo administrador aprueba/rechaza con auditoría; no implica pago.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «aprobación», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-040 — Suscripción
**Requisito:** Activación por suscripción válida; vencida suspende panel e integraciones privadas; ofertas históricas no vigentes.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «suscripción», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-041 — Roles proveedor
**Requisito:** OWNER, MANAGER y VIEWER aislados por empresa; revocación de credenciales.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «roles proveedor», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-042 — Neutralidad
**Requisito:** Pago no altera matching ni ranking objetivo; fuentes públicas permitidas siguen independientes.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «neutralidad», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.
