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
El sistema SHALL elegir para cada ítem la oferta elegible de menor costo total conocido para la cantidad pedida, calculado en envases enteros, declarando los ítems sin ganador con su motivo y sin sumar despacho ni aplicar impuestos.

#### Scenario: Elige la oferta de menor costo total
- **GIVEN** un ítem que pide 2 cajas y dos ofertas EXACT de caja en CLP, una a 10.000 y otra a 9.500
- **WHEN** se calcula la estrategia de menor costo
- **THEN** gana la de 9.500 con un costo de 19.000 para ese ítem y el subtotal del proveedor lo incluye

#### Scenario: Redondeo a envases enteros
- **GIVEN** un ítem que pide 30 unidades y una oferta de cajas de 25 unidades a 8.000
- **WHEN** se calcula su costo
- **THEN** se necesitan 2 cajas, el costo es 16.000 y se muestra un sobrante de 20 unidades

#### Scenario: El sobrante también se paga
- **GIVEN** un ítem que pide 30 unidades, una oferta de cajas de 25 a 8.000 y otra de cajas de 50 a 14.000
- **WHEN** se calcula la estrategia
- **THEN** gana la caja de 50 con costo 14.000, porque las dos cajas de 25 cuestan 16.000

#### Scenario: Solo ofertas elegibles
- **GIVEN** un ítem con una oferta EXACT a 10.000 y una POSSIBLE no aprobada a 7.000
- **WHEN** se calcula la estrategia
- **THEN** gana la EXACT y la POSSIBLE no participa hasta que el profesional la apruebe (HU-046)

#### Scenario: Unidad no comparable
- **GIVEN** un ítem que pide unidades y una oferta por caja sin unidades por envase conocidas
- **WHEN** se calcula su costo
- **THEN** el costo no es calculable, la oferta se muestra sin entrar al subtotal y, si no hay otra elegible, el ítem figura con el motivo «unidad no comparable»

#### Scenario: Precio por consultar
- **GIVEN** un ítem cuyas únicas ofertas elegibles tienen precio ausente, cero o negativo
- **WHEN** se calcula la estrategia
- **THEN** el ítem figura con «precio por consultar», queda fuera del subtotal y el total advierte que está incompleto

#### Scenario: Ítems sin ganador
- **GIVEN** ítems sin resultados, sin búsqueda o solo con alternativas no aprobadas
- **WHEN** se calcula la estrategia
- **THEN** cada uno figura sin ganador con su motivo y el total indica cuántos ítems faltan

#### Scenario: Otra moneda
- **GIVEN** un ítem con una oferta en CLP y otra en USD más barata en su moneda
- **WHEN** se calcula la estrategia
- **THEN** la oferta en USD se muestra como «otra moneda, no comparada», no compite ni entra al total, y gana la oferta en CLP

#### Scenario: Mezcla de IVA
- **GIVEN** ofertas ganadoras con IVA incluido, sin IVA y con IVA desconocido
- **WHEN** se muestra el resultado
- **THEN** cada línea indica su condición de IVA, no se aplica ninguna tasa y el total advierte que mezcla precios con y sin IVA

#### Scenario: Desempate determinista
- **GIVEN** dos ofertas elegibles con el mismo costo total
- **WHEN** se calcula la estrategia
- **THEN** gana la verificada más recientemente; si empatan, la de stock confirmado; si siguen empatadas, la del proveedor primero en orden alfabético, y el resultado es el mismo en cada ejecución

#### Scenario: Despacho no sumado
- **GIVEN** un resultado con ofertas de tres proveedores
- **WHEN** se muestra el resultado
- **THEN** ningún subtotal ni total suma despacho y cada proveedor muestra «despacho por confirmar con el proveedor»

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
