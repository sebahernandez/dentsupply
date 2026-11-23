# 01-search

## Purpose
Búsqueda de insumos odontológicos: prueba anónima de dos búsquedas, búsqueda autenticada con historial privado y clasificación EXACT/POSSIBLE/ALTERNATIVE.

## Requirements

### Requirement: HU-001 Prueba anónima
El sistema SHALL permitir a un visitante anónimo exactamente dos búsquedas válidas, una sola vez y sin renovación, SHALL bloquear la tercera y SHALL consumir el cupo de forma atómica.

#### Scenario: Primera y segunda búsqueda
- **GIVEN** un visitante anónimo sin búsquedas consumidas
- **WHEN** realiza una búsqueda válida
- **THEN** obtiene resultados y su cupo restante baja de 2 a 1, y luego de 1 a 0
- **AND** la respuesta informa el cupo restante

#### Scenario: Tercera búsqueda bloqueada
- **GIVEN** un visitante anónimo con el cupo agotado
- **WHEN** intenta otra búsqueda
- **THEN** no se ejecuta la búsqueda y se le invita a registrarse
- **AND** la consulta queda pendiente para HU-002

#### Scenario: Sin renovación
- **GIVEN** un visitante anónimo con el cupo agotado hace más de 30 días
- **WHEN** intenta buscar
- **THEN** sigue bloqueado: el cupo no se renueva

#### Scenario: Qué cuenta como búsqueda válida
- **GIVEN** un visitante anónimo con cupo disponible
- **WHEN** envía una consulta de menos de 2 caracteres útiles, la búsqueda falla por un error del sistema, o la búsqueda no devuelve ningún resultado
- **THEN** el cupo no se consume

#### Scenario: Repetir o paginar no consume
- **GIVEN** un visitante anónimo que ya consumió cupo con una consulta
- **WHEN** pide otra página de esa misma consulta o la repite
- **THEN** obtiene los resultados sin consumir cupo adicional

#### Scenario: Consumo atómico
- **GIVEN** un visitante anónimo con 1 búsqueda restante
- **WHEN** envía varias búsquedas válidas distintas al mismo tiempo
- **THEN** exactamente una se ejecuta y las demás quedan bloqueadas

#### Scenario: Borrar cookies
- **GIVEN** una red que ya alcanzó el tope de 10 búsquedas anónimas válidas en las últimas 24 horas
- **WHEN** un visitante sin cookie, o con una cookie nueva, intenta buscar desde esa red
- **THEN** la búsqueda se bloquea igual que una tercera búsqueda

#### Scenario: Cookie manipulada
- **GIVEN** una cookie de visitante con firma inválida
- **WHEN** se usa en una búsqueda
- **THEN** se trata como un visitante nuevo, sujeto al tope por red

#### Scenario: Usuario autenticado
- **GIVEN** un profesional con sesión activa
- **WHEN** busca
- **THEN** no se le aplica el cupo anónimo

#### Scenario: IP no almacenada en claro
- **GIVEN** cualquier búsqueda anónima
- **WHEN** se registra el consumo
- **THEN** la IP se guarda solo como hash con secreto, nunca en claro, y se elimina a los 30 días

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
