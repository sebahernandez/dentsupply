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
- **GIVEN** una publicación sin título, sin identificador externo o con una URL presente que no es https
- **WHEN** se importa
- **THEN** se guarda en estado INVALID con el motivo y nunca aparece en búsquedas

#### Scenario: URL según el tipo de fuente
- **GIVEN** una publicación sin URL
- **WHEN** se importa desde Shopify, WooCommerce o una fuente pública
- **THEN** se guarda en estado INVALID con el motivo URL_NOT_HTTPS
- **AND** si se importa desde un archivo del proveedor, es válida y se guarda sin URL.

#### Scenario: Contenido original no ejecutable
- **GIVEN** una publicación cuyo contenido original incluye HTML o scripts
- **WHEN** se muestra en la plataforma
- **THEN** se muestra sanitizado, y el original se conserva intacto solo como dato

#### Scenario: Procedencia trazable
- **GIVEN** cualquier publicación
- **WHEN** se consulta su procedencia
- **THEN** se puede ver de qué fuente y de qué sincronización vino cada versión

### Requirement: HU-025 Normalización
El sistema SHALL derivar de cada publicación una marca, unidad y presentación normalizadas, SHALL conservar siempre el original, y SHALL NOT asumir un tamaño de envase que la publicación no declara.

#### Scenario: Marca normalizada
- **GIVEN** una publicación con una marca escrita de una forma conocida, por ejemplo con otra capitalización o un alias registrado
- **WHEN** se normaliza
- **THEN** se asocia a la marca canónica y se conserva el texto original

#### Scenario: Marca desconocida
- **GIVEN** una publicación con una marca que no coincide con ninguna marca ni alias registrados
- **WHEN** se normaliza
- **THEN** queda marcada como «marca no normalizada», con su texto original, sin adivinar una marca

#### Scenario: Unidades convertidas sin pérdida
- **GIVEN** una publicación que expresa su contenido en kg, mg, l, cm u otra unidad convertible
- **WHEN** se normaliza
- **THEN** el contenido se expresa en la unidad base (g, ml, mm o unidad) con conversión exacta
- **AND** se aceptan decimales con coma o con punto, por ejemplo «1,8 ml»

#### Scenario: Presentación completa
- **GIVEN** una publicación como «caja 50 carpules 1,8 ml»
- **WHEN** se normaliza
- **THEN** la presentación queda como envase caja, 50 unidades por envase, unidad carpule y contenido de 1,8 ml por unidad

#### Scenario: Tamaño de envase no declarado
- **GIVEN** una publicación que no indica cuántas unidades trae el envase
- **WHEN** se normaliza
- **THEN** las unidades por envase quedan como desconocidas, nunca como 1 por defecto
- **AND** la publicación queda señalada para revisión según HU-029

#### Scenario: Presentación ambigua
- **GIVEN** una publicación con datos de presentación contradictorios o que admiten más de una lectura
- **WHEN** se normaliza
- **THEN** no se elige una interpretación: los campos ambiguos quedan desconocidos y la publicación se señala para revisión

#### Scenario: Original intacto y renormalizable
- **GIVEN** una publicación ya normalizada
- **WHEN** cambian las reglas de normalización
- **THEN** se puede recalcular la normalización desde el original, y el original no cambia

#### Scenario: Corrección manual prevalece
- **GIVEN** una publicación cuya normalización fue corregida manualmente según HU-029
- **WHEN** se renormaliza automáticamente
- **THEN** se mantiene la corrección manual

### Requirement: HU-026 Canónicos
El sistema SHALL relacionar cada publicación con a lo sumo una variante de un producto canónico, SHALL registrar la evidencia técnica de esa relación y SHALL NOT crear productos canónicos automáticamente.

#### Scenario: Relación con evidencia
- **GIVEN** una publicación normalizada y una variante canónica compatible
- **WHEN** se establece la relación
- **THEN** queda registrada con su nivel de coincidencia según HU-027 y su evidencia: qué campos coincidieron, con qué valores y con qué versión de las reglas

#### Scenario: Variante como identidad clínica
- **GIVEN** dos publicaciones del mismo producto, concentración y contenido por unidad, con distinto tamaño de envase
- **WHEN** se relacionan
- **THEN** ambas se asocian a la misma variante y conservan su propio tamaño de envase

#### Scenario: Atributo clínico distinto
- **GIVEN** dos publicaciones que difieren en un atributo clínico, como tono, tamaño, concentración o contenido por unidad
- **WHEN** se relacionan
- **THEN** quedan en variantes distintas

#### Scenario: Una sola variante por publicación
- **GIVEN** una publicación ya relacionada con una variante
- **WHEN** se la relaciona con otra
- **THEN** la relación anterior se cierra y se conserva en el historial

#### Scenario: Publicación sin canónico
- **GIVEN** una publicación que no coincide con ninguna variante canónica
- **WHEN** termina el matching
- **THEN** queda «sin clasificar», sin crear un producto canónico nuevo
- **AND** sigue apareciendo en búsquedas identificada como sin clasificar, sin nivel de coincidencia

#### Scenario: Catálogo canónico curado
- **GIVEN** el archivo versionado del catálogo canónico
- **WHEN** se carga
- **THEN** se crean o actualizan productos y variantes de forma idempotente, y cada cambio queda auditado

### Requirement: HU-027 Coincidencias
El sistema SHALL clasificar la relación entre una publicación y una variante canónica como EXACT, POSSIBLE o ALTERNATIVE mediante reglas explicables, independientes de si el proveedor paga, y SHALL NOT tratar una ALTERNATIVE como equivalente clínico.

#### Scenario: EXACT por identificador fuerte
- **GIVEN** una publicación cuyo código de barras (GTIN/EAN), o cuyo código de fabricante junto con la marca normalizada, coincide con una variante
- **WHEN** no hay ningún atributo clínico que lo contradiga
- **THEN** la relación es EXACT y la evidencia indica el identificador coincidente

#### Scenario: EXACT por atributos completos
- **GIVEN** una publicación sin identificador fuerte
- **WHEN** coinciden la marca, la línea de producto y todos los atributos clínicos de la variante, todos declarados en la publicación
- **THEN** la relación es EXACT y la evidencia lista los atributos comparados

#### Scenario: POSSIBLE por atributos sin confirmar
- **GIVEN** una publicación con la misma marca y línea de producto que la variante
- **WHEN** ningún atributo clínico se contradice, pero al menos uno no está declarado
- **THEN** la relación es POSSIBLE y la evidencia indica qué atributos no se pudieron confirmar

#### Scenario: ALTERNATIVE por categoría
- **GIVEN** una variante de otro producto o marca que pertenece a la misma categoría funcional asignada por el staff
- **WHEN** se muestran alternativas para la variante buscada
- **THEN** se clasifica como ALTERNATIVE, con la advertencia de que no es un equivalente clínico

#### Scenario: Contradicción descarta
- **GIVEN** una publicación con un atributo clínico declarado que contradice a la variante, por ejemplo otro tono o concentración
- **WHEN** se evalúa contra esa variante
- **THEN** no se clasifica como EXACT ni POSSIBLE de esa variante

#### Scenario: Identificador en conflicto
- **GIVEN** una publicación cuyo identificador fuerte coincide con una variante, pero cuya marca o algún atributo clínico declarado la contradice
- **WHEN** se evalúa
- **THEN** no se relaciona automáticamente y queda señalada para revisión según HU-029

#### Scenario: Empate entre candidatas
- **GIVEN** una publicación que cumple las mismas reglas para más de una variante
- **WHEN** se evalúa
- **THEN** no se relaciona con ninguna automáticamente y queda señalada para revisión

#### Scenario: Neutralidad
- **GIVEN** dos publicaciones con los mismos datos, una de un proveedor asociado de pago y otra de un proveedor externo
- **WHEN** se clasifican
- **THEN** obtienen el mismo nivel de coincidencia

### Requirement: HU-028 Ofertas
El sistema SHALL conservar de cada oferta su precio, moneda, base de precio, situación de impuestos, fecha de verificación, stock informado y despacho, tal como los declara la fuente, y SHALL NOT completar con supuestos ningún dato ausente.

#### Scenario: Oferta completa
- **GIVEN** una publicación con precio, moneda y stock declarados
- **WHEN** se importa
- **THEN** la oferta guarda el precio exacto, la moneda en código ISO, que el precio es por envase, la fecha de verificación y el stock tal como fue informado

#### Scenario: Precio por unidad solo si es exacto
- **GIVEN** una oferta cuyas unidades por envase son conocidas según HU-025
- **WHEN** se calcula su precio por unidad
- **THEN** se obtiene dividiendo el precio por las unidades por envase, sin redondeos intermedios
- **AND** si las unidades por envase son desconocidas, el precio por unidad no se calcula

#### Scenario: Precio ausente o cero
- **GIVEN** una publicación sin precio, o con precio cero o negativo
- **WHEN** se importa
- **THEN** la oferta queda con precio desconocido y se muestra «Precio por consultar»

#### Scenario: Impuestos según la fuente
- **GIVEN** una publicación que declara si su precio incluye IVA, o que no lo declara
- **WHEN** se importa
- **THEN** se guarda «incluye IVA», «no incluye IVA» o «desconocido», nunca un supuesto

#### Scenario: Moneda sin conversión
- **GIVEN** ofertas en monedas distintas
- **WHEN** se comparan
- **THEN** no se convierten entre sí y solo se comparan precios de la misma moneda

#### Scenario: Despacho desconocido
- **GIVEN** cualquier oferta
- **WHEN** se muestra
- **THEN** el despacho aparece como «por confirmar con el proveedor», salvo que la fuente lo declare, y nunca se suma a un total

#### Scenario: Historial de la oferta
- **GIVEN** una oferta cuyo precio, stock o situación de impuestos cambia en una sincronización
- **WHEN** se actualiza
- **THEN** se conserva el valor anterior con su fecha, y la oferta vigente muestra el nuevo

### Requirement: HU-029 Revisión
El sistema SHALL permitir al staff con rol de revisión de catálogo corregir asociaciones y normalizaciones con auditoría, SHALL permitir a los profesionales reportar coincidencias incorrectas, y SHALL NOT alterar el contenido original de las publicaciones.

#### Scenario: Cola de revisión
- **GIVEN** publicaciones señaladas por envase desconocido, presentación ambigua, identificador en conflicto o empate entre candidatas
- **WHEN** un revisor abre la cola
- **THEN** ve cada publicación con el motivo por el que fue señalada

#### Scenario: Corregir una asociación
- **GIVEN** una publicación en revisión
- **WHEN** el revisor la asocia a una variante con un nivel, o la marca como sin canónico, indicando un motivo
- **THEN** la asociación cambia y la auditoría registra quién, cuándo, el estado anterior, el nuevo y el motivo

#### Scenario: Motivo obligatorio
- **GIVEN** un revisor que corrige una asociación o una normalización
- **WHEN** no indica motivo
- **THEN** se rechaza la corrección y nada cambia

#### Scenario: Corregir la normalización
- **GIVEN** una publicación con unidades por envase desconocidas
- **WHEN** el revisor indica el valor correcto
- **THEN** se guarda como corrección manual que prevalece según HU-025, y el contenido original no cambia

#### Scenario: Decisión manual persistente
- **GIVEN** una asociación corregida manualmente
- **WHEN** se vuelve a ejecutar el matching automático
- **THEN** la corrección se mantiene hasta que un revisor la revierta

#### Scenario: Original inalterable
- **GIVEN** cualquier usuario, incluido un revisor
- **WHEN** intenta modificar el contenido original de una publicación
- **THEN** no existe forma de hacerlo

#### Scenario: Reporte de un profesional
- **GIVEN** un profesional que ve una coincidencia que considera incorrecta
- **WHEN** la reporta con un comentario opcional
- **THEN** la publicación entra a la cola de revisión con el motivo «reportada por un usuario»
- **AND** su identidad no se muestra a proveedores

#### Scenario: Sin rol de revisión
- **GIVEN** un usuario sin rol de revisión de catálogo
- **WHEN** intenta ver la cola o corregir una asociación
- **THEN** el backend lo rechaza sin revelar la cola

#### Scenario: Efecto en comparaciones guardadas
- **GIVEN** una comparación ya guardada que incluía una asociación luego corregida
- **WHEN** se corrige la asociación
- **THEN** las búsquedas nuevas usan la corrección y la comparación guardada no cambia
