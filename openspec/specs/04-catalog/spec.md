# 04-catalog

## Purpose
Catálogo canónico de productos y variantes odontológicas: normalización, matching con evidencia y revisión auditable de asociaciones.

## Requirements

### Requirement: HU-024 Publicaciones
El sistema SHALL importar publicaciones de proveedores preservando proveedor, fuente, identificador externo, SKU, URL, contenido original y estado, sin duplicarlas al reimportar.

#### Scenario: Importación de una publicación nueva
- **GIVEN** una fuente autorizada de un proveedor
- **WHEN** se importa una publicación que no existía
- **THEN** se guarda con proveedor, fuente, identificador externo, SKU, URL, título, marca, fecha de importación y el contenido original completo tal como llegó
- **AND** queda en estado ACTIVE

#### Scenario: Reimportación idempotente
- **GIVEN** una publicación ya importada desde una fuente
- **WHEN** se vuelve a importar con el mismo identificador externo
- **THEN** se actualiza la misma publicación y no se crea un duplicado

#### Scenario: Original inmutable con historial
- **GIVEN** una publicación cuyo contenido cambió en la fuente
- **WHEN** se reimporta
- **THEN** se guarda una nueva versión del contenido original y las versiones anteriores se conservan sin modificaciones
- **AND** si el contenido no cambió, no se crea una versión nueva

#### Scenario: Publicación que desaparece de la fuente
- **GIVEN** una publicación activa que no aparece en una sincronización completa y exitosa
- **WHEN** termina esa sincronización
- **THEN** pasa a MISSING_AT_SOURCE sin borrarse, y deja de aparecer en búsquedas
- **AND** si reaparece en una sincronización posterior, vuelve a ACTIVE

#### Scenario: Sincronización fallida o parcial
- **GIVEN** una sincronización que falla o termina incompleta
- **WHEN** el sistema la procesa
- **THEN** ninguna publicación cambia a MISSING_AT_SOURCE por esa sincronización

#### Scenario: Proveedor suspendido o vencido
- **GIVEN** un proveedor asociado cuya suscripción venció
- **WHEN** se aplica la suspensión
- **THEN** sus publicaciones de integraciones privadas pasan a NOT_CURRENT, se conservan como históricas no vigentes y dejan de aparecer como ofertas vigentes

#### Scenario: Publicación inválida
- **GIVEN** una publicación sin título, sin identificador externo o con una URL que no es https
- **WHEN** se importa
- **THEN** se guarda en estado INVALID con el motivo y nunca aparece en búsquedas

#### Scenario: Contenido original no ejecutable
- **GIVEN** una publicación cuyo contenido original incluye HTML o scripts
- **WHEN** se muestra en la plataforma
- **THEN** se muestra sanitizado, y el original se conserva intacto solo como dato

#### Scenario: Procedencia trazable
- **GIVEN** cualquier publicación
- **WHEN** se consulta su procedencia
- **THEN** se puede ver de qué fuente y de qué sincronización vino cada versión

### Requirement: HU-025 Normalización
El sistema SHALL cumplir: Normalizar marca, unidad y presentación sin perder original ni confundir tamaños de envase.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «normalización»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-026 Canónicos
El sistema SHALL cumplir: Relacionar publicaciones a producto y variante canónicos con evidencia técnica.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «canónicos»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-027 Coincidencias
El sistema SHALL cumplir: EXACT, POSSIBLE, ALTERNATIVE; ninguna alternativa es equivalencia clínica automática.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «coincidencias»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-028 Ofertas
El sistema SHALL cumplir: Conservar precio, moneda, base de unidad, fecha, stock informado y despacho desconocido.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «ofertas»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-029 Revisión
El sistema SHALL cumplir: Permitir corregir asociaciones con auditoría y sin alterar datos originales.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «revisión»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.
