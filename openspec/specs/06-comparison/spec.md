# Especificación 06-comparison
Cobertura: 8 historias

## HU-043 — Comparar lista
**Requisito:** Solo lista confirmada; congelar versión y registrar propietario.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «comparar lista», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-044 — Menor costo
**Requisito:** Minimizar costo estimado conocido con unidades/envases válidos; declarar faltantes y despacho desconocido.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «menor costo», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-045 — Menos proveedores
**Requisito:** Maximizar cobertura y minimizar cantidad de proveedores; costo secundario y transparencia.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «menos proveedores», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-046 — Alternativas
**Requisito:** POSSIBLE/ALTERNATIVE requieren aprobación específica del profesional.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «alternativas», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-047 — Ajuste
**Requisito:** Permitir cambiar proveedor y recalcular cobertura y subtotales.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «ajuste», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-048 — Borradores RFQ
**Requisito:** Crear borrador editable por proveedor sin compra ni envío automático.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «borradores rfq», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-049 — WhatsApp y correo
**Requisito:** Abrir enlaces por acción del usuario; no afirmar enviado ni recibido.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «whatsapp y correo», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-050 — Historial
**Requisito:** Guardar snapshot de ofertas y resultados; acceso privado; recálculo genera nueva ejecución.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «historial», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.
