# Especificación 04-catalog
Cobertura: 6 historias

## HU-024 — Publicaciones
**Requisito:** Importar publicaciones preservando SKU, URL, proveedor, original y estado.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «publicaciones», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-025 — Normalización
**Requisito:** Normalizar marca, unidad y presentación sin perder original ni confundir tamaños de envase.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «normalización», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-026 — Canónicos
**Requisito:** Relacionar publicaciones a producto y variante canónicos con evidencia técnica.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «canónicos», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-027 — Coincidencias
**Requisito:** EXACT, POSSIBLE, ALTERNATIVE; ninguna alternativa es equivalencia clínica automática en ninguna especialidad.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «coincidencias», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-028 — Ofertas
**Requisito:** Conservar precio, moneda, base de unidad, fecha, stock informado y despacho desconocido.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «ofertas», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-029 — Revisión
**Requisito:** Permitir corregir asociaciones con auditoría y sin alterar datos originales.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «revisión», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.
