# 01-search

## Purpose
Búsqueda de insumos odontológicos: prueba anónima de dos búsquedas, búsqueda autenticada con historial privado y clasificación EXACT/POSSIBLE/ALTERNATIVE.

## Requirements

### Requirement: HU-001 Prueba anónima
El sistema SHALL cumplir: Permitir exactamente dos búsquedas válidas por visitante anónimo una sola vez; tercera bloqueada; consumo atómico.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «prueba anónima»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-002 Continuidad tras registro
El sistema SHALL cumplir: Conservar consulta pendiente temporalmente y permitir ejecutarla después de autenticación confirmada.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «continuidad tras registro»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-003 Búsqueda autenticada
El sistema SHALL cumplir: Buscar por nombre, marca, código y atributos; paginar; historial privado.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «búsqueda autenticada»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-004 Clasificación visible
El sistema SHALL cumplir: Mostrar EXACT, POSSIBLE y ALTERNATIVE con evidencia, diferencias y vigencia.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «clasificación visible»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-005 Contacto comercial
El sistema SHALL cumplir: Mostrar canales disponibles y abrir enlaces solo por acción del usuario; no afirmar envío.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «contacto comercial»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-006 Errores y trazabilidad
El sistema SHALL cumplir: Mostrar cobertura parcial y fallas sin inventar precios, stock o resultados.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «errores y trazabilidad»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.
