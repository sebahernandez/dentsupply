# 06-comparison

## Purpose
Comparación dual de ofertas (menor costo estimado conocido y menos proveedores) y generación de RFQ editables por proveedor sin envío automático.

## Requirements

### Requirement: HU-043 Comparar lista
El sistema SHALL comparar solo una versión confirmada de una lista propia cuya búsqueda terminó, usando los resultados guardados en esa versión, y registrar cada comparación como una ejecución inmutable con versión, titular y fecha.

#### Scenario: Comparación de una versión con búsqueda terminada
- **GIVEN** un profesional titular de una lista con una versión confirmada cuya búsqueda está en DONE
- **WHEN** compara esa versión
- **THEN** se crea una ejecución nueva asociada a la versión, al titular y a la fecha, con el resultado de ambas estrategias
- **AND** la respuesta llega en la misma solicitud, sin quedar en espera de un proceso en segundo plano

#### Scenario: Usa los resultados guardados, no el catálogo actual
- **GIVEN** una versión confirmada cuyos resultados se guardaron ayer y un catálogo que cambió desde entonces
- **WHEN** el titular la compara
- **THEN** la comparación usa exactamente las ofertas guardadas en la versión y no consulta el catálogo
- **AND** para comparar con precios actuales primero debe actualizar la búsqueda de la versión (HU-021)

#### Scenario: Búsqueda pendiente o en curso
- **GIVEN** una versión confirmada cuya búsqueda está en PENDING o RUNNING
- **WHEN** el titular intenta compararla
- **THEN** se rechaza con un conflicto que indica que la búsqueda sigue en curso y no se crea ninguna ejecución

#### Scenario: Búsqueda parcial o fallida
- **GIVEN** una versión confirmada cuya búsqueda terminó en PARTIAL o FAILED
- **WHEN** el titular la compara
- **THEN** se crea la ejecución y cada ítem sin búsqueda exitosa figura como «sin búsqueda», nunca como «sin ofertas»
- **AND** la ejecución advierte cuántos ítems quedaron sin búsqueda

#### Scenario: Precios desactualizados
- **GIVEN** una versión cuyos resultados incluyen ofertas con precio verificado hace más de 72 horas
- **WHEN** el titular la compara
- **THEN** esas ofertas participan marcadas como desactualizadas
- **AND** cada total que las incluye advierte que contiene precios desactualizados

#### Scenario: Borrador no comparable
- **GIVEN** una lista que solo tiene un borrador, o el borrador abierto de una lista con versiones
- **WHEN** el titular intenta comparar el borrador
- **THEN** se rechaza porque solo se comparan versiones confirmadas

#### Scenario: Cada comparación es una ejecución nueva
- **GIVEN** una versión que ya tiene una ejecución de comparación
- **WHEN** el titular la vuelve a comparar
- **THEN** se crea una ejecución nueva y la anterior se conserva sin cambios

#### Scenario: Solicitud repetida
- **GIVEN** una comparación de una versión en curso
- **WHEN** llega otra solicitud de comparar la misma versión del mismo titular antes de que termine
- **THEN** ambas solicitudes devuelven la misma ejecución y no se crea una segunda

#### Scenario: Recurso ajeno
- **GIVEN** una lista de otro profesional, incluso de la misma clínica y aunque quien consulta sea ADMIN
- **WHEN** intenta compararla o ver sus ejecuciones
- **THEN** recibe el mismo 404 que ante una lista inexistente, sin revelar que existe

### Requirement: HU-044 Menor costo
El sistema SHALL cumplir: Minimizar costo estimado conocido con unidades/envases válidos; declarar faltantes y despacho desconocido.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «menor costo»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-045 Menos proveedores
El sistema SHALL cumplir: Maximizar cobertura y minimizar cantidad de proveedores; costo secundario y transparencia.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «menos proveedores»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-046 Alternativas
El sistema SHALL cumplir: POSSIBLE/ALTERNATIVE requieren aprobación específica del profesional.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «alternativas»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-047 Ajuste
El sistema SHALL cumplir: Permitir cambiar proveedor y recalcular cobertura y subtotales.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «ajuste»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-048 Borradores RFQ
El sistema SHALL cumplir: Crear borrador editable por proveedor sin compra ni envío automático.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «borradores rfq»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-049 WhatsApp y correo
El sistema SHALL cumplir: Abrir enlaces por acción del usuario; no afirmar enviado ni recibido.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «whatsapp y correo»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-050 Historial
El sistema SHALL cumplir: Guardar snapshot de ofertas y resultados; acceso privado; recálculo genera nueva ejecución.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «historial»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.
