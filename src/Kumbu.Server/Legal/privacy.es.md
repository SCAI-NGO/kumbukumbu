# Declaración de privacidad

Esta declaración explica qué guarda este servidor de Kumbu² sobre ti, para qué y durante cuánto tiempo. Kumbu² es software libre; este servidor lo gestiona el operador indicado en el aviso legal, responsable de tus datos según el Reglamento General de Protección de Datos (RGPD).

<!-- if:contact -->
Para preguntas y solicitudes sobre tus datos, escribe a {{contact}}.
<!-- end -->
<!-- if:nocontact -->
Para preguntas y solicitudes sobre tus datos, dirígete al operador indicado en el aviso legal.
<!-- end -->

## Qué se guarda y para qué

**Tu cuenta.** Tu nombre de usuario, tu nombre visible, tu rol, cuándo se creó la cuenta y cuándo iniciaste sesión por última vez. Tu contraseña nunca se guarda, solo lo necesario para comprobarla. Esto es necesario para prestar el servicio que usas (art. 6, apdo. 1, letra b del RGPD).

**Tus notas y archivos.** Se guardan cifrados, con claves que solo pueden abrir tu contraseña, tus sesiones y las claves y conexiones que creas. Su contenido, sus nombres y sus rutas no se pueden leer en la base de datos, ni siquiera el operador. Quién comparte una bóveda con quién, y desde cuándo, se guarda sin cifrar para que compartir funcione.

**Unidades.** Si añades una unidad, este servidor obtiene sus archivos de tu servidor WebDAV, por ejemplo un Nextcloud, con el acceso que guardaste, y solo conserva un índice cifrado de ellos. Si además permites cambios, conserva una copia cifrada de lo que cambia o elimina allí, durante 30 días o, si así lo eliges, hasta 90; puedes eliminar esas copias de inmediato. Un registro de estos cambios (cuándo, qué archivo, por quién) se conserva hasta que elimines tu cuenta. Solo tú puedes leer las copias y el registro, no el operador.

**Tus sesiones.** Al iniciar sesión se crea una cookie, `__Host-kumbu_session`. Contiene un secreto aleatorio y es estrictamente necesaria para iniciar sesión. Una sesión termina tras 30 minutos sin uso y como máximo a las 12 horas; si eliges mantener la sesión iniciada, tras 7 días sin uso y como máximo a los 30 días. De cada sesión el servidor guarda cuándo se usó por última vez y el tipo de navegador y sistema («Firefox on Linux»), deducido de lo que envía tu navegador, que no se guarda, para que puedas ver y cerrar tus sesiones en Ajustes.

<!-- if:publish -->
**Notas publicadas.** Abrir el enlace de una nota o habilidad publicada crea una cookie, `kumbu_reader` o `kumbu_skill`, que solo contiene el código del enlace y solo se envía a esa página.
<!-- end -->

**Actividad.** Para cada bóveda, el servidor cuenta cuántos archivos escribieron por hora sus personas y sus agentes, durante {{activityDays}} días. Los recuentos están cifrados con la clave de la bóveda: solo quien tiene acceso a ella puede leerlos.

**Direcciones IP.** Kumbu² no lleva ningún registro de accesos ni escribe direcciones IP en disco. Guarda tu dirección en memoria unos minutos para limitar los inicios de sesión fallidos e intentos parecidos, lo que protege las cuentas frente a intentos de adivinar (art. 6, apdo. 1, letra f del RGPD).

<!-- if:accessrequests -->
**Solicitudes de acceso.** Si pides acceso con el formulario de la página de inicio de sesión, el servidor guarda tu nombre, tu dirección de correo y tu mensaje, para que un administrador decida si te invita (art. 6, apdo. 1, letra b del RGPD). Solo los administradores pueden leerlos. Una solicitud respondida se borra al momento, una sin responder a los {{accessRequestDays}} días. Si te invitan, tu nombre pasa a ser la nota de la invitación, y el administrador te escribe desde su propio correo.
<!-- end -->

**En tu dispositivo.** La aplicación guarda tus preferencias (idioma, tema, tamaño del texto, ancho de los paneles, cómo ordenaste una tabla o plegaste un bloque) en el almacenamiento de tu navegador, y sus propios archivos en la caché del navegador, para arrancar rápido. Si activas el modo sin conexión (Ajustes, Este dispositivo), una copia cifrada de las bóvedas que elijas queda en tu navegador.
<!-- if:python -->
Los bloques de Python se ejecutan solo en tu navegador: su código y sus datos no van ni al servidor ni a ningún otro sitio.
<!-- end -->

<!-- if:novoice -->
**Sin rastreo.** Kumbu² usa solo las cookies de arriba, estrictamente necesarias. No tiene analítica, ni publicidad, ni rastreo, y no carga nada de otros servidores, ni fuentes, ni scripts, ni imágenes: el navegador solo puede conectarse a este servidor. Por eso no pide consentimiento para cookies.
<!-- end -->
<!-- if:voice -->
**Sin rastreo.** Kumbu² usa solo las cookies de arriba, estrictamente necesarias. No tiene analítica, ni publicidad, ni rastreo, y no carga nada de otros servidores, ni fuentes, ni scripts, ni imágenes: el navegador solo se conecta a este servidor y, mientras dictas o haces que se lea una nota en voz alta, a ElevenLabs (ver abajo). Por eso no pide consentimiento para cookies.
<!-- end -->

## Cuándo salen datos de este servidor

Solo cuando tú o el operador lo decidís:

- **Tus agentes y aplicaciones.** Un asistente de IA u otra aplicación que conectas con una clave o una conexión lee y escribe lo que le permites. Lo que haga con esos datos depende de su proveedor, al que tú elegiste.
- **Compartir.** Una bóveda que compartes la pueden leer aquellos con quienes la compartes; una nota que publicas, cualquiera con su enlace.
<!-- if:curl -->
- **Obtener datos de la web.** Si permites a un agente obtener datos de la web, este servidor pide a los sitios que introdujiste, con las claves que guardaste, lo que el agente indica. Los sitios ven la petición llegar desde este servidor. Un registro de las peticiones (quién, cuándo, qué sitio, cuánto) se guarda 90 días.
<!-- end -->
<!-- if:embeddings -->
- **Búsqueda semántica con un proveedor externo.** Por defecto, la búsqueda se ejecuta en este servidor. Si el propietario de una bóveda, o el operador, eligió un proveedor externo para ella, el texto de sus notas y sus búsquedas van a ese proveedor.
<!-- end -->
<!-- if:aiactions -->
- **Acciones de IA.** Cuando ejecutas una acción de IA, aquello con lo que trabaja va de este servidor al proveedor del modelo que la ejecuta: el texto de una nota o la parte seleccionada, las notas enlazadas que añadiste, el glosario de la bóveda y el tuyo, una imagen o las páginas de un PDF. Nada sale antes de que inicies una. Lo que el proveedor hace con ello lo dice su propia política de privacidad. El borrador de las notas hechas a partir de un PDF se guarda cifrado, de modo que solo tú puedes abrirlo, hasta que lo guardes o lo elimines, y como máximo 30 días desde el último paso de la lectura.
<!-- end -->
<!-- if:voice -->
- **Dictado y lectura en voz alta.** Mientras dictas, el sonido de tu micrófono va de tu navegador directamente a ElevenLabs (ElevenLabs Inc.), que lo convierte en texto; mientras haces que se lea una nota, su texto va allí y vuelve como voz. La dirección IP de tu navegador va con ello. No se envía nada mientras no hagas ninguna de las dos cosas, y nada pasa por este servidor.
<!-- end -->
<!-- if:voiceus -->
  ElevenLabs lo procesa fuera de la UE, sobre todo en EE. UU.
<!-- end -->
<!-- if:voiceeu -->
  ElevenLabs lo procesa en la UE.
<!-- end -->
<!-- if:voicein -->
  ElevenLabs lo procesa en la India.
<!-- end -->
<!-- if:voicesg -->
  ElevenLabs lo procesa en Singapur.
<!-- end -->
<!-- if:voicezero -->
  El operador hace que ElevenLabs no guarde nada (modo de retención cero).
<!-- end -->
<!-- if:voicelogged -->
  ElevenLabs lo guarda según su propia política de privacidad.
<!-- end -->
<!-- if:marketplaces -->
- **Mercados de habilidades.** Cuando los exploras, el servidor obtiene listas de habilidades de GitHub. No se envía nada sobre ti.
<!-- end -->

## Durante cuánto tiempo

Tus datos se guardan mientras exista tu cuenta. Al borrar tu cuenta se borran con ella tus bóvedas, claves, conexiones y sesiones; si quieres, los miembros de una bóveda que compartes la conservan 7 días más, solo para leer. Una nota borrada queda 30 días en la papelera, cada nota conserva sus últimas 10 versiones y los puntos de control se quedan hasta que los quites. Las copias de seguridad del operador pueden contener datos mientras se conserven.

## Tus derechos

Tienes derecho de acceso, rectificación, supresión, limitación del tratamiento, portabilidad y oposición (art. 15 a 21 del RGPD). Gran parte puedes hacerla tú: exportar tus bóvedas (Ajustes, Cuenta, Datos), cambiar o borrar notas y borrar tu cuenta. Para todo lo demás, dirígete al operador. También tienes derecho a presentar una reclamación ante una autoridad de control de protección de datos, en particular en el Estado miembro de la UE donde vives o trabajas.
