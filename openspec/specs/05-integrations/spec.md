# 05-integrations

## Purpose
Proveedores asociados y externos: solicitud y aprobación, suscripción, integraciones Shopify/WooCommerce autorizadas y fuentes públicas permitidas.

## Requirements

### Requirement: HU-030 Fuentes
El sistema SHALL registrar cada fuente con su proveedor, dominio, tipo, estado y política de sincronización, y SHALL NOT sincronizar una fuente pública sin evidencia de permiso verificada.

#### Scenario: Registrar una fuente
- **GIVEN** un proveedor existente
- **WHEN** se registra una fuente con tipo SHOPIFY, WOOCOMMERCE, PUBLIC o FILE_IMPORT y un dominio https
- **THEN** queda guardada con su dominio normalizado (minúsculas, sin puerto ni ruta, en punycode), su tipo, su política de sincronización y el estado inicial que le corresponde
- **AND** se registra un evento de auditoría

#### Scenario: Fuente pública sin permiso
- **GIVEN** una fuente PUBLIC recién registrada
- **WHEN** todavía no tiene evidencia de permiso verificada
- **THEN** queda en PENDING_VERIFICATION y ninguna sincronización puede ejecutarse

#### Scenario: Activar una fuente pública
- **GIVEN** una fuente PUBLIC en PENDING_VERIFICATION
- **WHEN** un administrador de plataforma registra la base del permiso (permiso escrito, o términos de uso más robots.txt), la evidencia, la fecha y su identidad
- **THEN** la fuente pasa a ACTIVE y la evidencia queda asociada y auditada

#### Scenario: robots.txt verificado en cada sincronización
- **GIVEN** una fuente PUBLIC activa cuya base es términos de uso más robots.txt
- **WHEN** su robots.txt ya no permite las rutas de productos al iniciar una sincronización
- **THEN** la sincronización no se ejecuta, la fuente pasa a PAUSED con el motivo y se avisa al staff

#### Scenario: Reverificación periódica
- **GIVEN** una fuente PUBLIC cuya evidencia se verificó hace más de 90 días
- **WHEN** llega su próxima sincronización
- **THEN** pasa a PENDING_VERIFICATION hasta que se vuelva a verificar

#### Scenario: Pausar y reanudar
- **GIVEN** una fuente activa
- **WHEN** un administrador de plataforma la pausa o la reanuda indicando un motivo
- **THEN** cambia de estado, las sincronizaciones se detienen o se retoman, y queda auditado

#### Scenario: Dominio duplicado
- **GIVEN** un dominio que ya tiene una fuente PUBLIC
- **WHEN** se intenta registrar otra fuente PUBLIC para el mismo dominio
- **THEN** se rechaza
- **AND** sí se permite una fuente PUBLIC y una integración privada para el mismo dominio

#### Scenario: Política de sincronización
- **GIVEN** cualquier fuente
- **WHEN** se ejecuta según su política
- **THEN** las integraciones privadas reciben webhooks y una reconciliación completa cada 24 horas, y las fuentes públicas se sincronizan como máximo una vez cada 24 horas, con a lo sumo 1 solicitud por segundo, o más lento si su robots.txt indica Crawl-delay

#### Scenario: Sin rol de administrador de plataforma
- **GIVEN** un usuario sin ese rol
- **WHEN** intenta registrar, activar, pausar o ver fuentes
- **THEN** el backend lo rechaza sin revelar las fuentes

### Requirement: HU-031 Shopify
El sistema SHALL conectar tiendas Shopify mediante OAuth oficial con scopes mínimos de solo lectura, SHALL guardar las credenciales cifradas y SHALL procesar solo webhooks con firma verificada.

#### Scenario: Conectar una tienda
- **GIVEN** un proveedor asociado aprobado, con suscripción vigente, y un usuario OWNER o MANAGER
- **WHEN** inicia la conexión con su dominio myshopify.com y autoriza en Shopify
- **THEN** se valida el state, la firma HMAC del callback y que el dominio sea *.myshopify.com
- **AND** el token de acceso se guarda cifrado y la fuente queda ACTIVE con una sincronización completa en cola

#### Scenario: Scopes mínimos
- **GIVEN** cualquier conexión con Shopify
- **WHEN** se solicita autorización
- **THEN** se piden solo scopes de lectura de productos e inventario, nunca de escritura
- **AND** si los scopes otorgados no coinciden con los pedidos, la conexión no se completa

#### Scenario: Autorización rechazada o manipulada
- **GIVEN** un callback con state inválido, firma incorrecta, dominio que no es myshopify.com o autorización denegada
- **WHEN** el sistema lo procesa
- **THEN** no se guarda ningún token ni se crea la fuente

#### Scenario: Webhook con firma válida
- **GIVEN** un webhook de cambio de producto o inventario con firma HMAC válida
- **WHEN** llega
- **THEN** se encola la actualización de esa publicación, leyendo el estado actual desde la API

#### Scenario: Webhook con firma inválida
- **GIVEN** un webhook sin firma o con firma incorrecta
- **WHEN** llega
- **THEN** se responde 401 y no se procesa

#### Scenario: Webhook duplicado o fuera de orden
- **GIVEN** un webhook ya recibido, o uno más antiguo que el último procesado para esa publicación
- **WHEN** llega
- **THEN** se descarta sin cambiar datos

#### Scenario: Desinstalación de la app
- **GIVEN** una tienda que desinstala la app
- **WHEN** llega el webhook de desinstalación
- **THEN** el token se elimina, la fuente pasa a REVOKED y sus publicaciones a NOT_CURRENT, conservadas como históricas

#### Scenario: Webhooks de privacidad
- **GIVEN** un webhook customers/data_request, customers/redact o shop/redact con firma válida
- **WHEN** llega
- **THEN** se responde según corresponda: no se guardan datos de clientes de la tienda, y shop/redact elimina las credenciales y los datos de conexión de esa tienda

#### Scenario: Credenciales nunca expuestas
- **GIVEN** cualquier respuesta, log o evento de auditoría
- **WHEN** involucra una conexión Shopify
- **THEN** nunca contiene el token ni el client secret

### Requirement: HU-032 WooCommerce
El sistema SHALL conectar tiendas WooCommerce mediante el flujo oficial de autorización con claves de solo lectura, SHALL guardarlas cifradas, SHALL proteger toda llamada saliente contra SSRF y SHALL sincronizar de forma idempotente.

#### Scenario: Conectar una tienda
- **GIVEN** un proveedor asociado aprobado, con suscripción vigente, y un usuario OWNER o MANAGER
- **WHEN** ingresa la URL https de su tienda y autoriza en WooCommerce con permiso de lectura
- **THEN** se reciben las claves en el callback, se validan contra la tienda registrada y se guardan cifradas
- **AND** la fuente queda ACTIVE con una sincronización completa en cola

#### Scenario: Callback no solicitado o manipulado
- **GIVEN** un POST al callback con un token de conexión inexistente, vencido (más de 15 minutos) o ya usado, o con claves que no funcionan contra la tienda registrada
- **WHEN** llega
- **THEN** se descarta sin guardar ninguna clave

#### Scenario: Permiso excesivo
- **GIVEN** claves recibidas con permiso write o read_write
- **WHEN** se validan
- **THEN** se rechazan, no se guardan y se le pide al proveedor autorizar solo lectura

#### Scenario: Protección SSRF
- **GIVEN** una URL de tienda que no es https, o cuyo dominio resuelve a una IP privada, de loopback o link-local, o que redirige hacia una de ellas
- **WHEN** se intenta conectar o sincronizar
- **THEN** la llamada no se realiza y se informa que la URL no es válida

#### Scenario: Sincronización incremental
- **GIVEN** una tienda conectada
- **WHEN** corre la sincronización horaria
- **THEN** se leen solo los productos modificados desde la última sincronización exitosa, sin duplicar publicaciones

#### Scenario: Reconciliación diaria
- **GIVEN** una tienda conectada
- **WHEN** corre la reconciliación completa de cada 24 horas
- **THEN** se detectan los productos eliminados según HU-024

#### Scenario: Claves revocadas
- **GIVEN** una tienda que revocó las claves
- **WHEN** una sincronización recibe 401 o 403
- **THEN** la fuente pasa a REVOKED, sus publicaciones a NOT_CURRENT y se avisa al proveedor

#### Scenario: Credenciales nunca expuestas
- **GIVEN** cualquier respuesta, log o evento de auditoría
- **WHEN** involucra una conexión WooCommerce
- **THEN** nunca contiene las claves

### Requirement: HU-033 Indexación pública
El sistema SHALL indexar solo fuentes PUBLIC activas, identificándose de forma honesta, respetando robots.txt y los límites del sitio, SHALL NOT evadir ningún control de acceso, y SHALL registrar la URL y la fecha de cada publicación indexada.

#### Scenario: Solo fuentes permitidas
- **GIVEN** una fuente PUBLIC que no está en ACTIVE
- **WHEN** llega su horario de sincronización
- **THEN** no se realiza ninguna solicitud a ese sitio

#### Scenario: Identificación honesta
- **GIVEN** cualquier solicitud a una fuente pública
- **WHEN** se envía
- **THEN** usa un User-Agent fijo que identifica a DentSupply y una URL con información de contacto, sin rotar User-Agent, IP ni usar proxies

#### Scenario: robots.txt por URL
- **GIVEN** una URL que robots.txt no permite para el User-Agent de DentSupply
- **WHEN** el indexador la encuentra
- **THEN** no la solicita

#### Scenario: Controles de acceso
- **GIVEN** una respuesta 401, 403 o 429, o una página de desafío anti-bot o CAPTCHA
- **WHEN** la recibe el indexador
- **THEN** detiene la ejecución, la marca PARTIAL sin marcar publicaciones como desaparecidas y respeta Retry-After
- **AND** nunca intenta resolver el desafío, iniciar sesión ni acceder a contenido restringido

#### Scenario: Bloqueos repetidos
- **GIVEN** una fuente cuyas dos últimas ejecuciones se detuvieron por controles de acceso
- **WHEN** termina la segunda
- **THEN** la fuente pasa a PAUSED con el motivo y se avisa al staff

#### Scenario: Descubrimiento acotado
- **GIVEN** una fuente pública activa
- **WHEN** se ejecuta
- **THEN** descubre productos solo desde el sitemap declarado o una lista de URLs registrada por el staff, dentro del mismo dominio y con un máximo de 5.000 páginas por ejecución

#### Scenario: Solo datos estructurados
- **GIVEN** una página de producto
- **WHEN** se procesa
- **THEN** se extraen los datos solo de su marcado estructurado schema.org Product y Offer
- **AND** si la página no lo tiene, no se crea ninguna publicación ni se adivinan datos del HTML

#### Scenario: URL y fecha de cada publicación
- **GIVEN** una publicación indexada desde una fuente pública
- **WHEN** se guarda
- **THEN** conserva la URL exacta de la página y la fecha de la solicitud, según HU-024

#### Scenario: Protección SSRF
- **GIVEN** cualquier URL descubierta o registrada
- **WHEN** se va a solicitar
- **THEN** se aplica la protección SSRF de HU-032

### Requirement: HU-034 Precios
El sistema SHALL conservar la fecha de la última verificación de cada precio, su moneda, la situación de impuestos y su historial según HU-028, y SHALL marcar como desactualizado todo precio que no se verificó dentro del umbral de frescura de 72 horas.

#### Scenario: Verificar sin cambiar
- **GIVEN** una oferta cuyo precio no cambió
- **WHEN** una sincronización exitosa vuelve a encontrar la publicación
- **THEN** se actualiza la fecha de verificación y no se crea una entrada de historial

#### Scenario: Precio fresco
- **GIVEN** una oferta verificada hace menos de 72 horas, de una fuente cuya última sincronización no falló
- **WHEN** se muestra
- **THEN** aparece sin marca de desactualizado e indica hace cuánto se verificó

#### Scenario: Precio vencido por tiempo
- **GIVEN** una oferta verificada hace más de 72 horas
- **WHEN** se muestra
- **THEN** se marca como desactualizado con su fecha de última verificación

#### Scenario: Precio vencido por falla
- **GIVEN** una oferta de una fuente cuya última sincronización falló o fue parcial
- **WHEN** se muestra
- **THEN** se marca como desactualizado aunque no hayan pasado 72 horas

#### Scenario: Historial consultable
- **GIVEN** una oferta con cambios de precio
- **WHEN** el staff consulta su detalle de revisión
- **THEN** ve cada valor anterior con su moneda, situación de impuestos y período de vigencia
- **AND** los profesionales ven solo el precio vigente con su fecha de verificación

### Requirement: HU-035 Stock
El sistema SHALL clasificar el stock de cada oferta como CONFIRMED, REPORTED, UNKNOWN o STALE según su fuente y su frescura, y SHALL NOT presentar como disponible un stock que no esté confirmado y vigente.

#### Scenario: Stock confirmado
- **GIVEN** una oferta de una integración privada con seguimiento de inventario activo, verificada dentro de las últimas 72 horas
- **WHEN** se muestra
- **THEN** el stock es CONFIRMED y se indica «Disponible» o «Sin stock», con la aclaración de que lo confirmó la tienda del proveedor

#### Scenario: Cantidad cero o negativa
- **GIVEN** un stock confirmado con cantidad cero o negativa
- **WHEN** se muestra
- **THEN** aparece «Sin stock», nunca una cantidad negativa

#### Scenario: Stock informado
- **GIVEN** una oferta cuya fuente declara disponibilidad sin cantidad verificable, como el marcado schema.org de una fuente pública o una tienda sin seguimiento de inventario
- **WHEN** se muestra
- **THEN** el stock es REPORTED y se indica «Disponible según el proveedor», «Sin stock según el proveedor» o «Bajo pedido según el proveedor»

#### Scenario: Stock desconocido
- **GIVEN** una oferta sin ningún dato de stock
- **WHEN** se muestra
- **THEN** el stock es UNKNOWN y aparece «Stock desconocido»

#### Scenario: Stock desactualizado
- **GIVEN** una oferta con stock verificado hace más de 72 horas, o de una fuente cuya última sincronización falló o fue parcial
- **WHEN** se muestra
- **THEN** el stock es STALE, aparece «Stock desactualizado» con la fecha de la última verificación, y nunca se presenta como disponible

#### Scenario: Cantidad no expuesta
- **GIVEN** un stock confirmado con una cantidad conocida
- **WHEN** se muestra a un profesional
- **THEN** se indica disponibilidad, sin mostrar la cantidad exacta

### Requirement: HU-036 Sincronización
El sistema SHALL ejecutar las sincronizaciones como trabajos asíncronos, SHALL reintentar solo los errores transitorios, SHALL distinguir resultados completos, parciales y fallidos, y SHALL registrar cada ejecución y sus errores de forma auditable y sin secretos.

#### Scenario: Error transitorio
- **GIVEN** una sincronización que falla por timeout, error de red o respuesta 5xx
- **WHEN** el sistema la procesa
- **THEN** se reintenta con espera exponencial y variación aleatoria, hasta 5 intentos en total

#### Scenario: Límite de solicitudes
- **GIVEN** una respuesta 429 de una integración privada
- **WHEN** el sistema la procesa
- **THEN** espera lo que indique Retry-After antes de reintentar, sin superar los 5 intentos

#### Scenario: Error permanente
- **GIVEN** una falla por credenciales revocadas, tienda inexistente o permiso retirado
- **WHEN** el sistema la procesa
- **THEN** no se reintenta y la fuente cambia de estado según HU-031, HU-032 o HU-033

#### Scenario: Reintentos agotados
- **GIVEN** una sincronización que agotó sus 5 intentos
- **WHEN** termina el último
- **THEN** la ejecución queda FAILED, ninguna publicación se marca como desaparecida y se avisa al staff

#### Scenario: Error en un solo ítem
- **GIVEN** una sincronización en la que un ítem no se puede procesar
- **WHEN** el resto de los ítems sí se procesa
- **THEN** el ítem se registra con su código de error y la ejecución continúa
- **AND** si no se pudo leer alguna página completa de la fuente, la ejecución queda PARTIAL

#### Scenario: Registro de cada ejecución
- **GIVEN** cualquier ejecución
- **WHEN** termina
- **THEN** registra su estado, duración, intentos, cantidad de publicaciones creadas, actualizadas, sin cambios, inválidas y con error, y los códigos de error
- **AND** no registra credenciales, tokens ni contenido de las publicaciones

#### Scenario: Sin ejecuciones superpuestas
- **GIVEN** una fuente con una sincronización en curso
- **WHEN** se programa otra para la misma fuente
- **THEN** la segunda espera o se omite, nunca corren dos a la vez

#### Scenario: Aviso al staff
- **GIVEN** un evento que requiere avisar al staff: reintentos agotados, una fuente pausada por robots.txt o por bloqueos, o una fuente revocada
- **WHEN** ocurre
- **THEN** se envía un correo a los usuarios con rol PLATFORM_ADMIN con la fuente, el motivo y el código de referencia, sin secretos
- **AND** se envía como máximo un aviso por fuente y motivo cada 24 horas

### Requirement: HU-037 Procedencia
El sistema SHALL guardar el contenido de cada fuente exactamente como se recibió, junto con su origen técnico, antes de cualquier transformación, y SHALL poder volver a derivar todos los datos a partir de ese contenido.

#### Scenario: Original antes de transformar
- **GIVEN** un producto recibido de Shopify, WooCommerce o una fuente pública
- **WHEN** se procesa
- **THEN** se guarda primero el contenido tal como llegó (la respuesta GraphQL, el JSON de WooCommerce o el bloque schema.org), y recién después se mapea y normaliza

#### Scenario: Origen técnico
- **GIVEN** cualquier versión guardada
- **WHEN** se consulta su procedencia
- **THEN** indica el tipo de fuente, el endpoint o la URL consultada, la versión de API cuando aplica, la fecha de la solicitud, la ejecución de sincronización y la versión del mapeador del conector

#### Scenario: Volver a derivar desde el original
- **GIVEN** un error corregido en el mapeador de un conector
- **WHEN** se ejecuta el remapeo para esa fuente
- **THEN** los campos de las publicaciones se recalculan desde su contenido original más reciente, sin modificar ninguna versión guardada y respetando las correcciones manuales de HU-029

#### Scenario: Atributos no usados se conservan
- **GIVEN** un contenido original con campos que el mapeador no utiliza
- **WHEN** se guarda
- **THEN** esos campos quedan en el original, disponibles para futuros mapeos

#### Scenario: Sin datos personales de la tienda
- **GIVEN** un contenido recibido de una integración
- **WHEN** se guarda
- **THEN** no contiene datos de clientes ni de pedidos, porque las consultas solo piden productos e inventario

### Requirement: HU-038 Solicitud de proveedor
El sistema SHALL permitir a una cuenta SUPPLIER verificada enviar una solicitud comercial que queda en PENDING, y SHALL NOT otorgar ningún privilegio de proveedor hasta su aprobación.

#### Scenario: Enviar solicitud
- **GIVEN** una cuenta SUPPLIER verificada sin solicitud abierta
- **WHEN** envía razón social, RUT de la empresa, sitio web https, nombre y teléfono de contacto, plataforma de su tienda (Shopify, WooCommerce, otra o ninguna) y un mensaje opcional
- **THEN** la solicitud queda en PENDING y se avisa al staff
- **AND** la cuenta no obtiene panel, roles ni acceso a integraciones

#### Scenario: Datos inválidos
- **GIVEN** una cuenta SUPPLIER verificada
- **WHEN** omite un campo obligatorio, envía un RUT con dígito verificador inválido o un sitio que no es https
- **THEN** se rechaza con un error por campo y no se crea la solicitud

#### Scenario: Una solicitud abierta a la vez
- **GIVEN** una cuenta con una solicitud en PENDING
- **WHEN** intenta enviar otra
- **THEN** se rechaza indicando que ya tiene una solicitud en revisión

#### Scenario: Empresa ya registrada
- **GIVEN** un RUT que ya pertenece a un proveedor aprobado
- **WHEN** otra cuenta envía una solicitud con ese RUT
- **THEN** se rechaza indicando que la empresa ya está registrada y que pida acceso a su OWNER

#### Scenario: Ver y cancelar la propia solicitud
- **GIVEN** una cuenta con una solicitud
- **WHEN** la consulta o la cancela mientras está en PENDING
- **THEN** ve su estado, o queda CANCELLED y puede enviar una nueva

#### Scenario: Cuenta no autorizada
- **GIVEN** una cuenta PROFESSIONAL o una cuenta sin verificar
- **WHEN** intenta enviar una solicitud de proveedor
- **THEN** el backend lo rechaza

### Requirement: HU-039 Aprobación
El sistema SHALL permitir solo a un PLATFORM_ADMIN aprobar o rechazar solicitudes de proveedor, con auditoría, y la aprobación SHALL NOT activar una suscripción ni ningún beneficio pagado.

#### Scenario: Cola de solicitudes
- **GIVEN** solicitudes en PENDING
- **WHEN** un PLATFORM_ADMIN abre la cola
- **THEN** las ve de la más antigua a la más reciente con todos sus datos

#### Scenario: Aprobar
- **GIVEN** una solicitud en PENDING
- **WHEN** un PLATFORM_ADMIN la aprueba con una nota interna opcional
- **THEN** se crea el proveedor ASSOCIATE con los datos de la solicitud y la cuenta solicitante como OWNER
- **AND** el proveedor queda sin suscripción, por lo que su panel e integraciones no se activan hasta cumplir HU-040
- **AND** se avisa al solicitante por correo y se registra un evento de auditoría

#### Scenario: Rechazar
- **GIVEN** una solicitud en PENDING
- **WHEN** un PLATFORM_ADMIN la rechaza
- **THEN** debe escribir un motivo, que se envía al solicitante por correo
- **AND** la solicitud queda REJECTED, la cuenta puede enviar una nueva y se registra un evento de auditoría

#### Scenario: Rechazo sin motivo
- **GIVEN** un PLATFORM_ADMIN que rechaza una solicitud
- **WHEN** no indica motivo
- **THEN** se rechaza la operación y la solicitud sigue en PENDING

#### Scenario: Aprobación no implica pago
- **GIVEN** un proveedor recién aprobado
- **WHEN** aparecen sus ofertas en búsquedas
- **THEN** su clasificación y su posición son las mismas que las de cualquier proveedor, según HU-042

#### Scenario: Conflicto de interés
- **GIVEN** un PLATFORM_ADMIN que es el solicitante o tiene un rol en un proveedor
- **WHEN** intenta decidir sobre esa solicitud
- **THEN** se rechaza la operación

#### Scenario: RUT aprobado en paralelo
- **GIVEN** dos solicitudes en PENDING con el mismo RUT
- **WHEN** se aprueba la primera
- **THEN** la segunda ya no se puede aprobar y se indica que la empresa ya está registrada

#### Scenario: Sin rol de administrador
- **GIVEN** una cuenta sin rol PLATFORM_ADMIN
- **WHEN** intenta ver la cola o decidir una solicitud
- **THEN** el backend lo rechaza sin revelar la cola

### Requirement: HU-040 Suscripción
El sistema SHALL activar el panel y las integraciones privadas de un proveedor solo mientras tenga una suscripción vigente, y al vencer SHALL suspenderlos y conservar sus ofertas como históricas no vigentes, sin afectar sus fuentes públicas permitidas.

#### Scenario: Registrar un período
- **GIVEN** un proveedor aprobado
- **WHEN** un PLATFORM_ADMIN registra un período de suscripción con fecha de inicio, fecha de término (zona horaria America/Santiago) y una referencia del pago
- **THEN** el proveedor queda con suscripción vigente durante ese período y se registra un evento de auditoría

#### Scenario: Activación
- **GIVEN** un proveedor con suscripción vigente
- **WHEN** su OWNER o MANAGER entra al panel
- **THEN** puede usarlo y conectar sus integraciones privadas

#### Scenario: Sin suscripción vigente
- **GIVEN** un proveedor sin suscripción vigente
- **WHEN** un usuario del proveedor entra al panel
- **THEN** solo ve el estado de su suscripción y no puede conectar ni sincronizar integraciones
- **AND** puede igualmente desconectar sus integraciones, lo que elimina las credenciales según HU-041

#### Scenario: Vencimiento
- **GIVEN** un proveedor cuya suscripción termina, sin período de gracia
- **WHEN** pasa la fecha de término
- **THEN** sus integraciones privadas pasan a SUSPENDED y sus publicaciones a NOT_CURRENT, conservadas como históricas
- **AND** las credenciales se conservan cifradas, sin usarse
- **AND** sus fuentes públicas permitidas siguen indexándose de forma independiente

#### Scenario: Aviso previo
- **GIVEN** una suscripción vigente
- **WHEN** faltan 14 días y luego 3 días para su término
- **THEN** se envía un aviso por correo a los OWNER del proveedor

#### Scenario: Reactivación
- **GIVEN** un proveedor suspendido por vencimiento
- **WHEN** un PLATFORM_ADMIN registra un nuevo período vigente
- **THEN** sus integraciones vuelven a ACTIVE y se encola una reconciliación completa, que vuelve a dejar vigentes las publicaciones encontradas

#### Scenario: Períodos inválidos
- **GIVEN** un período con fecha de término anterior o igual a la de inicio, o que se superpone con otro período del mismo proveedor
- **WHEN** se intenta registrar
- **THEN** se rechaza

### Requirement: HU-041 Roles proveedor
El sistema SHALL asignar a las cuentas de un proveedor los roles OWNER, MANAGER o VIEWER, aislados por empresa, y SHALL permitir revocar de inmediato el acceso de personas y las credenciales de integraciones.

#### Scenario: Permisos por rol
- **GIVEN** un proveedor con miembros de cada rol
- **WHEN** usan el panel
- **THEN** el OWNER gestiona miembros e integraciones y ve la suscripción; el MANAGER conecta, desconecta y sincroniza integraciones; el VIEWER solo consulta el panel
- **AND** toda acción fuera de su rol se rechaza en el backend

#### Scenario: Invitar a un miembro
- **GIVEN** un OWNER
- **WHEN** invita a un email con un rol
- **THEN** se envía un enlace de un solo uso válido por 7 días, que solo puede aceptar una cuenta SUPPLIER verificada con ese email y sin otro proveedor

#### Scenario: Siempre un OWNER
- **GIVEN** un proveedor con un único OWNER
- **WHEN** ese OWNER intenta quitarse el rol o salir
- **THEN** se rechaza hasta que asigne otro OWNER

#### Scenario: Quitar a un miembro
- **GIVEN** un OWNER
- **WHEN** quita a un miembro o le cambia el rol
- **THEN** el cambio aplica desde la siguiente solicitud de esa persona y se registra un evento de auditoría

#### Scenario: Aislamiento entre proveedores
- **GIVEN** dos proveedores A y B
- **WHEN** un miembro de A solicita cualquier recurso de B
- **THEN** la respuesta es 404, idéntica a la de un recurso inexistente

#### Scenario: Credenciales de la empresa, no de la persona
- **GIVEN** una integración conectada por un MANAGER
- **WHEN** ese MANAGER es quitado del proveedor
- **THEN** la integración sigue funcionando, porque sus credenciales pertenecen al proveedor

#### Scenario: Revocar credenciales
- **GIVEN** una integración conectada
- **WHEN** un OWNER o MANAGER la desconecta
- **THEN** las credenciales se eliminan de inmediato, la fuente pasa a REVOKED, sus publicaciones a NOT_CURRENT, y se le indica cómo revocar también el acceso desde su tienda

### Requirement: HU-042 Neutralidad
El sistema SHALL NOT usar el estado de pago, la suscripción ni el tipo de proveedor como criterio de matching, clasificación, ranking o visibilidad, y las fuentes públicas permitidas de un proveedor SHALL funcionar con independencia de su suscripción.

#### Scenario: Matching y ranking ciegos al pago
- **GIVEN** dos conjuntos de datos idénticos, uno de un proveedor con suscripción vigente y otro de uno sin suscripción o externo
- **WHEN** se clasifican y se buscan
- **THEN** obtienen el mismo nivel de coincidencia y la misma posición relativa

#### Scenario: Cambio de suscripción sin efecto en el orden
- **GIVEN** una búsqueda con resultados
- **WHEN** un proveedor gana o pierde su suscripción, y sus publicaciones vigentes no cambian
- **THEN** el orden y la clasificación de los resultados restantes no cambian

#### Scenario: Sin ubicaciones pagadas
- **GIVEN** cualquier búsqueda
- **WHEN** se muestran los resultados
- **THEN** no existen resultados patrocinados, destacados ni ubicaciones preferentes

#### Scenario: Sin distinción visual del pago
- **GIVEN** ofertas de proveedores asociados y externos
- **WHEN** se muestran
- **THEN** no se indica cuál paga; solo se muestra el origen del dato, «datos de la tienda del proveedor» o «datos públicos del sitio», como información de confiabilidad

#### Scenario: Fuente pública independiente
- **GIVEN** un proveedor con suscripción vencida y una fuente pública permitida
- **WHEN** se indexa y se busca
- **THEN** sus publicaciones públicas siguen vigentes y se clasifican igual que las de cualquier fuente

#### Scenario: Misma oferta por dos fuentes del mismo proveedor
- **GIVEN** un proveedor cuya integración privada y cuya fuente pública traen la misma publicación para la misma variante
- **WHEN** se muestran los resultados
- **THEN** aparece una sola oferta de ese proveedor para esa variante: la verificada más recientemente y, si empatan, la de stock confirmado
