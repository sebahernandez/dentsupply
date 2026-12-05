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

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «analítica agregada»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-056 Vencimiento
El sistema SHALL cumplir: Suspender funciones privadas y sincronización; históricos no vigentes; fuente pública independiente si permitida.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «vencimiento»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-057 Solicitudes
El sistema SHALL cumplir: Administrador revisa, aprueba o rechaza proveedores con auditoría.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «solicitudes»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-058 Fuentes
El sistema SHALL cumplir: Administrador suspende fuentes, controla permisos y sincronizaciones.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «fuentes»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-059 Auditoría
El sistema SHALL cumplir: Registrar roles, aprobaciones, suscripciones y errores sin secretos.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «auditoría»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.

### Requirement: HU-060 Aislamiento
El sistema SHALL cumplir: No exponer documentos, búsquedas, listas o RFQ privados a proveedores ni administradores de clínicas.

**Pruebas mínimas:** flujo válido, rechazo por permisos, datos incompletos, idempotencia o concurrencia cuando aplique, auditoría y regresión.

#### Scenario: Flujo válido
- **GIVEN** un actor autorizado y datos válidos
- **WHEN** realiza «aislamiento»
- **THEN** el sistema cumple el requisito y persiste un resultado trazable.

#### Scenario: Acceso denegado
- **GIVEN** un actor sin permisos o recurso ajeno
- **WHEN** intenta la operación
- **THEN** el backend deniega el acceso sin revelar datos.

#### Scenario: Datos incompletos o dependencia fallida
- **GIVEN** datos incompletos o dependencia fallida
- **WHEN** se procesa la operación
- **THEN** informa el estado real sin inventar información.
