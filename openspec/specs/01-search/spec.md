# Especificación 01-search
Cobertura: 6 historias

## HU-001 — Prueba anónima
**Requisito:** Permitir exactamente dos búsquedas válidas por visitante anónimo una sola vez; tercera bloqueada; consumo atómico.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «prueba anónima», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-002 — Continuidad tras registro
**Requisito:** Conservar consulta pendiente temporalmente y permitir ejecutarla después de autenticación confirmada.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «continuidad tras registro», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-003 — Búsqueda autenticada
**Requisito:** Buscar por nombre, marca, código y atributos; paginar; historial privado.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «búsqueda autenticada», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-004 — Clasificación visible
**Requisito:** Mostrar EXACT, POSSIBLE y ALTERNATIVE con evidencia, diferencias y vigencia.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «clasificación visible», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-005 — Contacto comercial
**Requisito:** Mostrar canales disponibles y abrir enlaces solo por acción del usuario; no afirmar envío.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «contacto comercial», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-006 — Errores y trazabilidad
**Requisito:** Mostrar cobertura parcial y fallas sin inventar precios, stock o resultados.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «errores y trazabilidad», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.
