# 07-dashboards

## Purpose
Paneles de proveedores y administración: roles, suscripciones, estado de integraciones y analítica solo agregada con umbrales de privacidad.

## Requirements

### Requirement: HU-051 Panel proveedor
El sistema SHALL cumplir: Acceso solo asociado aprobado con suscripción válida; externos sin panel.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Resumen del panel con suscripción vigente
- **GIVEN** un miembro (OWNER, MANAGER o VIEWER) de un proveedor aprobado con suscripción vigente
- **WHEN** abre el panel
- **THEN** ve el proveedor, su rol, la suscripción y las fuentes
- **AND** ve la cantidad de publicaciones vigentes, no vigentes y en revisión, y las fuentes cuya última sincronización falló
- **AND** ve accesos al catálogo propio y a la analítica agregada.

#### Scenario: Miembros visibles solo para OWNER
- **GIVEN** un proveedor aprobado con suscripción vigente
- **WHEN** un MANAGER o VIEWER abre el panel
- **THEN** no ve la lista de miembros, que solo se muestra al OWNER.

#### Scenario: Suscripción no vigente
- **GIVEN** un miembro de un proveedor aprobado sin suscripción vigente
- **WHEN** abre el panel
- **THEN** solo ve el estado de la suscripción, sin resumen, fuentes ni accesos.

#### Scenario: Sin panel para cuentas externas
- **GIVEN** una cuenta profesional o un miembro de un proveedor no aprobado
- **WHEN** intenta abrir el panel
- **THEN** el backend responde 403 «sin panel» sin revelar datos de ningún proveedor.

#### Scenario: Panel de otro proveedor
- **GIVEN** un miembro del proveedor A
- **WHEN** pide el panel o el resumen del proveedor B
- **THEN** el backend responde 404 sin revelar su existencia.

#### Scenario: Nunca expone actividad privada
- **GIVEN** profesionales que buscaron, cargaron listas, compararon o generaron borradores de RFQ con publicaciones del proveedor
- **WHEN** cualquier miembro abre el panel
- **THEN** el panel no muestra búsquedas, listas, comparaciones, borradores de RFQ ni identidades de profesionales.

#### Scenario: Sin mejora de posición pagada
- **GIVEN** un proveedor con suscripción vigente
- **WHEN** abre el panel
- **THEN** no existe ninguna acción para pagar por mejor posición o clasificación en los resultados.

#### Scenario: Datos sin sincronizar
- **GIVEN** un proveedor cuyas fuentes nunca sincronizaron
- **WHEN** abre el panel
- **THEN** los conteos se muestran en cero y las fuentes con su estado real, sin inventar publicaciones.

### Requirement: HU-052 Roles
El sistema SHALL cumplir: OWNER administra suscripción, MANAGER integraciones, VIEWER lectura; control backend.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: OWNER gestiona miembros e integraciones y ve la suscripción
- **GIVEN** un OWNER de un proveedor aprobado
- **WHEN** invita o quita miembros, cambia roles, conecta, desconecta o sincroniza integraciones y consulta la suscripción
- **THEN** el backend permite cada operación
- **AND** la suscripción muestra estado, períodos y vencimiento, sin acciones de renovación ni pago.

#### Scenario: MANAGER gestiona integraciones
- **GIVEN** un MANAGER de un proveedor aprobado con suscripción vigente
- **WHEN** conecta, desconecta o sincroniza una integración
- **THEN** el backend permite la operación
- **AND** si intenta gestionar miembros recibe 403.

#### Scenario: VIEWER solo lectura
- **GIVEN** un VIEWER de un proveedor aprobado con suscripción vigente
- **WHEN** lee el panel, las fuentes, el catálogo propio o la analítica agregada
- **THEN** el backend responde con los datos
- **AND** si intenta gestionar miembros o integraciones recibe 403.

#### Scenario: Suscripción gestionada por la plataforma
- **GIVEN** un miembro de un proveedor con cualquier rol
- **WHEN** intenta crear, modificar o renovar un período de suscripción
- **THEN** el backend lo rechaza, porque en el piloto los períodos los registra solo un PLATFORM_ADMIN.

#### Scenario: Recurso de otro proveedor
- **GIVEN** un miembro del proveedor A con cualquier rol
- **WHEN** opera sobre un recurso del proveedor B
- **THEN** el backend responde 404 sin revelar su existencia.

#### Scenario: Cambio de rol inmediato
- **GIVEN** un MANAGER al que un OWNER cambia a VIEWER
- **WHEN** hace su siguiente solicitud de gestión de integraciones
- **THEN** el backend responde 403 sin esperar a que la sesión expire.

#### Scenario: Control solo en backend
- **GIVEN** un VIEWER que llama directamente a la API de gestión, sin pasar por la interfaz
- **WHEN** envía la solicitud
- **THEN** el backend responde 403 y no ejecuta ningún cambio.

### Requirement: HU-053 Catálogo propio
El sistema SHALL cumplir: Ver productos, errores, estado y última sincronización.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Listado de publicaciones propias
- **GIVEN** un miembro de un proveedor aprobado con suscripción vigente, con publicaciones de su integración privada y de su fuente pública permitida
- **WHEN** abre el catálogo propio
- **THEN** ve las publicaciones de todas sus fuentes, paginadas de a 50
- **AND** puede filtrar por estado (vigente, no vigente, en revisión) y por fuente, y buscar por título o código.

#### Scenario: Datos de cada publicación
- **GIVEN** una publicación propia
- **WHEN** el miembro la ve en el catálogo propio
- **THEN** ve título, código, marca, precio tal como lo declara la fuente con moneda e IVA, estado del stock con su cantidad exacta, fuente, fecha de última verificación, estado actual y clasificación (variante vinculada, «sin clasificar» o «en revisión»).

#### Scenario: Errores de la última sincronización
- **GIVEN** una fuente cuya última sincronización quedó PARTIAL o FAILED
- **WHEN** el miembro consulta sus errores
- **THEN** ve el estado, fecha, duración, códigos de error y cantidad de ítems con error
- **AND** la lista de ítems con error con su identificador o URL y código, sin secretos ni contenido original.

#### Scenario: Datos incompletos de la fuente
- **GIVEN** una publicación sin precio, sin stock informado o sin clasificar
- **WHEN** el miembro la ve
- **THEN** se muestra «Precio por consultar», «Stock desconocido» o «sin clasificar», sin inventar valores.

#### Scenario: Solo lectura
- **GIVEN** un miembro con cualquier rol
- **WHEN** intenta editar una publicación o su asociación al catálogo
- **THEN** el backend no ofrece esa operación: los datos se corrigen en la tienda y las asociaciones solo las corrige un CATALOG_REVIEWER.

#### Scenario: Sin suscripción vigente
- **GIVEN** un miembro de un proveedor sin suscripción vigente
- **WHEN** pide el catálogo propio
- **THEN** el backend lo rechaza y solo queda visible el estado de la suscripción.

#### Scenario: Catálogo de otro proveedor
- **GIVEN** un miembro del proveedor A
- **WHEN** pide el catálogo, una publicación o los errores de una fuente del proveedor B
- **THEN** el backend responde 404 sin revelar su existencia.

### Requirement: HU-054 Integraciones
El sistema SHALL cumplir: Ver salud, reconectar y desconectar sin exponer secretos.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Salud de la integración
- **GIVEN** una integración privada del proveedor
- **WHEN** un miembro consulta sus integraciones
- **THEN** ve una sola salud, evaluada en este orden: «Requiere reconexión» si está REVOKED; «Suspendida» si la suscripción venció; «Con error» si la última ejecución quedó FAILED; «Atrasada» si quedó PARTIAL o no hubo sincronización exitosa en 72 horas; si no, «Saludable».

#### Scenario: Detalle sin secretos
- **GIVEN** una integración conectada
- **WHEN** un miembro ve su detalle
- **THEN** ve plataforma, dominio de la tienda, permisos otorgados, última sincronización exitosa, último intento, próxima sincronización programada y, en Shopify, el último webhook recibido
- **AND** nunca ve tokens, claves ni partes de ellas, solo la fecha en que se guardaron las credenciales.

#### Scenario: Reconectar una integración revocada
- **GIVEN** una integración REVOKED de un proveedor con suscripción vigente
- **WHEN** un OWNER o MANAGER la reconecta
- **THEN** se repite el flujo OAuth o wc-auth sobre la misma fuente, se reemplazan las credenciales cifradas, se conservan publicaciones e historial y se dispara una reconciliación completa.

#### Scenario: Sincronizar ahora
- **GIVEN** una integración activa de un proveedor con suscripción vigente
- **WHEN** un OWNER o MANAGER pide sincronizar ahora
- **THEN** se encola una sincronización
- **AND** si hubo una sincronización manual de esa fuente en la última hora, se rechaza indicando cuándo podrá volver a pedirla.

#### Scenario: Sincronización ya en curso
- **GIVEN** una sincronización en curso de una fuente
- **WHEN** un OWNER o MANAGER pide sincronizar ahora
- **THEN** se devuelve la sincronización en curso sin crear otra.

#### Scenario: Desconectar con suscripción vencida
- **GIVEN** una integración de un proveedor sin suscripción vigente
- **WHEN** un OWNER o MANAGER la desconecta
- **THEN** las credenciales se eliminan de inmediato y se indica cómo revocarlas también en la tienda.

#### Scenario: Permisos y suscripción
- **GIVEN** un VIEWER, o un OWNER o MANAGER sin suscripción vigente
- **WHEN** intenta reconectar o sincronizar ahora
- **THEN** el backend responde 403 al VIEWER y rechaza la operación sin suscripción vigente, sin cambios.

#### Scenario: Integración de otro proveedor
- **GIVEN** un miembro del proveedor A
- **WHEN** consulta, reconecta, sincroniza o desconecta una integración del proveedor B
- **THEN** el backend responde 404 sin revelar su existencia.

### Requirement: HU-055 Analítica agregada
El sistema SHALL cumplir: Ver apariciones de productos solo agregadas con umbrales de privacidad; nunca identidad ni consultas individuales.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Aparición en búsqueda interactiva
- **GIVEN** una búsqueda interactiva (HU-001), anónima o con sesión de una cuenta que no es SUPPLIER
- **WHEN** devuelve publicaciones de un proveedor
- **THEN** cada publicación devuelta suma una aparición en el contador de su semana (lunes a domingo, America/Santiago)
- **AND** no se guarda usuario, consulta, IP, hora ni región.

#### Scenario: Actividad que no cuenta
- **GIVEN** búsquedas de ítems de listas privadas, comparaciones, borradores de RFQ o búsquedas de cuentas SUPPLIER
- **WHEN** devuelven publicaciones de un proveedor
- **THEN** no suman apariciones ni personas distintas.

#### Scenario: Personas distintas sin identidad persistente
- **GIVEN** búsquedas de una semana que devuelven una publicación
- **WHEN** se cuentan las personas distintas
- **THEN** se estiman con un HyperLogLog en Redis sobre un identificador anonimizado con una sal semanal
- **AND** al cerrar la semana se guarda solo el número y se descartan el HyperLogLog y la sal.

#### Scenario: Semana sobre el umbral
- **GIVEN** una publicación buscada por al menos 5 personas distintas en una semana cerrada
- **WHEN** un miembro del proveedor con suscripción vigente abre la analítica
- **THEN** ve la cantidad de apariciones de esa semana.

#### Scenario: Semana bajo el umbral
- **GIVEN** una publicación buscada por menos de 5 personas distintas en una semana
- **WHEN** un miembro abre la analítica
- **THEN** ve «menos de 5» en lugar del número
- **AND** el total semanal del proveedor sigue la misma regla.

#### Scenario: Lo que la analítica nunca muestra
- **GIVEN** cualquier miembro de un proveedor
- **WHEN** consulta la analítica o su API
- **THEN** solo recibe conteos semanales de las últimas 12 semanas por publicación y en total, sin términos buscados, identidades, clínicas ni posiciones en búsquedas puntuales.

#### Scenario: Conteo fallido
- **GIVEN** que Redis no responde al registrar apariciones
- **WHEN** se ejecuta una búsqueda
- **THEN** la búsqueda responde igual y la semana afectada se muestra como «datos incompletos», sin estimar valores.

#### Scenario: Sin efecto en el orden
- **GIVEN** publicaciones con distinta cantidad de apariciones
- **WHEN** se ordena una búsqueda
- **THEN** las apariciones no influyen en el orden ni en la clasificación.

#### Scenario: Acceso a la analítica
- **GIVEN** un miembro sin suscripción vigente, o un miembro del proveedor A que pide la analítica del proveedor B
- **WHEN** pide la analítica
- **THEN** el backend la rechaza sin suscripción vigente y responde 404 para el otro proveedor.

### Requirement: HU-056 Vencimiento
El sistema SHALL cumplir: Suspender funciones privadas y sincronización; históricos no vigentes; fuente pública independiente si permitida.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Vencimiento de la suscripción
- **GIVEN** un proveedor cuyo período de suscripción termina, en zona horaria America/Santiago
- **WHEN** se cumple el término sin un período siguiente
- **THEN** sus integraciones privadas pasan a SUSPENDED y dejan de sincronizarse
- **AND** sus publicaciones de esas integraciones pasan a NOT_CURRENT y salen de búsquedas y de las actualizaciones de búsqueda de listas
- **AND** las credenciales se conservan cifradas sin uso.

#### Scenario: Webhooks durante la suspensión
- **GIVEN** una integración Shopify SUSPENDED
- **WHEN** llega un webhook
- **THEN** se verifica su firma pero no se procesa ni modifica publicaciones.

#### Scenario: Históricos conservados
- **GIVEN** publicaciones NOT_CURRENT por vencimiento y comparaciones o borradores de RFQ guardados que las usaron
- **WHEN** un profesional abre esas comparaciones o borradores
- **THEN** ve las instantáneas guardadas sin cambios
- **AND** las publicaciones y su historial siguen almacenados.

#### Scenario: Fuente pública independiente
- **GIVEN** un proveedor vencido con una fuente pública permitida
- **WHEN** se ejecuta una búsqueda
- **THEN** la fuente pública sigue sincronizándose y sus publicaciones siguen apareciendo.

#### Scenario: Panel durante la suspensión
- **GIVEN** un miembro de un proveedor vencido
- **WHEN** usa el panel
- **THEN** solo ve el estado de la suscripción
- **AND** un OWNER o MANAGER aún puede desconectar integraciones.

#### Scenario: Reactivación con reconciliación
- **GIVEN** un proveedor vencido al que un PLATFORM_ADMIN registra un período nuevo
- **WHEN** el período empieza
- **THEN** sus integraciones se reactivan y se encola una reconciliación completa
- **AND** cada publicación vuelve a estar vigente solo cuando esa reconciliación la vuelve a ver, nunca de inmediato.

#### Scenario: Reactivación con refresh token vencido
- **GIVEN** una integración Shopify suspendida por más de 90 días
- **WHEN** el proveedor se reactiva
- **THEN** la integración queda «Requiere reconexión» sin publicaciones vigentes hasta reconectar.

#### Scenario: Avisos de vencimiento
- **GIVEN** un período de suscripción vigente
- **WHEN** faltan 14 y luego 3 días para su término
- **THEN** se envía un correo a cada OWNER, una sola vez por umbral.

### Requirement: HU-057 Solicitudes
El sistema SHALL cumplir: Administrador revisa, aprueba o rechaza proveedores con auditoría.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Bandeja de solicitudes
- **GIVEN** solicitudes PENDING, aprobadas, rechazadas y canceladas
- **WHEN** un PLATFORM_ADMIN abre la bandeja
- **THEN** ve primero las PENDING, de la más antigua a la más nueva
- **AND** puede filtrar las decididas o canceladas, con quién decidió y cuándo.

#### Scenario: Aprobar una solicitud
- **GIVEN** una solicitud PENDING con RUT no aprobado
- **WHEN** un PLATFORM_ADMIN la aprueba con nota interna opcional
- **THEN** se crea el proveedor ASSOCIATE sin suscripción con el solicitante como OWNER
- **AND** se avisa por correo y se audita quién, cuándo y la decisión.

#### Scenario: Rechazar una solicitud
- **GIVEN** una solicitud PENDING
- **WHEN** un PLATFORM_ADMIN la rechaza sin motivo
- **THEN** se rechaza la operación por motivo obligatorio
- **AND** con motivo, la solicitud queda rechazada, el motivo se envía al solicitante y este puede volver a solicitar sin plazo de espera.

#### Scenario: Conflicto de interés
- **GIVEN** un PLATFORM_ADMIN que es el solicitante o tiene rol en el proveedor de la solicitud
- **WHEN** intenta aprobarla o rechazarla
- **THEN** el backend rechaza la decisión sin cambios.

#### Scenario: RUT ya aprobado
- **GIVEN** dos solicitudes con el mismo RUT y la primera aprobada
- **WHEN** un PLATFORM_ADMIN intenta aprobar la segunda
- **THEN** el backend la rechaza sin crear otro proveedor.

#### Scenario: Decisiones concurrentes
- **GIVEN** dos PLATFORM_ADMIN que deciden la misma solicitud a la vez
- **WHEN** ambas decisiones llegan
- **THEN** gana la primera y la segunda recibe 409 sin cambios.

#### Scenario: Acceso solo para PLATFORM_ADMIN
- **GIVEN** una cuenta sin rol PLATFORM_ADMIN
- **WHEN** lista, aprueba o rechaza solicitudes
- **THEN** el backend responde 404 sin revelar datos.

### Requirement: HU-058 Fuentes
El sistema SHALL cumplir: Administrador suspende fuentes, controla permisos y sincronizaciones.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Suspender una fuente
- **GIVEN** una fuente ACTIVE
- **WHEN** un PLATFORM_ADMIN la pausa con motivo
- **THEN** queda PAUSED y deja de sincronizarse
- **AND** sus publicaciones siguen visibles con las reglas de frescura, pasando a desactualizadas a las 72 horas de su última verificación.

#### Scenario: Pausar sin motivo o desde otro estado
- **GIVEN** una fuente que no está ACTIVE, o una pausa sin motivo
- **WHEN** un PLATFORM_ADMIN intenta pausarla
- **THEN** el backend rechaza la operación sin cambios.

#### Scenario: Reanudar una fuente
- **GIVEN** una fuente PAUSED
- **WHEN** un PLATFORM_ADMIN la reanuda con motivo
- **THEN** una integración privada vuelve a ACTIVE y se encola una reconciliación completa
- **AND** una fuente pública vuelve a ACTIVE solo con evidencia de permiso de menos de 90 días; si no, queda PENDING_VERIFICATION.

#### Scenario: Revocar una fuente
- **GIVEN** una fuente cuyo permiso fue retirado
- **WHEN** un PLATFORM_ADMIN la revoca con motivo
- **THEN** queda REVOKED y sus publicaciones pasan a NOT_CURRENT de inmediato
- **AND** si es una integración privada se eliminan sus credenciales y queda «Requiere reconexión»; si es pública, requiere una nueva verificación para habilitarse.

#### Scenario: Historial de sincronizaciones
- **GIVEN** una fuente con ejecuciones
- **WHEN** un PLATFORM_ADMIN consulta su historial
- **THEN** ve por ejecución estado, duración, intentos, conteos y códigos de error, sin secretos ni contenido.

#### Scenario: Sincronizar ahora desde la plataforma
- **GIVEN** una fuente ACTIVE
- **WHEN** un PLATFORM_ADMIN pide sincronizar ahora
- **THEN** se encola una ejecución si se respeta el límite (una cada 24 horas en fuentes públicas, una por hora en privadas); si no, se rechaza indicando cuándo podrá pedirse
- **AND** si ya hay una ejecución en curso, se devuelve esa sin crear otra.

#### Scenario: Auditoría y aviso al proveedor
- **GIVEN** un PLATFORM_ADMIN que pausa, reanuda, revoca o sincroniza a mano una fuente
- **WHEN** la operación se completa
- **THEN** se audita quién, cuándo, la operación y el motivo
- **AND** si pausa o revoca la integración privada de un proveedor asociado, se envía un correo a sus OWNER con el motivo.

#### Scenario: Acceso solo para PLATFORM_ADMIN
- **GIVEN** una cuenta sin rol PLATFORM_ADMIN
- **WHEN** intenta pausar, reanudar, revocar, sincronizar o ver el historial de una fuente desde la plataforma
- **THEN** el backend responde 404 sin revelar datos.

### Requirement: HU-059 Auditoría
El sistema SHALL cumplir: Registrar roles, aprobaciones, suscripciones y errores sin secretos.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Eventos registrados
- **GIVEN** invitaciones, cambios de rol y salidas de miembros, decisiones sobre solicitudes de proveedor, períodos de suscripción, cambios de estado de fuentes, sincronizaciones manuales, conexiones, desconexiones y reconexiones de integraciones, correcciones de catálogo y errores de sincronización
- **WHEN** ocurren
- **THEN** cada uno queda registrado con actor, fecha, acción, resultado, objetivo y metadatos.

#### Scenario: Sin secretos en la auditoría
- **GIVEN** cualquier evento de auditoría
- **WHEN** se guardan sus metadatos
- **THEN** no contienen tokens, claves, contraseñas ni contenido original
- **AND** los errores de sincronización guardan solo sus códigos
- **AND** un test recorre los metadatos de todos los tipos de evento y falla si aparece un campo sensible.

#### Scenario: Auditoría de plataforma
- **GIVEN** un PLATFORM_ADMIN
- **WHEN** consulta la auditoría de plataforma con filtros por fecha, acción y objetivo
- **THEN** ve, paginados de a 50, solo eventos de plataforma y proveedores
- **AND** nunca eventos sobre documentos, listas, comparaciones, RFQ o búsquedas de profesionales.

#### Scenario: Auditoría del proveedor para OWNER
- **GIVEN** un OWNER de un proveedor
- **WHEN** consulta la auditoría de su proveedor
- **THEN** ve, paginados de a 50, los eventos de miembros, roles, integraciones y suscripción de su proveedor de los últimos 90 días
- **AND** las acciones del staff aparecen como «Staff de DentSupply», sin identificar a la persona.

#### Scenario: Acceso denegado a la auditoría
- **GIVEN** un MANAGER o VIEWER, un OWNER que pide la auditoría de otro proveedor, o una cuenta sin rol PLATFORM_ADMIN que pide la auditoría de plataforma
- **WHEN** consulta la auditoría
- **THEN** el backend responde 403 al MANAGER o VIEWER y 404 en los demás casos, sin revelar datos.

#### Scenario: Eventos inmutables
- **GIVEN** un evento de auditoría guardado
- **WHEN** se intenta modificarlo o borrarlo
- **THEN** un trigger de base de datos lo impide
- **AND** la única modificación permitida es anonimizar al actor cuando se elimina su cuenta.

### Requirement: HU-060 Aislamiento
El sistema SHALL cumplir: No exponer documentos, búsquedas, listas o RFQ privados a proveedores ni administradores de clínicas.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Cuentas de proveedor sin acceso a recursos privados
- **GIVEN** una cuenta de proveedor con cualquier rol
- **WHEN** intenta acceder a documentos, cargas, listas, versiones, comparaciones, aprobaciones, selecciones, borradores de RFQ o historial de búsqueda de un profesional
- **THEN** el backend rechaza el acceso sin revelar datos ni la existencia del recurso.

#### Scenario: Único dato derivado para proveedores
- **GIVEN** profesionales que usan la plataforma
- **WHEN** un proveedor consulta cualquier información derivada de ese uso
- **THEN** solo recibe la analítica agregada de HU-055.

#### Scenario: Administrador de clínica
- **GIVEN** un ADMIN de clínica y un recurso privado de un miembro de su clínica
- **WHEN** intenta acceder a ese recurso
- **THEN** el backend responde 404.

#### Scenario: Staff de plataforma sin acceso a datos privados
- **GIVEN** una cuenta con rol PLATFORM_ADMIN o CATALOG_REVIEWER
- **WHEN** intenta acceder a documentos, listas, comparaciones, RFQ o búsquedas de un profesional
- **THEN** el backend responde 404
- **AND** no existe ninguna ruta, pantalla ni suplantación de usuario que lo permita.

#### Scenario: Documentos originales solo para su dueño
- **GIVEN** un documento original cargado por un profesional
- **WHEN** cualquier otra cuenta intenta obtenerlo
- **THEN** el backend responde 404
- **AND** el documento se sirve solo a través de la API con verificación del dueño, sin enlaces públicos ni firmados para terceros.

#### Scenario: Regresión de aislamiento
- **GIVEN** una ruta privada de profesionales
- **WHEN** se ejecuta el harness de aislamiento
- **THEN** la ruta debe declarar casos con una cuenta de proveedor, un ADMIN de clínica y staff de plataforma
- **AND** la prueba falla si una ruta privada nueva no los declara.
