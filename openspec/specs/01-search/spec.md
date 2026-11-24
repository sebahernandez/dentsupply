# 01-search

## Purpose
Búsqueda de insumos odontológicos: prueba anónima de dos búsquedas, búsqueda autenticada con historial privado y clasificación EXACT/POSSIBLE/ALTERNATIVE.

## Requirements

### Requirement: HU-001 Prueba anónima
El sistema SHALL permitir a un visitante anónimo exactamente dos búsquedas válidas, una sola vez y sin renovación, SHALL bloquear la tercera y SHALL consumir el cupo de forma atómica.

#### Scenario: Primera y segunda búsqueda
- **GIVEN** un visitante anónimo sin búsquedas consumidas
- **WHEN** realiza una búsqueda válida
- **THEN** obtiene resultados y su cupo restante baja de 2 a 1, y luego de 1 a 0
- **AND** la respuesta informa el cupo restante

#### Scenario: Tercera búsqueda bloqueada
- **GIVEN** un visitante anónimo con el cupo agotado
- **WHEN** intenta otra búsqueda
- **THEN** no se ejecuta la búsqueda y se le invita a registrarse
- **AND** la consulta queda pendiente para HU-002

#### Scenario: Sin renovación
- **GIVEN** un visitante anónimo con el cupo agotado hace más de 30 días
- **WHEN** intenta buscar
- **THEN** sigue bloqueado: el cupo no se renueva

#### Scenario: Qué cuenta como búsqueda válida
- **GIVEN** un visitante anónimo con cupo disponible
- **WHEN** envía una consulta de menos de 2 caracteres útiles, la búsqueda falla por un error del sistema, o la búsqueda no devuelve ningún resultado
- **THEN** el cupo no se consume

#### Scenario: Repetir o paginar no consume
- **GIVEN** un visitante anónimo que ya consumió cupo con una consulta
- **WHEN** pide otra página de esa misma consulta o la repite
- **THEN** obtiene los resultados sin consumir cupo adicional

#### Scenario: Consumo atómico
- **GIVEN** un visitante anónimo con 1 búsqueda restante
- **WHEN** envía varias búsquedas válidas distintas al mismo tiempo
- **THEN** exactamente una se ejecuta y las demás quedan bloqueadas

#### Scenario: Borrar cookies
- **GIVEN** una red que ya alcanzó el tope de 10 búsquedas anónimas válidas en las últimas 24 horas
- **WHEN** un visitante sin cookie, o con una cookie nueva, intenta buscar desde esa red
- **THEN** la búsqueda se bloquea igual que una tercera búsqueda

#### Scenario: Cookie manipulada
- **GIVEN** una cookie de visitante con firma inválida
- **WHEN** se usa en una búsqueda
- **THEN** se trata como un visitante nuevo, sujeto al tope por red

#### Scenario: Usuario autenticado
- **GIVEN** un profesional con sesión activa
- **WHEN** busca
- **THEN** no se le aplica el cupo anónimo

#### Scenario: IP no almacenada en claro
- **GIVEN** cualquier búsqueda anónima
- **WHEN** se registra el consumo
- **THEN** la IP se guarda solo como hash con secreto, nunca en claro, y se elimina a los 30 días

### Requirement: HU-002 Continuidad tras registro
El sistema SHALL conservar temporalmente la consulta que un visitante anónimo no pudo ejecutar y SHALL ofrecerle ejecutarla una vez que su autenticación esté confirmada.

#### Scenario: Consulta pendiente al agotar el cupo
- **GIVEN** un visitante anónimo con el cupo agotado
- **WHEN** intenta una búsqueda
- **THEN** la consulta se guarda como pendiente, asociada a su cookie de visitante, por 24 horas
- **AND** se le invita a registrarse o iniciar sesión

#### Scenario: Retomar tras registro y verificación
- **GIVEN** un visitante con una consulta pendiente vigente
- **WHEN** se registra, verifica su email e inicia sesión en el mismo navegador
- **THEN** se le ofrece «Continuar con tu búsqueda» mostrando la consulta
- **AND** al aceptar se ejecuta y queda en su historial privado

#### Scenario: Retomar con Google
- **GIVEN** un visitante con una consulta pendiente vigente
- **WHEN** ingresa con Google y completa su especialidad
- **THEN** se le ofrece continuar con la búsqueda igual que en el registro local

#### Scenario: No se ejecuta sola
- **GIVEN** un usuario recién autenticado con una consulta pendiente
- **WHEN** llega a la plataforma
- **THEN** la búsqueda no se ejecuta hasta que él la acepte, y puede descartarla

#### Scenario: Solo una consulta pendiente
- **GIVEN** un visitante con una consulta pendiente
- **WHEN** intenta otra búsqueda bloqueada
- **THEN** la nueva consulta reemplaza a la anterior

#### Scenario: Consulta vencida
- **GIVEN** una consulta pendiente guardada hace más de 24 horas
- **WHEN** el usuario se autentica
- **THEN** no se le ofrece y la consulta ya no existe

#### Scenario: Uso único
- **GIVEN** una consulta pendiente que fue ejecutada o descartada
- **WHEN** cualquier cuenta se autentica después en ese navegador
- **THEN** ya no se ofrece

#### Scenario: Sin autenticación confirmada
- **GIVEN** un visitante con una consulta pendiente que se registró pero no verificó su email
- **WHEN** intenta retomarla
- **THEN** no se ejecuta hasta que inicie sesión con una cuenta verificada

### Requirement: HU-003 Búsqueda autenticada
El sistema SHALL permitir a un profesional autenticado buscar productos del catálogo por nombre, marca, código y atributos, con resultados paginados, y SHALL guardar cada búsqueda en su historial privado.

#### Scenario: Búsqueda por texto
- **GIVEN** un profesional autenticado
- **WHEN** busca un texto que aparece en el nombre, la marca o los atributos de un producto
- **THEN** obtiene esos productos ordenados por relevancia
- **AND** la búsqueda no distingue mayúsculas, tildes ni errores de tipeo leves

#### Scenario: Búsqueda por código
- **GIVEN** un producto con código de fabricante, SKU o código de barras conocido
- **WHEN** el profesional busca ese código exacto
- **THEN** ese producto aparece primero

#### Scenario: Filtros
- **GIVEN** una búsqueda con resultados
- **WHEN** el profesional filtra por marca o por un atributo disponible
- **THEN** solo ve los resultados que cumplen todos los filtros aplicados

#### Scenario: Paginación
- **GIVEN** una búsqueda con más de 20 resultados
- **WHEN** el profesional navega las páginas
- **THEN** recibe 20 resultados por página, sin repetidos ni omitidos entre páginas, y el total de resultados

#### Scenario: Ranking neutral
- **GIVEN** productos ofrecidos por proveedores asociados de pago y por proveedores externos
- **WHEN** el profesional busca
- **THEN** el orden depende solo de la relevancia, nunca de si el proveedor paga

#### Scenario: Sin resultados
- **GIVEN** una búsqueda que no coincide con ningún producto
- **WHEN** se ejecuta
- **THEN** se informa que no hay resultados, sin sugerir productos inventados

#### Scenario: Consulta inválida
- **GIVEN** un profesional autenticado
- **WHEN** envía una consulta de menos de 2 caracteres útiles o de más de 200
- **THEN** se rechaza con un error de validación y no se guarda en el historial

#### Scenario: Historial privado
- **GIVEN** un profesional que ejecutó búsquedas
- **WHEN** abre su historial
- **THEN** ve sus búsquedas con texto, filtros, fecha y cantidad de resultados, de la más reciente a la más antigua
- **AND** ningún otro usuario, ni el ADMIN de su clínica, puede verlas

#### Scenario: Paginar no duplica el historial
- **GIVEN** una búsqueda ya ejecutada
- **WHEN** el profesional pide otras páginas de esa misma búsqueda
- **THEN** no se crean entradas nuevas en el historial

#### Scenario: Repetir desde el historial
- **GIVEN** una entrada del historial
- **WHEN** el profesional la vuelve a ejecutar
- **THEN** se ejecuta con los datos actuales del catálogo y se registra como una búsqueda nueva

#### Scenario: Borrar historial
- **GIVEN** un profesional con historial
- **WHEN** borra una entrada o todo su historial
- **THEN** esas entradas dejan de existir y no se pueden recuperar

### Requirement: HU-004 Clasificación visible
El sistema SHALL mostrar en cada resultado su nivel de coincidencia (EXACT, POSSIBLE o ALTERNATIVE) junto con la evidencia, las diferencias y la vigencia de la información, según las reglas de clasificación de HU-027 y de frescura de HU-034 y HU-035.

#### Scenario: Nivel siempre visible
- **GIVEN** una búsqueda con resultados
- **WHEN** se muestran
- **THEN** cada oferta indica su nivel con una etiqueta y una explicación breve en lenguaje simple

#### Scenario: Evidencia de la coincidencia
- **GIVEN** una oferta clasificada
- **WHEN** el profesional consulta su detalle
- **THEN** ve en qué se basa la clasificación, por ejemplo un código coincidente o los atributos comparados

#### Scenario: Diferencias en POSSIBLE
- **GIVEN** una oferta POSSIBLE
- **WHEN** se muestra
- **THEN** se destacan los atributos que difieren o que no se pudieron confirmar respecto del producto buscado

#### Scenario: ALTERNATIVE separada y advertida
- **GIVEN** resultados que incluyen ofertas ALTERNATIVE
- **WHEN** se muestran
- **THEN** aparecen separadas de las EXACT y POSSIBLE, con la advertencia de que no son un equivalente clínico y que el profesional debe evaluarlas

#### Scenario: Nada preseleccionado salvo EXACT
- **GIVEN** resultados con ofertas POSSIBLE o ALTERNATIVE
- **WHEN** el profesional agrega productos a una lista o comparación
- **THEN** las POSSIBLE y ALTERNATIVE nunca vienen seleccionadas por defecto y requieren su aprobación explícita según HU-046

#### Scenario: Vigencia y fuente visibles
- **GIVEN** una oferta con precio o stock
- **WHEN** se muestra
- **THEN** indica la fuente y la fecha de la última verificación
- **AND** si la información está desactualizada según HU-034 y HU-035, se marca como tal

#### Scenario: Precio desconocido
- **GIVEN** una oferta sin precio conocido
- **WHEN** se muestra
- **THEN** aparece «Precio por consultar» y nunca un precio estimado o inventado

#### Scenario: Stock desconocido
- **GIVEN** una oferta sin stock informado
- **WHEN** se muestra
- **THEN** se indica que el stock es desconocido, sin asumir disponibilidad

### Requirement: HU-005 Contacto comercial
El sistema SHALL mostrar los canales de contacto que el proveedor tenga registrados para una oferta, SHALL abrirlos solo por acción explícita del usuario y SHALL NOT afirmar que un mensaje fue enviado o recibido.

#### Scenario: Canales disponibles
- **GIVEN** una oferta de un proveedor con canales registrados
- **WHEN** el usuario abre el detalle de la oferta
- **THEN** ve solo los canales que existen para ese proveedor: WhatsApp, correo, teléfono o la página del producto

#### Scenario: Proveedor sin canales
- **GIVEN** un proveedor sin canales registrados
- **WHEN** se muestra su oferta
- **THEN** se indica que no tiene canal de contacto registrado, sin inventar uno

#### Scenario: Apertura solo por acción del usuario
- **GIVEN** una oferta con canales
- **WHEN** el usuario no hace clic en ningún canal
- **THEN** no se abre ningún enlace ni se contacta al proveedor

#### Scenario: Mensaje prellenado editable
- **GIVEN** un usuario que elige WhatsApp o correo
- **WHEN** se abre la aplicación correspondiente
- **THEN** el mensaje viene prellenado con el nombre del producto y su código, sin datos personales del usuario, y él puede editarlo antes de enviarlo

#### Scenario: No afirmar envío
- **GIVEN** un usuario que abrió un canal de contacto
- **WHEN** vuelve a la plataforma
- **THEN** se indica que se abrió el canal, nunca que el mensaje fue enviado o recibido

#### Scenario: Enlaces seguros
- **GIVEN** un canal registrado con un enlace que no es https, mailto, tel ni WhatsApp
- **WHEN** se muestra la oferta
- **THEN** ese canal no se muestra, y los enlaces externos se abren sin exponer la página de origen

#### Scenario: Visitante anónimo
- **GIVEN** un visitante anónimo que obtuvo resultados con su cupo
- **WHEN** abre el detalle de una oferta
- **THEN** ve los mismos canales de contacto que un usuario autenticado

#### Scenario: Sin registro de clics por usuario
- **GIVEN** cualquier usuario que abre un canal de contacto
- **WHEN** el sistema procesa la acción
- **THEN** no se guarda qué usuario contactó a qué proveedor

### Requirement: HU-006 Errores y trazabilidad
El sistema SHALL informar la cobertura parcial y las fallas de una búsqueda tal como ocurrieron, SHALL distinguir una falla de una búsqueda sin resultados, y SHALL NOT inventar precios, stock ni resultados.

#### Scenario: Fuentes con sincronización fallida
- **GIVEN** una búsqueda cuyos resultados incluyen fuentes cuya última sincronización falló
- **WHEN** se muestran los resultados
- **THEN** se avisa que la cobertura puede estar incompleta y se nombran esas fuentes
- **AND** sus ofertas se muestran con la fecha de su última verificación exitosa, marcadas como desactualizadas según HU-034 y HU-035

#### Scenario: Falla de la búsqueda
- **GIVEN** que la búsqueda no puede ejecutarse por un error del sistema
- **WHEN** el usuario busca
- **THEN** se muestra un mensaje de error con la opción de reintentar
- **AND** nunca se muestra como «sin resultados»

#### Scenario: Falla distinta de sin resultados
- **GIVEN** una búsqueda que se ejecutó sin errores y no encontró productos
- **WHEN** se muestra
- **THEN** se informa «sin resultados», distinguible de un error

#### Scenario: Código de referencia
- **GIVEN** cualquier error mostrado al usuario
- **WHEN** se muestra
- **THEN** incluye el request id del evento como código de referencia para soporte, sin exponer detalles técnicos

#### Scenario: Logs sin contenido de la búsqueda
- **GIVEN** cualquier búsqueda, exitosa o fallida
- **WHEN** se registra en los logs
- **THEN** se registran identificador, duración, cantidad de resultados y resultado, pero no el texto buscado

#### Scenario: Sin datos inventados
- **GIVEN** ofertas con precio o stock ausentes
- **WHEN** se muestran, incluso en cobertura parcial
- **THEN** se aplican «Precio por consultar» y «Stock desconocido» según HU-004, nunca un valor estimado
