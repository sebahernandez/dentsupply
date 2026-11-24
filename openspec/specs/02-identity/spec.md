# 02-identity

## Purpose
Identidad y organizaciones: registro, sesiones, recuperación de cuenta, clínicas, invitaciones y privacidad individual de recursos de cada profesional.

## Requirements

### Requirement: HU-007 Registro local
El sistema SHALL registrar cuentas de tipo PROFESSIONAL (con especialidad odontológica) o SUPPLIER (sin especialidad) con nombre, email y contraseña segura, y SHALL exigir verificación de correo antes de permitir el acceso.

El catálogo de especialidades está definido en `docs/DECISIONS.md` (23-11-2026).

#### Scenario: Registro válido
- **GIVEN** un visitante sin cuenta
- **WHEN** elige el tipo PROFESSIONAL y envía nombre, email, especialidad válida y contraseña que cumple la política
- **THEN** se crea una cuenta PROFESSIONAL en estado no verificado
- **AND** se envía un correo con un enlace de verificación
- **AND** la respuesta es genérica («Revisa tu correo para continuar»)

#### Scenario: Registro de proveedor
- **GIVEN** un visitante sin cuenta
- **WHEN** elige el tipo SUPPLIER y envía nombre, email y contraseña que cumple la política, sin especialidad
- **THEN** se crea una cuenta SUPPLIER en estado no verificado, con la misma verificación de correo
- **AND** la cuenta solo puede enviar una solicitud de proveedor (HU-038) y, si es aprobada, usar el panel del proveedor; no puede buscar con historial, crear clínicas ni unirse a ellas

#### Scenario: Tipo de cuenta inmutable
- **GIVEN** una cuenta registrada
- **WHEN** su titular intenta cambiar el tipo de cuenta
- **THEN** se rechaza; para usar el otro tipo debe registrar otra cuenta con otro email

#### Scenario: Email ya registrado
- **GIVEN** una cuenta existente con ese email
- **WHEN** un visitante intenta registrarse con el mismo email
- **THEN** la respuesta es idéntica a la del registro válido, sin revelar que el email existe
- **AND** no se crea una segunda cuenta ni se modifica la existente

#### Scenario: Contraseña insegura
- **GIVEN** un visitante sin cuenta
- **WHEN** envía una contraseña de menos de 12 caracteres o de más de 128
- **THEN** se rechaza con un error de validación que indica la regla incumplida
- **AND** no se crea la cuenta

#### Scenario: Datos incompletos o especialidad inválida
- **GIVEN** un visitante sin cuenta
- **WHEN** omite un campo obligatorio (incluido el tipo de cuenta, o la especialidad si es PROFESSIONAL), envía un email mal formado o una especialidad fuera del catálogo
- **THEN** se rechaza con un error por campo
- **AND** no se crea la cuenta

#### Scenario: Verificación exitosa
- **GIVEN** una cuenta no verificada con un enlace emitido hace menos de 24 horas
- **WHEN** el usuario abre el enlace
- **THEN** la cuenta queda verificada y el enlace queda inutilizable

#### Scenario: Enlace vencido o ya usado
- **GIVEN** un enlace de verificación vencido o ya consumido
- **WHEN** el usuario lo abre
- **THEN** se informa que el enlace no es válido y se ofrece reenviar uno nuevo
- **AND** la cuenta no cambia de estado

#### Scenario: Acceso sin verificar
- **GIVEN** una cuenta no verificada
- **WHEN** el usuario intenta iniciar sesión con credenciales correctas
- **THEN** no se crea sesión y se ofrece reenviar el correo de verificación

#### Scenario: Registros concurrentes
- **GIVEN** dos solicitudes simultáneas con el mismo email, sin distinguir mayúsculas ni espacios
- **WHEN** el sistema las procesa
- **THEN** existe exactamente una cuenta para ese email

#### Scenario: Falla del envío de correo
- **GIVEN** el servicio de correo no está disponible
- **WHEN** un visitante completa un registro válido
- **THEN** la cuenta queda creada como no verificada y el usuario puede pedir el reenvío
- **AND** el sistema no afirma que el correo fue enviado

#### Scenario: Auditoría sin secretos
- **GIVEN** cualquier registro o verificación
- **WHEN** el sistema lo procesa
- **THEN** registra un evento de auditoría con actor, acción y resultado
- **AND** el evento no contiene la contraseña ni el token

### Requirement: HU-008 Google OIDC
El sistema SHALL permitir autenticarse con Google mediante OIDC validado y SHALL NOT vincular automáticamente una identidad de Google a una cuenta existente.

#### Scenario: Primer ingreso con Google
- **GIVEN** un usuario sin cuenta en DentSupply
- **WHEN** se autentica con Google y Google informa el email como verificado
- **THEN** se crea una cuenta verificada asociada a esa identidad de Google
- **AND** antes de usar la plataforma debe elegir el tipo de cuenta y, si es PROFESSIONAL, completar su especialidad odontológica

#### Scenario: Ingreso recurrente
- **GIVEN** una cuenta ya vinculada a una identidad de Google
- **WHEN** el usuario se autentica con esa identidad
- **THEN** se crea una sesión para esa cuenta

#### Scenario: Email de Google coincide con una cuenta local
- **GIVEN** una cuenta local existente con el mismo email, verificada o no
- **WHEN** alguien se autentica con Google usando ese email
- **THEN** no se crea sesión ni se vinculan las cuentas
- **AND** se indica que inicie sesión con su método actual y vincule Google desde su perfil

#### Scenario: Vinculación explícita
- **GIVEN** un usuario con sesión activa en su cuenta local
- **WHEN** elige vincular Google y se autentica con una identidad cuyo email coincide y está verificado
- **THEN** la identidad de Google queda asociada a su cuenta
- **AND** se registra un evento de auditoría

#### Scenario: Email de Google no verificado
- **GIVEN** Google informa el email como no verificado
- **WHEN** el usuario completa la autenticación
- **THEN** no se crea cuenta ni sesión

#### Scenario: Respuesta OIDC inválida
- **GIVEN** una respuesta de Google con state, nonce, emisor, audiencia o firma inválidos, o un token vencido
- **WHEN** el sistema la procesa
- **THEN** la rechaza sin crear cuenta ni sesión y registra el intento sin datos del token

#### Scenario: Usuario cancela en Google
- **GIVEN** un usuario que inicia el flujo con Google
- **WHEN** cancela o deniega el consentimiento
- **THEN** vuelve a la pantalla de ingreso sin cuenta ni sesión creadas

#### Scenario: Google no disponible
- **GIVEN** el proveedor de Google no responde
- **WHEN** el usuario intenta autenticarse
- **THEN** se informa que el ingreso con Google no está disponible y se ofrece el ingreso local

### Requirement: HU-009 Sesiones
El sistema SHALL crear, expirar y revocar sesiones almacenadas en base de datos, y SHALL proteger contra CSRF las operaciones que cambian estado.

#### Scenario: Inicio de sesión
- **GIVEN** una cuenta verificada
- **WHEN** el usuario se autentica correctamente
- **THEN** se crea una sesión y se entrega en una cookie HttpOnly, Secure y SameSite=Lax

#### Scenario: Expiración por inactividad
- **GIVEN** una sesión sin actividad durante más de 7 días
- **WHEN** el usuario intenta usarla
- **THEN** la sesión se rechaza y debe autenticarse de nuevo

#### Scenario: Renovación por uso
- **GIVEN** una sesión activa usada después de 24 horas desde su última renovación
- **WHEN** el usuario realiza una solicitud
- **THEN** la expiración se extiende 7 días desde ese momento

#### Scenario: Duración máxima absoluta
- **GIVEN** una sesión creada hace más de 30 días, aunque haya tenido uso continuo
- **WHEN** el usuario intenta usarla
- **THEN** la sesión se rechaza y debe autenticarse de nuevo

#### Scenario: Cerrar sesión
- **GIVEN** una sesión activa
- **WHEN** el usuario cierra sesión
- **THEN** la sesión se elimina y la cookie queda invalidada de inmediato

#### Scenario: Ver y revocar sesiones propias
- **GIVEN** un usuario con sesiones en varios dispositivos
- **WHEN** lista sus sesiones y revoca una o todas las demás
- **THEN** las sesiones revocadas dejan de ser válidas en la siguiente solicitud
- **AND** no puede ver ni revocar sesiones de otros usuarios

#### Scenario: Solicitud con origen no confiable
- **GIVEN** una solicitud que cambia estado con un Origin no permitido
- **WHEN** llega a la API
- **THEN** se rechaza sin ejecutar la operación

#### Scenario: Sesión inválida o manipulada
- **GIVEN** una cookie de sesión inexistente, revocada o con firma alterada
- **WHEN** se usa en una solicitud
- **THEN** se trata como no autenticada y no se revela el motivo

### Requirement: HU-010 Recuperación
El sistema SHALL permitir restablecer la contraseña mediante un enlace de un solo uso con caducidad, y SHALL responder igual exista o no la cuenta.

#### Scenario: Solicitud de recuperación
- **GIVEN** una cuenta local con ese email
- **WHEN** alguien solicita recuperar la contraseña
- **THEN** se envía un enlace de un solo uso válido por 1 hora
- **AND** la respuesta es genérica («Si existe una cuenta, recibirás un correo»)

#### Scenario: Email sin cuenta
- **GIVEN** un email que no corresponde a ninguna cuenta
- **WHEN** alguien solicita recuperar la contraseña
- **THEN** la respuesta es idéntica a la de una cuenta existente y no se envía ningún correo

#### Scenario: Cuenta creada solo con Google
- **GIVEN** una cuenta sin contraseña local, creada con Google
- **WHEN** alguien solicita recuperar la contraseña con ese email
- **THEN** la respuesta es la misma respuesta genérica
- **AND** al titular le llega un correo indicando que su cuenta ingresa con Google

#### Scenario: Restablecimiento exitoso
- **GIVEN** un enlace válido, sin usar y emitido hace menos de 1 hora
- **WHEN** el usuario define una nueva contraseña que cumple la política de HU-007
- **THEN** la contraseña se actualiza y el enlace queda inutilizable
- **AND** se revocan todas las sesiones activas de la cuenta
- **AND** se envía un aviso al titular informando el cambio

#### Scenario: Nueva contraseña inválida
- **GIVEN** un enlace válido
- **WHEN** el usuario define una contraseña que no cumple la política
- **THEN** se rechaza con el motivo y el enlace sigue siendo usable

#### Scenario: Enlace vencido, usado o alterado
- **GIVEN** un enlace vencido, ya consumido o con token alterado
- **WHEN** el usuario lo abre o lo envía
- **THEN** se informa que el enlace no es válido y se ofrece solicitar uno nuevo
- **AND** la contraseña no cambia

#### Scenario: Solicitudes repetidas
- **GIVEN** una cuenta con un enlace de recuperación vigente
- **WHEN** se solicita un nuevo enlace
- **THEN** el enlace anterior queda invalidado y solo el más reciente funciona

#### Scenario: Auditoría sin secretos
- **GIVEN** cualquier solicitud o restablecimiento
- **WHEN** el sistema lo procesa
- **THEN** registra un evento de auditoría sin la contraseña ni el token

### Requirement: HU-011 Perfil
El sistema SHALL permitir al titular editar su nombre y especialidad odontológica, SHALL exigir verificación del nuevo email antes de aplicar un cambio de email, y SHALL impedir que la cuenta quede sin método de acceso.

#### Scenario: Editar nombre o especialidad
- **GIVEN** un usuario con sesión activa
- **WHEN** cambia su nombre o elige otra especialidad del catálogo
- **THEN** el cambio se guarda y se registra un evento de auditoría

#### Scenario: Datos de perfil inválidos
- **GIVEN** un usuario con sesión activa
- **WHEN** envía un nombre vacío o una especialidad fuera del catálogo
- **THEN** se rechaza con un error por campo y el perfil no cambia

#### Scenario: Solicitar cambio de email
- **GIVEN** un usuario con sesión activa
- **WHEN** solicita cambiar su email y confirma su identidad con la contraseña actual, o con un ingreso con Google de los últimos 5 minutos si no tiene contraseña
- **THEN** se envía al nuevo email un enlace de un solo uso válido por 24 horas
- **AND** el email actual sigue vigente hasta que se confirme el nuevo
- **AND** al email actual le llega un aviso de la solicitud

#### Scenario: Cambio de email sin confirmar identidad
- **GIVEN** un usuario con sesión activa
- **WHEN** solicita cambiar su email con una contraseña incorrecta o con un ingreso con Google de hace más de 5 minutos
- **THEN** se rechaza la solicitud y no se envía ningún enlace

#### Scenario: Confirmar cambio de email
- **GIVEN** un enlace de cambio de email válido
- **WHEN** el usuario lo abre
- **THEN** el email de la cuenta pasa a ser el nuevo y el enlace queda inutilizable

#### Scenario: Nuevo email ya en uso
- **GIVEN** un email que ya pertenece a otra cuenta
- **WHEN** un usuario solicita cambiarse a ese email
- **THEN** la respuesta es idéntica a la de una solicitud válida y no se modifica ninguna cuenta

#### Scenario: Crear contraseña en una cuenta creada con Google
- **GIVEN** una cuenta sin contraseña local
- **WHEN** el titular solicita crear una contraseña
- **THEN** recibe en su email un enlace de un solo uso válido por 1 hora para definirla según la política de HU-007

#### Scenario: Desvincular Google con otro método disponible
- **GIVEN** una cuenta con contraseña local y Google vinculado
- **WHEN** el titular desvincula Google
- **THEN** la identidad de Google deja de dar acceso y se registra un evento de auditoría

#### Scenario: Desvincular el único método de acceso
- **GIVEN** una cuenta cuyo único método de acceso es Google
- **WHEN** el titular intenta desvincular Google
- **THEN** se rechaza y se le indica que primero cree una contraseña

#### Scenario: Perfil ajeno
- **GIVEN** un usuario con sesión activa
- **WHEN** intenta leer o editar el perfil de otro usuario
- **THEN** el backend lo rechaza sin revelar si ese usuario existe

### Requirement: HU-012 Crear clínica
El sistema SHALL permitir a un profesional verificado crear una clínica, de la que queda como administrador, y SHALL NOT transferir a la clínica la propiedad de sus recursos privados.

#### Scenario: Crear clínica
- **GIVEN** un profesional con cuenta verificada y especialidad completa
- **WHEN** crea una clínica con un nombre válido
- **THEN** la clínica queda creada y el creador es su miembro con rol ADMIN
- **AND** se registra un evento de auditoría

#### Scenario: Cuenta de proveedor
- **GIVEN** una cuenta SUPPLIER
- **WHEN** intenta crear una clínica
- **THEN** el backend lo rechaza sin crear nada

#### Scenario: RUT de la clínica
- **GIVEN** un profesional que crea o edita una clínica
- **WHEN** informa un RUT
- **THEN** se valida su dígito verificador y se rechaza si no es válido
- **AND** el RUT puede omitirse y no se exige que sea único

#### Scenario: Recursos privados no se transfieren
- **GIVEN** un profesional con búsquedas, listas, documentos y RFQ propios
- **WHEN** crea una clínica o se une a una
- **THEN** esos recursos siguen siendo de su propiedad y ningún miembro de la clínica puede verlos

#### Scenario: Asignar otro administrador
- **GIVEN** un ADMIN de la clínica
- **WHEN** asigna el rol ADMIN a otro miembro
- **THEN** ese miembro pasa a ser ADMIN y se registra un evento de auditoría

#### Scenario: Último administrador
- **GIVEN** una clínica con un único ADMIN
- **WHEN** ese ADMIN intenta quitarse el rol o salir de la clínica
- **THEN** se rechaza hasta que asigne otro ADMIN

#### Scenario: Usuario no autorizado
- **GIVEN** un usuario sin verificar, o un miembro sin rol ADMIN
- **WHEN** intenta crear la clínica o asignar roles, según corresponda
- **THEN** el backend lo rechaza sin modificar nada

#### Scenario: Datos inválidos
- **GIVEN** un profesional verificado
- **WHEN** envía un nombre vacío o de más de 120 caracteres
- **THEN** se rechaza con un error por campo y no se crea la clínica

### Requirement: HU-013 Invitaciones
El sistema SHALL permitir a un ADMIN invitar por correo a una clínica mediante un enlace de un solo uso con caducidad, y aceptar la invitación SHALL NOT conceder acceso a datos privados de ningún miembro.

#### Scenario: Enviar invitación
- **GIVEN** un ADMIN de la clínica
- **WHEN** invita a un email con rol MEMBER o ADMIN
- **THEN** se envía un enlace de un solo uso válido por 7 días
- **AND** la invitación aparece como pendiente en el panel de la clínica
- **AND** la respuesta es la misma exista o no una cuenta con ese email

#### Scenario: Aceptar con la cuenta correcta
- **GIVEN** una invitación vigente
- **WHEN** el invitado la acepta con sesión iniciada en una cuenta verificada con el mismo email invitado
- **THEN** pasa a ser miembro con el rol indicado y el enlace queda inutilizable
- **AND** no obtiene acceso a búsquedas, listas, documentos ni RFQ de otros miembros

#### Scenario: Invitación a una cuenta de proveedor
- **GIVEN** una invitación vigente a un email que pertenece a una cuenta SUPPLIER
- **WHEN** esa cuenta intenta aceptarla
- **THEN** se rechaza indicando que solo las cuentas de profesional pueden unirse a una clínica, y la invitación sigue pendiente

#### Scenario: Invitado sin cuenta
- **GIVEN** una invitación vigente a un email sin cuenta
- **WHEN** el invitado abre el enlace
- **THEN** se le ofrece registrarse, y tras verificar su email puede aceptar la invitación si sigue vigente

#### Scenario: Aceptar con otra cuenta
- **GIVEN** una invitación vigente
- **WHEN** alguien intenta aceptarla con sesión iniciada en una cuenta de otro email
- **THEN** se rechaza y la invitación sigue pendiente

#### Scenario: Rechazar invitación
- **GIVEN** una invitación vigente
- **WHEN** el invitado la rechaza
- **THEN** la invitación queda cerrada y el ADMIN ve que fue rechazada

#### Scenario: Revocar o reenviar
- **GIVEN** una invitación pendiente
- **WHEN** un ADMIN la revoca o la reenvía
- **THEN** el enlace anterior queda inutilizable y, si se reenvió, solo el nuevo funciona

#### Scenario: Enlace vencido, usado o alterado
- **GIVEN** un enlace de invitación vencido, revocado, ya usado o alterado
- **WHEN** alguien lo abre
- **THEN** se informa que la invitación no es válida y no se crea ninguna membresía

#### Scenario: Ya es miembro
- **GIVEN** un email que ya pertenece a un miembro de la clínica
- **WHEN** un ADMIN intenta invitarlo
- **THEN** se rechaza indicando que ya es miembro

#### Scenario: Usuario no autorizado
- **GIVEN** un miembro sin rol ADMIN o un usuario ajeno a la clínica
- **WHEN** intenta invitar, revocar o ver invitaciones
- **THEN** el backend lo rechaza sin revelar datos de la clínica

### Requirement: HU-014 Multimembresía
El sistema SHALL permitir que un profesional pertenezca a varias clínicas a la vez, y la revocación de una membresía SHALL eliminar sus permisos en esa clínica sin afectar su cuenta ni sus datos personales.

#### Scenario: Pertenecer a varias clínicas
- **GIVEN** un profesional miembro de una clínica
- **WHEN** acepta una invitación de otra clínica
- **THEN** es miembro de ambas, con un rol independiente en cada una

#### Scenario: Roles independientes por clínica
- **GIVEN** un profesional que es ADMIN en la clínica A y MEMBER en la clínica B
- **WHEN** intenta administrar la clínica B
- **THEN** el backend lo rechaza, porque los permisos se evalúan por clínica

#### Scenario: ADMIN quita a un miembro
- **GIVEN** un ADMIN de la clínica
- **WHEN** quita a un miembro, aunque sea otro ADMIN, siempre que quede al menos un ADMIN
- **THEN** ese miembro pierde los permisos de esa clínica desde su siguiente solicitud
- **AND** conserva su cuenta, sus otras membresías y todos sus recursos privados
- **AND** se registra un evento de auditoría

#### Scenario: Salir voluntariamente
- **GIVEN** un miembro de la clínica que no es su único ADMIN
- **WHEN** decide salir
- **THEN** deja de ser miembro y conserva su cuenta y sus recursos privados

#### Scenario: Volver a una clínica
- **GIVEN** un profesional que fue quitado o salió de una clínica
- **WHEN** quiere volver
- **THEN** necesita una nueva invitación, y la membresía anterior no se reactiva sola

#### Scenario: Usuario no autorizado
- **GIVEN** un miembro sin rol ADMIN o un usuario ajeno a la clínica
- **WHEN** intenta quitar a un miembro
- **THEN** el backend lo rechaza sin modificar nada

### Requirement: HU-015 Privacidad
El sistema SHALL tratar las búsquedas, documentos, listas y RFQ como privados de su titular, incluso frente a administradores de clínicas, y el panel de clínica SHALL mostrar solo miembros e invitaciones, sin métricas de actividad.

#### Scenario: Titular accede a sus recursos
- **GIVEN** un profesional con recursos propios
- **WHEN** los lista o abre
- **THEN** obtiene solo los recursos de los que es titular

#### Scenario: Acceso a un recurso ajeno
- **GIVEN** un recurso de otro profesional, aunque ambos sean de la misma clínica y quien consulta sea ADMIN
- **WHEN** alguien lo solicita por su identificador
- **THEN** la respuesta es 404, idéntica a la de un recurso inexistente

#### Scenario: Listados filtrados por titular
- **GIVEN** varios profesionales con recursos en la misma clínica
- **WHEN** cualquiera de ellos lista búsquedas, documentos, listas o RFQ
- **THEN** el resultado incluye solo sus propios recursos, sin importar sus filtros o parámetros

#### Scenario: Contenido del panel de clínica
- **GIVEN** un ADMIN de la clínica
- **WHEN** abre el panel de la clínica
- **THEN** ve de cada miembro solo su nombre, email, especialidad, rol y fecha de ingreso, más las invitaciones pendientes
- **AND** no ve último acceso, cantidad de búsquedas ni ninguna otra métrica de actividad

#### Scenario: Identificadores no adivinables
- **GIVEN** cualquier recurso privado
- **WHEN** se expone su identificador
- **THEN** es un UUID aleatorio, no un número secuencial

#### Scenario: Logs y auditoría sin contenido privado
- **GIVEN** cualquier operación sobre un recurso privado
- **WHEN** se registra en logs o auditoría
- **THEN** se registran identificadores y acción, pero no el contenido del recurso

#### Scenario: Prueba de aislamiento
- **GIVEN** dos profesionales A y B de la misma clínica, con B como ADMIN
- **WHEN** se ejecuta la suite de aislamiento contra cada endpoint de recursos privados
- **THEN** ningún endpoint devuelve a B datos de A
