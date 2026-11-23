# 07-dashboards

## Purpose
Paneles de proveedores y administración: roles, suscripciones, estado de integraciones y analítica solo agregada con umbrales de privacidad.

## Requirements

### Requirement: HU-051 Panel proveedor
El sistema SHALL cumplir: Acceso solo asociado aprobado con suscripción válida; externos sin panel.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «panel proveedor»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-052 Roles
El sistema SHALL cumplir: OWNER administra suscripción, MANAGER integraciones, VIEWER lectura; control backend.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «roles»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-053 Catálogo propio
El sistema SHALL cumplir: Ver productos, errores, estado y última sincronización.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «catálogo propio»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-054 Integraciones
El sistema SHALL cumplir: Ver salud, reconectar y desconectar sin exponer secretos.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «integraciones»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-055 Analítica agregada
El sistema SHALL cumplir: Ver apariciones de productos solo agregadas con umbrales de privacidad; nunca identidad ni consultas individuales.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «analítica agregada»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-056 Vencimiento
El sistema SHALL cumplir: Suspender funciones privadas y sincronización; históricos no vigentes; fuente pública independiente si permitida.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «vencimiento»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-057 Solicitudes
El sistema SHALL cumplir: Administrador revisa, aprueba o rechaza proveedores con auditoría.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «solicitudes»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-058 Fuentes
El sistema SHALL cumplir: Administrador suspende fuentes, controla permisos y sincronizaciones.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «fuentes»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-059 Auditoría
El sistema SHALL cumplir: Registrar roles, aprobaciones, suscripciones y errores sin secretos.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «auditoría»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-060 Aislamiento
El sistema SHALL cumplir: No exponer documentos, búsquedas, listas o RFQ privados a proveedores ni administradores de clínicas.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «aislamiento»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.
