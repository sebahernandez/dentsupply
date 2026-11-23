# Especificación 02-identity
Cobertura: 9 historias

## HU-007 — Registro local
**Requisito:** Registrar nombre, email, especialidad odontológica y contraseña segura con verificación de correo.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «registro local», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-008 — Google OIDC
**Requisito:** Autenticar con OIDC validado sin fusionar cuentas inseguramente.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «google oidc», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-009 — Sesiones
**Requisito:** Crear, expirar y revocar sesiones; protección CSRF según mecanismo.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «sesiones», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-010 — Recuperación
**Requisito:** Restablecer contraseña mediante token de un uso, caducidad y respuesta no enumerativa.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «recuperación», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-011 — Perfil
**Requisito:** Permitir editar nombre/especialidad odontológica; cambios de email requieren verificación.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «perfil», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-012 — Crear clínica
**Requisito:** Crear organización y asignar administrador sin transferir propiedad de recursos privados.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «crear clínica», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-013 — Invitaciones
**Requisito:** Invitar por correo con token caducable; aceptar no concede acceso a datos privados.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «invitaciones», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-014 — Multimembresía
**Requisito:** Pertenecer a varias clínicas; revocación elimina permisos de clínica pero no datos personales.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «multimembresía», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

## HU-015 — Privacidad
**Requisito:** Búsquedas, documentos, listas y RFQ son privados incluso ante administradores de clínicas; panel de clínica solo miembros e invitaciones, sin métricas de actividad.

**Escenarios de aceptación:**
- **DADO** un actor autorizado y datos válidos, **CUANDO** realiza «privacidad», **ENTONCES** el sistema cumple el requisito y persiste un resultado trazable.
- **DADO** un actor sin permisos o recurso ajeno, **CUANDO** intenta la operación, **ENTONCES** el backend deniega el acceso sin revelar datos.
- **DADO** datos incompletos o dependencia fallida, **CUANDO** se procesa la operación, **ENTONCES** informa el estado real sin inventar información.
**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.
