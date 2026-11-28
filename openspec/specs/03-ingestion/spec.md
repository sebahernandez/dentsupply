# 03-ingestion

## Purpose
Carga privada de listas (XLSX, CSV, PDF, imágenes o texto), extracción con parsers o IA, revisión de ítems dudosos y confirmación de la lista completa.

## Requirements

### Requirement: HU-016 Carga
El sistema SHALL aceptar listas en XLSX, CSV, PDF, JPG, PNG, WEBP o texto pegado, SHALL validarlas por su contenido real y SHALL almacenarlas de forma privada para su titular.

#### Scenario: Carga válida
- **GIVEN** un profesional autenticado
- **WHEN** sube un archivo de un formato aceptado de hasta 10 MB, o pega hasta 20.000 caracteres de texto
- **THEN** se guarda en almacenamiento privado, se crea una lista en borrador asociada a él y se encola su procesamiento según HU-017

#### Scenario: Formato verificado por contenido
- **GIVEN** un archivo cuya extensión no coincide con su contenido real, por ejemplo un ejecutable renombrado a .pdf
- **WHEN** se sube
- **THEN** se rechaza indicando que el formato no es válido, sin guardarlo

#### Scenario: Archivo no aceptado
- **GIVEN** un archivo de otro formato, de más de 10 MB, una planilla con macros, o un PDF o una planilla protegidos con contraseña
- **WHEN** se sube
- **THEN** se rechaza con el motivo y no se guarda

#### Scenario: Archivo malicioso o desproporcionado
- **GIVEN** una planilla comprimida que se expande a más de 50 MB, un PDF de más de 20 páginas, una imagen de más de 40 megapíxeles o una lista de más de 500 ítems
- **WHEN** se procesa
- **THEN** se detiene sin agotar recursos y la carga queda con error explicado

#### Scenario: Almacenamiento privado
- **GIVEN** una lista cargada por un profesional
- **WHEN** otro usuario, incluido el ADMIN de su clínica, intenta acceder a la lista o a su archivo
- **THEN** la respuesta es 404, según HU-015

#### Scenario: Descarga del original
- **GIVEN** el titular de una lista
- **WHEN** pide descargar su archivo original
- **THEN** recibe un enlace firmado que vence a los 5 minutos, emitido solo después de verificar que es el titular

#### Scenario: Eliminación
- **GIVEN** el titular de una lista
- **WHEN** la elimina
- **THEN** se borran la lista y su archivo, y no se pueden recuperar

#### Scenario: Cuenta no autorizada
- **GIVEN** una cuenta SUPPLIER o un visitante anónimo
- **WHEN** intenta cargar una lista
- **THEN** el backend lo rechaza

### Requirement: HU-017 Procesamiento
El sistema SHALL procesar cada carga como un trabajo asíncrono con estados visibles para su titular, con reintentos limitados, y SHALL producir el mismo resultado sin duplicar ítems aunque el trabajo se ejecute más de una vez.

#### Scenario: Estados visibles
- **GIVEN** una lista recién cargada
- **WHEN** su titular consulta su estado
- **THEN** ve UPLOADED, PROCESSING, READY_FOR_REVIEW o FAILED, con el progreso cuando está disponible, dentro de la plataforma y sin avisos por correo

#### Scenario: Procesamiento exitoso
- **GIVEN** una carga en cola
- **WHEN** se procesa sin errores
- **THEN** la lista pasa a READY_FOR_REVIEW con todos los ítems extraídos, listos para revisar según HU-019 y HU-020

#### Scenario: Error transitorio
- **GIVEN** un procesamiento que falla por un error transitorio del almacenamiento o del proveedor de extracción
- **WHEN** el sistema lo procesa
- **THEN** se reintenta con espera exponencial, hasta 3 intentos en total

#### Scenario: Reintentos agotados o error permanente
- **GIVEN** un procesamiento que agotó sus intentos o tuvo un error permanente
- **WHEN** termina
- **THEN** la lista pasa a FAILED con un motivo comprensible, el archivo se conserva y el titular puede volver a procesarla o editarla a mano según HU-023

#### Scenario: Idempotencia
- **GIVEN** un trabajo de procesamiento que se ejecuta dos veces para la misma carga
- **WHEN** ambos terminan
- **THEN** la lista tiene un solo conjunto de ítems, sin duplicados

#### Scenario: Un procesamiento a la vez
- **GIVEN** una lista en PROCESSING
- **WHEN** su titular pide procesarla de nuevo
- **THEN** se rechaza hasta que termine el procesamiento en curso

#### Scenario: Tiempo máximo
- **GIVEN** un procesamiento que supera los 10 minutos
- **WHEN** se cumple ese plazo
- **THEN** se detiene y la lista pasa a FAILED, recuperable

#### Scenario: Eliminada durante el procesamiento
- **GIVEN** una lista en PROCESSING
- **WHEN** su titular la elimina
- **THEN** el procesamiento se cancela y no queda ningún ítem ni archivo

### Requirement: HU-018 Extracción
El sistema SHALL extraer los ítems de cada lista con reglas deterministas o con OCR local, sin enviar su contenido a servicios externos, SHALL conservar la evidencia de dónde salió cada ítem y SHALL NOT inventar atributos que el documento no contiene.

#### Scenario: Planilla con encabezados
- **GIVEN** un XLSX o CSV con una fila de encabezados como «Producto», «Descripción», «Cantidad», «Unidad», «Marca» o «Código», incluidos sinónimos y variaciones de escritura
- **WHEN** se procesa
- **THEN** cada fila con datos se convierte en un ítem con los campos de esas columnas
- **AND** en un XLSX con varias hojas se procesa la primera hoja con encabezados reconocibles y se informa qué hojas se ignoraron

#### Scenario: Planilla sin encabezados reconocibles
- **GIVEN** una planilla cuyas columnas no se pueden identificar
- **WHEN** se procesa
- **THEN** cada fila se conserva como un ítem con su texto completo, sin asignar campos, y queda señalada como dudosa según HU-019

#### Scenario: Formato de CSV
- **GIVEN** un CSV separado por coma, punto y coma o tabulación, en UTF-8 o Latin-1
- **WHEN** se procesa
- **THEN** se detectan el separador y la codificación sin alterar los acentos ni la ñ

#### Scenario: Texto pegado y PDF con texto
- **GIVEN** texto pegado o un PDF con texto seleccionable
- **WHEN** se procesa
- **THEN** cada línea con contenido se convierte en un ítem, y se reconoce la cantidad cuando la línea la indica claramente, por ejemplo «3 x guantes nitrilo M» o «guantes nitrilo M - 3 cajas»

#### Scenario: Foto o PDF escaneado
- **GIVEN** una imagen o un PDF sin texto seleccionable
- **WHEN** se procesa
- **THEN** se lee con OCR local en español y cada línea reconocida se convierte en un ítem
- **AND** si alguna palabra del ítem se leyó con menos de 80% de confianza, el ítem queda señalado como dudoso

#### Scenario: Evidencia de cada ítem
- **GIVEN** cualquier ítem extraído
- **WHEN** se consulta su origen
- **THEN** muestra el texto original exacto y su ubicación: hoja, fila y columna; número de línea; o página y zona de la imagen en el caso del OCR

#### Scenario: Sin atributos inventados
- **GIVEN** una línea que no indica marca, unidad o presentación
- **WHEN** se extrae
- **THEN** esos atributos quedan vacíos; la unidad y la presentación solo se completan con las reglas de normalización de HU-025 a partir del texto presente

#### Scenario: Sin salida a terceros
- **GIVEN** cualquier lista, en cualquier formato
- **WHEN** se procesa
- **THEN** su contenido no se envía a ningún servicio externo

### Requirement: HU-019 Ambigüedades
El sistema SHALL señalar cada ítem dudoso con su motivo en lenguaje simple, SHALL NOT eliminar ni fusionar ítems por su cuenta, y SHALL NOT completar datos faltantes con supuestos.

#### Scenario: Resumen de la lista
- **GIVEN** una lista procesada
- **WHEN** su titular la abre
- **THEN** ve todos los ítems extraídos y un resumen, por ejemplo «30 ítems, 3 requieren revisión»

#### Scenario: Cantidad faltante
- **GIVEN** un ítem sin cantidad indicada
- **WHEN** se extrae
- **THEN** la cantidad queda vacía, nunca 1 por defecto, y el ítem se señala con «Falta la cantidad»

#### Scenario: Cantidad ambigua
- **GIVEN** un ítem con una cantidad como «2-3», «1/2», «varios» o dos números posibles
- **WHEN** se extrae
- **THEN** la cantidad queda vacía y el ítem se señala con «Cantidad ambigua», mostrando el texto original

#### Scenario: Unidad o presentación dudosa
- **GIVEN** un ítem cuya unidad no se reconoce o cuya presentación es ambigua según HU-025
- **WHEN** se extrae
- **THEN** esos campos quedan vacíos y el ítem se señala con el motivo correspondiente

#### Scenario: Lectura de OCR insegura
- **GIVEN** un ítem con palabras leídas con baja confianza según HU-018
- **WHEN** se muestra
- **THEN** se señala con «Lectura dudosa» y se destacan las palabras inseguras

#### Scenario: Fila que probablemente no es un ítem
- **GIVEN** una fila que parece un total, un subtotal, un encabezado repetido o una nota
- **WHEN** se extrae
- **THEN** se conserva señalada con «Probablemente no es un ítem», y el titular decide si la elimina

#### Scenario: Posible duplicado
- **GIVEN** dos ítems que parecen el mismo producto
- **WHEN** se extraen
- **THEN** ambos se conservan, señalados como «Posible duplicado», sin fusionarlos

#### Scenario: Nada se elimina en silencio
- **GIVEN** cualquier lista procesada
- **WHEN** se compara con el documento original
- **THEN** cada fila o línea con contenido tiene su ítem; solo se omiten las líneas completamente vacías

### Requirement: HU-020 Edición
El sistema SHALL mostrar todos los ítems de una lista en borrador, SHALL permitir editarlos, agregarlos y eliminarlos, y SHALL conservar siempre lo extraído originalmente.

#### Scenario: Todos los ítems, con foco en los dudosos
- **GIVEN** una lista en READY_FOR_REVIEW con algunos ítems señalados
- **WHEN** su titular la abre
- **THEN** ve todos los ítems con los señalados destacados, y puede filtrar para ver solo los que requieren revisión

#### Scenario: Editar un ítem
- **GIVEN** un ítem de la lista
- **WHEN** el titular corrige su descripción, cantidad, unidad, marca o código
- **THEN** el cambio se guarda automáticamente, el original extraído sigue visible al lado, y el motivo de revisión se cierra si la corrección resolvió su causa

#### Scenario: Validación de la cantidad
- **GIVEN** un ítem en edición
- **WHEN** el titular ingresa una cantidad cero, negativa, no numérica o mayor a 100.000
- **THEN** se rechaza con un error en el campo y el valor anterior se mantiene
- **AND** se aceptan cantidades decimales positivas, por ejemplo 0,5

#### Scenario: Confirmar que un señalado está bien
- **GIVEN** un ítem señalado, por ejemplo como «Posible duplicado» o «Lectura dudosa»
- **WHEN** el titular indica que es correcto así
- **THEN** el motivo se cierra sin modificar el ítem

#### Scenario: Agregar un ítem
- **GIVEN** una lista en borrador
- **WHEN** el titular agrega un ítem a mano
- **THEN** se incorpora marcado como agregado manualmente, sin evidencia de origen

#### Scenario: Eliminar y restaurar
- **GIVEN** un ítem de la lista
- **WHEN** el titular lo elimina
- **THEN** deja de contar para la lista, pero puede restaurarlo mientras la lista no esté confirmada

#### Scenario: Volver al original
- **GIVEN** un ítem editado
- **WHEN** el titular elige restaurar el original
- **THEN** vuelve a los valores extraídos y a sus motivos de revisión

#### Scenario: Edición desde dos pestañas
- **GIVEN** un ítem abierto en dos pestañas
- **WHEN** se guarda un cambio en una y luego otro en la otra sobre una versión anterior
- **THEN** el segundo se rechaza indicando que el ítem cambió, sin perder el primero

#### Scenario: Lista confirmada o ajena
- **GIVEN** una lista CONFIRMED, o una lista de otro usuario
- **WHEN** alguien intenta editar sus ítems
- **THEN** la confirmada solo se puede leer y sus cambios requieren una nueva versión según HU-022, y la ajena responde 404 según HU-015

### Requirement: HU-021 Confirmación
El sistema SHALL exigir que el titular confirme de forma explícita la lista completa, SHALL congelar esa versión al confirmarla y SHALL buscar ofertas solo para listas confirmadas.

#### Scenario: Confirmación explícita de la lista completa
- **GIVEN** una lista en borrador sin motivos de revisión abiertos
- **WHEN** el titular revisa el resumen y elige «Confirmar lista completa»
- **THEN** la lista pasa a CONFIRMED y su contenido queda congelado como una versión inmutable, con fecha

#### Scenario: Confirmación bloqueada por pendientes
- **GIVEN** una lista con ítems con motivos de revisión abiertos, o ítems activos sin descripción o sin cantidad
- **WHEN** el titular intenta confirmarla
- **THEN** se rechaza indicando cuántos ítems faltan y cuáles son, y la lista sigue en borrador

#### Scenario: Lista vacía
- **GIVEN** una lista sin ítems activos
- **WHEN** el titular intenta confirmarla
- **THEN** se rechaza indicando que la lista no tiene ítems

#### Scenario: Búsqueda solo sobre la versión confirmada
- **GIVEN** una lista confirmada
- **WHEN** se confirma
- **THEN** se buscan ofertas para cada ítem sobre el catálogo actual, con la clasificación de HU-004, y los resultados quedan asociados a esa versión
- **AND** una lista en borrador nunca dispara búsquedas

#### Scenario: Búsquedas de la lista fuera del historial
- **GIVEN** una lista confirmada con sus búsquedas
- **WHEN** el titular abre su historial de búsquedas de HU-003
- **THEN** no aparecen ahí, porque pertenecen a la lista

#### Scenario: Doble confirmación
- **GIVEN** una lista confirmándose desde dos pestañas al mismo tiempo
- **WHEN** ambas solicitudes llegan
- **THEN** queda una sola versión confirmada

#### Scenario: Resultados actualizables
- **GIVEN** una lista confirmada hace un tiempo
- **WHEN** el titular pide actualizar sus resultados
- **THEN** se vuelve a buscar sobre el catálogo actual para la misma versión, sin modificar sus ítems

### Requirement: HU-022 Historial
El sistema SHALL permitir a cada titular recuperar sus listas en borrador y todas las versiones confirmadas de cada lista, y SHALL NOT exponerlas a ningún otro usuario.

#### Scenario: Mis listas
- **GIVEN** un profesional con listas en distintos estados
- **WHEN** abre «Mis listas»
- **THEN** ve todas sus listas ordenadas por última modificación, con nombre, estado, cantidad de ítems y número de versiones

#### Scenario: Retomar un borrador
- **GIVEN** una lista en borrador editada hace días
- **WHEN** el titular la abre
- **THEN** la encuentra exactamente como la dejó, con todos sus cambios guardados, porque los borradores no vencen

#### Scenario: Nombre de la lista
- **GIVEN** una lista nueva
- **WHEN** se crea
- **THEN** recibe como nombre el del archivo o «Lista del <fecha>» si es texto pegado, y el titular puede renombrarla

#### Scenario: Nueva versión de una lista confirmada
- **GIVEN** una lista confirmada
- **WHEN** el titular elige crear una nueva versión
- **THEN** se crea un borrador con los ítems de la última versión confirmada, que puede editar y confirmar según HU-020 y HU-021
- **AND** la versión anterior sigue intacta, con sus resultados

#### Scenario: Un solo borrador a la vez
- **GIVEN** una lista con una nueva versión en borrador
- **WHEN** el titular intenta crear otra
- **THEN** se le lleva al borrador existente

#### Scenario: Ver una versión anterior
- **GIVEN** una lista con varias versiones confirmadas
- **WHEN** el titular abre una versión anterior
- **THEN** la ve en modo lectura con sus ítems, su fecha de confirmación y sus resultados de búsqueda

#### Scenario: Eliminar una lista
- **GIVEN** una lista con varias versiones
- **WHEN** el titular la elimina
- **THEN** se eliminan la lista, todas sus versiones y su archivo según HU-016; no se pueden eliminar versiones sueltas

#### Scenario: Aislamiento por titular
- **GIVEN** una lista de un profesional
- **WHEN** otro usuario, incluido el ADMIN de su clínica, intenta listarla o abrir cualquiera de sus versiones
- **THEN** la respuesta es 404, según HU-015, y no aparece en ningún listado ajeno

### Requirement: HU-023 Errores
El sistema SHALL conservar el archivo y todo el trabajo del titular ante cualquier falla del lector o del OCR, y SHALL permitir siempre continuar con carga manual.

#### Scenario: Falla total de la lectura
- **GIVEN** una carga cuya lectura falla por completo
- **WHEN** termina el procesamiento
- **THEN** la lista queda FAILED con un motivo comprensible y un código de referencia, sin detalles técnicos, y el archivo se conserva

#### Scenario: Continuar a mano
- **GIVEN** una lista FAILED
- **WHEN** el titular elige cargar los ítems a mano
- **THEN** la lista pasa a borrador sin ítems, con el documento original visible al lado para transcribirlo

#### Scenario: Falla parcial
- **GIVEN** un documento en el que algunas páginas o zonas no se pudieron leer
- **WHEN** termina el procesamiento
- **THEN** se conservan los ítems de las partes legibles, y cada parte ilegible queda como un aviso pendiente, por ejemplo «No se pudo leer la página 3», que impide confirmar hasta que el titular lo resuelva

#### Scenario: Archivo dañado
- **GIVEN** un archivo corrupto o truncado
- **WHEN** se procesa
- **THEN** se informa que el archivo está dañado y se ofrece subir otro o cargar a mano

#### Scenario: Reprocesar sin perder trabajo
- **GIVEN** un borrador con ediciones manuales
- **WHEN** el titular pide reprocesar el archivo
- **THEN** se le advierte que la extracción nueva reemplazará los ítems extraídos, y solo se reprocesa si lo confirma
- **AND** los ítems agregados a mano se conservan

#### Scenario: El trabajo nunca se pierde por una falla interna
- **GIVEN** un titular editando un borrador
- **WHEN** falla un proceso en segundo plano, por ejemplo un reintento de lectura
- **THEN** sus ediciones guardadas no se modifican
