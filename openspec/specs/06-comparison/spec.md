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

#### Scenario: Ítem con varias variantes sin elegir
- **GIVEN** un ítem cuya búsqueda guardada devuelve dos variantes del catálogo, por ejemplo la misma resina en tonos A2 y A3, y el profesional no eligió ninguna
- **WHEN** se calcula la estrategia
- **THEN** el ítem no participa, figura sin ganador con el motivo «elegir variante» y ninguna de sus ofertas entra al total

#### Scenario: Compiten solo las variantes elegidas
- **GIVEN** un ítem con variantes A2 de 2 g y A2 de 4 g, ambas elegidas como aceptables, y una variante A3 no elegida
- **WHEN** se calcula la estrategia
- **THEN** compiten las ofertas de las dos variantes elegidas con las reglas de envases y costo, y las de A3 no participan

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
El sistema SHALL elegir la combinación de proveedores que cubre más ítems con la menor cantidad de proveedores, usando el costo conocido solo como criterio secundario, y mostrar de forma transparente su cobertura, cantidad de proveedores, total y diferencia frente a la estrategia de menor costo.

#### Scenario: Prioriza cobertura y luego cantidad de proveedores
- **GIVEN** cinco ítems, un proveedor A con ofertas elegibles para los cinco y proveedores B y C que juntos los cubren con un total menor
- **WHEN** se calcula la estrategia de menos proveedores
- **THEN** elige solo a A, con 5 de 5 ítems cubiertos y 1 proveedor

#### Scenario: La cobertura gana sobre la cantidad de proveedores
- **GIVEN** cinco ítems, un proveedor A que cubre cuatro y proveedores B y C que juntos cubren los cinco
- **WHEN** se calcula la estrategia
- **THEN** elige B y C, porque cubrir 5 de 5 prevalece sobre usar un solo proveedor

#### Scenario: El costo desempata entre combinaciones equivalentes
- **GIVEN** dos combinaciones de dos proveedores que cubren los mismos ítems con totales conocidos de 50.000 y 46.000
- **WHEN** se calcula la estrategia
- **THEN** elige la de 46.000; si los totales empatan, la de nombres de proveedores primeros en orden alfabético

#### Scenario: Precio por consultar también cubre
- **GIVEN** un proveedor cuya única oferta elegible para un ítem tiene precio por consultar
- **WHEN** se calcula la cobertura
- **THEN** ese proveedor cubre el ítem, el ítem queda fuera del total conocido y el total advierte que está incompleto

#### Scenario: Oferta más barata dentro de los proveedores elegidos
- **GIVEN** una combinación elegida de A y B que ofrecen ambos un mismo ítem, A a 9.000 y B a 8.500 para la cantidad pedida
- **WHEN** se asignan las ofertas
- **THEN** el ítem toma la oferta de B según las reglas de HU-044

#### Scenario: Agrupa por proveedor registrado
- **GIVEN** dos ofertas de un mismo proveedor registrado provenientes de fuentes distintas
- **WHEN** se cuentan los proveedores
- **THEN** cuentan como un solo proveedor, aunque se muestren con fuentes distintas

#### Scenario: Resultado aproximado con muchos proveedores
- **GIVEN** una versión con más de 20 proveedores candidatos
- **WHEN** se calcula la estrategia
- **THEN** se usa un método aproximado y el resultado se rotula «resultado aproximado»
- **AND** con 20 proveedores candidatos o menos el resultado es la combinación óptima exacta y no lleva ese rótulo

#### Scenario: Transparencia frente a menor costo
- **GIVEN** una ejecución con ambas estrategias calculadas
- **WHEN** se muestra el resultado
- **THEN** cada estrategia muestra su cantidad de proveedores, sus ítems cubiertos sobre el total y su total conocido
- **AND** la de menos proveedores muestra la diferencia de costo frente a la de menor costo, por ejemplo «+12.400 con 3 proveedores menos»

#### Scenario: Mismas reglas que menor costo
- **GIVEN** ofertas no aprobadas, en otra moneda, con IVA mixto o con despacho por confirmar
- **WHEN** se calcula la estrategia
- **THEN** se aplican las mismas reglas de elegibilidad, moneda, IVA y despacho que en HU-044

### Requirement: HU-046 Alternativas
El sistema SHALL exigir que el profesional apruebe explícitamente cada oferta POSSIBLE, ALTERNATIVE o sin clasificar para un ítem concreto de una versión antes de que participe en una comparación, sin crear equivalencias ni afectar el catálogo ni a otros usuarios.

#### Scenario: Una oferta no aprobada no participa
- **GIVEN** un ítem con una oferta POSSIBLE sin aprobar
- **WHEN** se compara la versión
- **THEN** la oferta se muestra como disponible para aprobar, pero no participa en ninguna estrategia

#### Scenario: Aprobar una POSSIBLE
- **GIVEN** un ítem con una oferta POSSIBLE
- **WHEN** el titular la aprueba para ese ítem después de ver sus diferencias y evidencia
- **THEN** la oferta participa en las comparaciones siguientes de esa versión solo para ese ítem

#### Scenario: Aprobar una ALTERNATIVE exige confirmación adicional
- **GIVEN** un ítem con una oferta ALTERNATIVE
- **WHEN** el titular intenta aprobarla
- **THEN** se muestra el aviso de que no es equivalente y la aprobación solo se registra tras una confirmación adicional explícita

#### Scenario: Sin clasificar se trata como POSSIBLE
- **GIVEN** un ítem con una oferta sin clasificar
- **WHEN** se compara la versión
- **THEN** la oferta solo participa si el titular la aprobó, igual que una POSSIBLE

#### Scenario: La aprobación es por ítem
- **GIVEN** una misma publicación POSSIBLE que aparece en dos ítems de la versión
- **WHEN** el titular la aprueba para uno de ellos
- **THEN** solo participa en ese ítem y en el otro sigue sin aprobar

#### Scenario: Persiste al actualizar la búsqueda
- **GIVEN** una oferta aprobada para un ítem
- **WHEN** se actualiza la búsqueda de la versión y la oferta sigue entre los resultados
- **THEN** la aprobación se mantiene y la oferta participa en la comparación siguiente

#### Scenario: La oferta aprobada deja de estar disponible
- **GIVEN** una oferta aprobada para un ítem
- **WHEN** tras actualizar la búsqueda la oferta ya no aparece entre los resultados
- **THEN** la aprobación queda sin efecto, se muestra «aprobada, ya no disponible» y no participa

#### Scenario: No se traslada a una versión nueva
- **GIVEN** una versión con ofertas aprobadas
- **WHEN** el titular confirma una versión nueva de la lista
- **THEN** la versión nueva no tiene aprobaciones y cada oferta POSSIBLE o ALTERNATIVE debe aprobarse otra vez

#### Scenario: Revocar no altera ejecuciones anteriores
- **GIVEN** una ejecución que usó una oferta aprobada
- **WHEN** el titular revoca esa aprobación y vuelve a comparar
- **THEN** la ejecución nueva no usa la oferta y la anterior conserva su resultado y las aprobaciones que usó

#### Scenario: Sin efecto fuera de la versión
- **GIVEN** una oferta aprobada por un profesional
- **WHEN** otro usuario busca el mismo producto o el catálogo se recalcula
- **THEN** la clasificación de la oferta no cambia y no se crea ninguna equivalencia

#### Scenario: Elegir variantes de un ítem
- **GIVEN** un ítem cuya búsqueda guardada devuelve más de una variante
- **WHEN** el titular elige una o más variantes como aceptables para ese ítem
- **THEN** la elección vale para las comparaciones siguientes de esa versión y queda registrado quién la hizo y cuándo

#### Scenario: La elección de variante sigue el ciclo de las aprobaciones
- **GIVEN** un ítem con variantes elegidas
- **WHEN** se actualiza la búsqueda, se confirma una versión nueva o el titular cambia la elección
- **THEN** la elección se mantiene al actualizar (una variante elegida que deja de aparecer queda sin efecto y se avisa), no pasa a la versión nueva, y el cambio solo afecta comparaciones posteriores, mientras cada ejecución conserva las elecciones que usó

#### Scenario: Ofertas sin variante en un ítem con varias variantes
- **GIVEN** un ítem con varias variantes y una oferta ALTERNATIVE o sin clasificar aprobada
- **WHEN** se compara mientras el ítem todavía requiere elegir variante
- **THEN** esa oferta no participa
- **AND** una vez elegida al menos una variante, participa junto con las ofertas de las variantes elegidas, porque su elegibilidad depende solo de su aprobación

#### Scenario: Una sola variante no requiere elección
- **GIVEN** un ítem cuya búsqueda guardada devuelve una sola variante
- **WHEN** se compara la versión
- **THEN** sus ofertas participan sin pedir ninguna elección

#### Scenario: Registro de aprobaciones
- **GIVEN** una aprobación o revocación
- **WHEN** se registra
- **THEN** queda constancia de quién la hizo, cuándo, el ítem, la oferta y su nivel

#### Scenario: Recurso ajeno
- **GIVEN** una versión de otro profesional
- **WHEN** alguien intenta aprobar o revocar una oferta en ella
- **THEN** recibe el mismo 404 que ante una lista inexistente

### Requirement: HU-047 Ajuste
El sistema SHALL permitir al titular ajustar, en una selección editable asociada a una ejecución, la oferta de cada ítem entre las elegibles de esa ejecución, recalculando al instante cobertura y subtotales, sin modificar la ejecución.

#### Scenario: Crear una selección desde una estrategia
- **GIVEN** una ejecución con ambas estrategias calculadas
- **WHEN** el titular elige la estrategia de menos proveedores como punto de partida
- **THEN** se crea una selección asociada a la ejecución con las ofertas de esa estrategia y la ejecución conserva ambas estrategias sin cambios

#### Scenario: Una selección por ejecución
- **GIVEN** una ejecución que ya tiene una selección
- **WHEN** el titular vuelve a elegir un punto de partida
- **THEN** se le ofrece reiniciar la selección existente desde la estrategia elegida y no se crea una segunda

#### Scenario: Cambiar el proveedor de un ítem
- **GIVEN** una selección donde un ítem usa la oferta de A a 9.000 y la ejecución tiene otra oferta elegible de B a 9.800
- **WHEN** el titular cambia el ítem a la oferta de B
- **THEN** se recalculan al instante la cobertura, la cantidad de proveedores, los subtotales de A y B y el total con las reglas de HU-044
- **AND** la línea queda marcada como ajustada manualmente

#### Scenario: Dejar un ítem sin asignar
- **GIVEN** un ítem asignado en la selección
- **WHEN** el titular lo deja sin asignar
- **THEN** sale de los subtotales y la cobertura indica un ítem menos cubierto

#### Scenario: Solo ofertas elegibles en la ejecución
- **GIVEN** una oferta POSSIBLE no aprobada en esa ejecución, o una oferta que no estaba en ella
- **WHEN** el titular intenta asignarla a un ítem
- **THEN** se rechaza, indicando que para usar una alternativa aprobada después debe comparar otra vez

#### Scenario: Volver a la sugerencia o reiniciar
- **GIVEN** una selección con ítems ajustados
- **WHEN** el titular vuelve a la sugerencia en un ítem o reinicia la selección
- **THEN** el ítem, o todos, recuperan la oferta de la estrategia de partida y pierden la marca de ajuste

#### Scenario: Cantidades fijas
- **GIVEN** una selección
- **WHEN** el titular intenta cambiar la cantidad de un ítem
- **THEN** no se permite; para cambiar cantidades debe crear una versión nueva de la lista

#### Scenario: Conflicto entre pestañas
- **GIVEN** la misma selección abierta en dos pestañas
- **WHEN** la segunda guarda un cambio sobre una copia desactualizada
- **THEN** recibe un aviso de conflicto y el cambio de la primera se conserva

#### Scenario: Recurso ajeno
- **GIVEN** una selección de otro profesional
- **WHEN** alguien intenta verla o modificarla
- **THEN** recibe el mismo 404 que ante una lista inexistente

### Requirement: HU-048 Borradores RFQ
El sistema SHALL generar desde la selección un borrador de solicitud de cotización editable por cada proveedor con ítems asignados, sin compra, sin envío automático, sin precios vistos y sin datos del usuario.

#### Scenario: Un borrador por proveedor
- **GIVEN** una selección con ítems asignados a los proveedores A y B y un ítem sin asignar
- **WHEN** el titular genera los borradores
- **THEN** se crea un borrador para A y otro para B, cada uno con sus ítems, y el ítem sin asignar no aparece en ninguno

#### Scenario: Contenido del texto generado
- **GIVEN** un ítem «Resina A2» asignado a una publicación «Resina Ejemplo Flow A2 4 g» con código RX-12, marca conocida y 2 cajas necesarias
- **WHEN** se genera el borrador
- **THEN** el texto incluye un saludo y la solicitud de cotización, la línea con la descripción del usuario, el título, el código, la marca y «2 cajas»
- **AND** al final pide confirmar precio, IVA, disponibilidad, costo de despacho y plazo de entrega

#### Scenario: Precio por consultar incluido
- **GIVEN** un ítem asignado cuya oferta tiene precio por consultar
- **WHEN** se genera el borrador de su proveedor
- **THEN** el ítem aparece en el borrador como cualquier otro

#### Scenario: Sin precios ni datos del usuario
- **GIVEN** una selección con precios conocidos y un usuario con nombre y clínica registrados
- **WHEN** se genera un borrador
- **THEN** el texto no incluye los precios vistos en la plataforma ni el nombre, la clínica o los datos de contacto del usuario

#### Scenario: Edición libre con guardado automático
- **GIVEN** un borrador generado
- **WHEN** el titular edita su asunto o su cuerpo
- **THEN** los cambios se guardan automáticamente y se conservan al volver a abrirlo

#### Scenario: La selección cambia después
- **GIVEN** borradores generados y editados
- **WHEN** el titular cambia la selección
- **THEN** los borradores no se sobrescriben y se marcan «la selección cambió»
- **AND** regenerarlos exige confirmar la advertencia de que se pierden las ediciones

#### Scenario: Vocabulario sin ecommerce
- **GIVEN** cualquier borrador generado
- **WHEN** se revisa su texto
- **THEN** habla de «solicitud de cotización» y no contiene «pedido», «compra» ni «orden»

#### Scenario: Nunca figura como enviado
- **GIVEN** un borrador generado
- **WHEN** se muestra en cualquier pantalla
- **THEN** no figura como enviado y no se envía nada sin una acción del usuario (HU-049)

#### Scenario: Recurso ajeno
- **GIVEN** un borrador de otro profesional
- **WHEN** alguien intenta verlo, editarlo o regenerarlo
- **THEN** recibe el mismo 404 que ante una lista inexistente

### Requirement: HU-049 WhatsApp y correo
El sistema SHALL abrir el borrador en WhatsApp o en el correo del usuario solo por su acción, usando los canales registrados del proveedor, sin enviar nada desde el servidor y sin afirmar que el mensaje se envió o se recibió.

#### Scenario: Abrir en WhatsApp
- **GIVEN** un borrador para un proveedor con un WhatsApp registrado
- **WHEN** el titular toca «Abrir en WhatsApp»
- **THEN** se abre un enlace wa.me con el número del proveedor y el cuerpo del borrador como texto
- **AND** se indica que revise y envíe desde WhatsApp y que DentSupply no sabe si el mensaje se envió

#### Scenario: Abrir en el correo
- **GIVEN** un borrador para un proveedor con un correo registrado
- **WHEN** el titular toca «Abrir en correo»
- **THEN** se abre un enlace mailto con la dirección, el asunto y el cuerpo del borrador

#### Scenario: Nada se abre ni se envía solo
- **GIVEN** un borrador listo
- **WHEN** el titular no toca ningún canal
- **THEN** no se abre ningún enlace y el servidor no envía ningún mensaje al proveedor

#### Scenario: Varios canales del mismo tipo
- **GIVEN** un proveedor con dos números de WhatsApp registrados
- **WHEN** el titular elige abrir en WhatsApp
- **THEN** se le pide elegir el número antes de abrir el enlace

#### Scenario: Proveedor sin WhatsApp ni correo
- **GIVEN** un proveedor que solo tiene teléfono y página de producto
- **WHEN** el titular abre su borrador
- **THEN** se muestran esos canales y «Copiar texto», sin inventar un WhatsApp ni un correo

#### Scenario: Texto demasiado largo
- **GIVEN** un borrador cuyo enlace supera 2.000 caracteres
- **WHEN** el titular elige un canal
- **THEN** se advierte que el texto puede cortarse y se ofrece copiarlo y abrir el canal sin texto

#### Scenario: Copiar texto
- **GIVEN** cualquier borrador
- **WHEN** el titular toca «Copiar texto»
- **THEN** el asunto y el cuerpo se copian al portapapeles

#### Scenario: Nunca se muestra enviado
- **GIVEN** un borrador abierto en uno o más canales
- **WHEN** se muestra en cualquier pantalla
- **THEN** no figura como enviado ni recibido

#### Scenario: Registro privado de apertura
- **GIVEN** un titular que abrió el borrador en WhatsApp
- **WHEN** vuelve al borrador
- **THEN** ve «abriste WhatsApp el» con fecha y hora
- **AND** ese registro no lo ve nadie más, no se comparte con el proveedor y no se usa para métricas ni agregación

#### Scenario: Recurso ajeno
- **GIVEN** un borrador de otro profesional
- **WHEN** alguien intenta obtener sus enlaces o su registro de apertura
- **THEN** recibe el mismo 404 que ante una lista inexistente

### Requirement: HU-050 Historial
El sistema SHALL conservar cada ejecución como una copia fija y privada de las ofertas que participaron y de sus resultados, listarla en el historial de la lista y permitir borrarla con su selección y sus borradores.

#### Scenario: Copia fija de lo que participó
- **GIVEN** una ejecución recién creada
- **WHEN** se consulta
- **THEN** cada ítem muestra las ofertas que participaron con precio, moneda, IVA, envase, stock, fecha de verificación, proveedor y nivel tal como se usaron
- **AND** de las que no participaron muestra cuántas hubo y el motivo, sin copiarlas completas

#### Scenario: No cambia con el tiempo
- **GIVEN** una ejecución guardada
- **WHEN** luego se actualiza la búsqueda de la versión, se revoca una aprobación, se corrige una asociación del catálogo o cambia un precio
- **THEN** la ejecución muestra exactamente los mismos datos y resultados que al crearse

#### Scenario: Listado del historial
- **GIVEN** una lista con tres ejecuciones de dos versiones
- **WHEN** el titular abre su historial de comparaciones
- **THEN** ve las tres de la más nueva a la más antigua, cada una con fecha, número de versión, ítems cubiertos, total y cantidad de proveedores de cada estrategia, y si tiene selección y cuántos borradores

#### Scenario: Volver a comparar crea una ejecución nueva
- **GIVEN** una ejecución con selección y borradores
- **WHEN** el titular compara otra vez la misma versión
- **THEN** se crea una ejecución nueva sin selección y la anterior conserva su selección y sus borradores

#### Scenario: Borrar una ejecución
- **GIVEN** una ejecución con selección y borradores
- **WHEN** el titular la borra y confirma
- **THEN** se eliminan la ejecución, su selección y sus borradores, y las demás ejecuciones no cambian

#### Scenario: Borrar la lista
- **GIVEN** una lista con ejecuciones
- **WHEN** el titular borra la lista
- **THEN** se eliminan todas sus ejecuciones con sus selecciones y borradores

#### Scenario: Sin vencimiento automático
- **GIVEN** una ejecución antigua
- **WHEN** pasa el tiempo sin que el titular la borre
- **THEN** se conserva mientras la política de retención siga abierta

#### Scenario: Recurso ajeno
- **GIVEN** las ejecuciones de otro profesional, incluso de la misma clínica y aunque quien consulta sea ADMIN
- **WHEN** intenta listarlas, verlas o borrarlas
- **THEN** recibe el mismo 404 que ante una lista inexistente
