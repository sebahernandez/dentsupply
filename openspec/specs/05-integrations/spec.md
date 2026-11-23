# 05-integrations

## Purpose
Proveedores asociados y externos: solicitud y aprobación, suscripción, integraciones Shopify/WooCommerce autorizadas y fuentes públicas permitidas.

## Requirements

### Requirement: HU-030 Fuentes
El sistema SHALL cumplir: Registrar fuente, dominio, tipo, estado y política de sincronización.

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

### Requirement: HU-031 Shopify
El sistema SHALL cumplir: Conectar mediante autorización oficial, scopes mínimos y webhooks verificados.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «shopify»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-032 WooCommerce
El sistema SHALL cumplir: Usar API autorizada con credenciales cifradas y sincronización idempotente.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «woocommerce»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-033 Indexación pública
El sistema SHALL cumplir: Indexar solo fuentes públicas permitidas, sin evadir controles, con URL y fecha.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «indexación pública»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-034 Precios
El sistema SHALL cumplir: Guardar fecha de verificación, moneda, impuestos conocidos e historial.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «precios»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-035 Stock
El sistema SHALL cumplir: Distinguir confirmado, informado, desconocido y desactualizado.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «stock»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-036 Sincronización
El sistema SHALL cumplir: Trabajos asíncronos, reintentos, resultados parciales y errores auditables.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «sincronización»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-037 Procedencia
El sistema SHALL cumplir: Preservar atributos originales y origen antes de normalizar.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «procedencia»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-038 Solicitud de proveedor
El sistema SHALL cumplir: Recibir solicitud comercial PENDING sin activar privilegios.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «solicitud de proveedor»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-039 Aprobación
El sistema SHALL cumplir: Solo administrador aprueba/rechaza con auditoría; no implica pago.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «aprobación»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-040 Suscripción
El sistema SHALL cumplir: Activación por suscripción válida; vencida suspende panel e integraciones privadas; ofertas históricas no vigentes.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «suscripción»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-041 Roles proveedor
El sistema SHALL cumplir: OWNER, MANAGER y VIEWER aislados por empresa; revocación de credenciales.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «roles proveedor»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-042 Neutralidad
El sistema SHALL cumplir: Pago no altera matching ni ranking objetivo; fuentes públicas permitidas siguen independientes.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «neutralidad»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.
