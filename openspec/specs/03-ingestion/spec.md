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
El sistema SHALL cumplir: Usar parsers deterministas y multimodal para escaneos; preservar evidencia y no inventar atributos.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «extracción»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-019 Ambigüedades
El sistema SHALL cumplir: Señalar cantidades, unidades y atributos dudosos sin eliminar filas silenciosamente.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «ambigüedades»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-020 Edición
El sistema SHALL cumplir: Mostrar todos los ítems; corregir solo problemáticos; editar, agregar y eliminar manteniendo original.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «edición»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-021 Confirmación
El sistema SHALL cumplir: Confirmar explícitamente lista completa; búsqueda solo de versión confirmada.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «confirmación»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-022 Historial
El sistema SHALL cumplir: Recuperar borradores y versiones con aislamiento por propietario.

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

### Requirement: HU-023 Errores
El sistema SHALL cumplir: Conservar archivo y trabajo recuperable ante fallo de OCR o IA; edición manual posible.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «errores»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.
