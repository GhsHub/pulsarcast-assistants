# PulsarCast: CLI y plugin para Codex

Node.js 20 o posterior. El paquete no tiene dependencias de ejecución.

## Instalar la CLI

Instalación pública:

```sh
npm install --global https://github.com/GhsHub/pulsarcast-assistants/releases/download/v1.0.1/pulsarcast-cli-1.0.1.tgz
pulsarcast login --email tu-correo@example.com --write --history
pulsarcast status
```

El código llega por correo. `--write` permite modificar la biblioteca;
`--history` permite consultar historial y estadísticas. Sin esas opciones,
la conexión solo puede consultar podcasts, episodios y listas.

Para completar el acceso por pasos, sin terminal interactivo:

```sh
pulsarcast login --email tu-correo@example.com --write --history --request-code
pulsarcast login --code-stdin
```

El segundo comando lee seis dígitos de la entrada estándar. No pases el código
ni una credencial como argumento de una herramienta del modelo. Las credenciales
se guardan en `$XDG_STATE_HOME/pulsarcast/credentials.json`, o en
`~/.local/state/pulsarcast/credentials.json`, con permisos 0600. No se imprimen.
La autorización caduca a los 90 días. `pulsarcast logout` la revoca en el servidor.

## Usar

```sh
pulsarcast podcasts list
pulsarcast episodes pending
pulsarcast lists list
pulsarcast history
pulsarcast stats
pulsarcast tools
pulsarcast call create_list --arguments '{"name":"Viaje","podcast_ids":[],"request_id":"viaje-20261206-01"}'
```

`pulsarcast help` muestra los alias. Las listas de IDs se pasan como JSON.
Cada escritura requiere un `request_id`: la CLI genera uno si falta. Tras un
fallo ambiguo comunica ese ID para repetir exactamente la operación, sin crear
duplicados. Para editar, lee antes `revision` y envíala en `expected_revision`.
Un conflicto 409 indica que debes leer el estado de nuevo.

## Instalar el plugin de Codex

Desde el marketplace público:

```sh
codex plugin marketplace add GhsHub/pulsarcast-assistants --ref main --sparse tools --sparse .agents/plugins
codex plugin add pulsarcast@pulsarcast
```

Abre una conversación nueva o actualiza los plugins en la aplicación. El plugin
incluye la skill y el servidor MCP remoto. Conecta tu cuenta mediante OAuth
cuando Codex lo solicite. La instalación no concede acceso a ninguna cuenta.
La CLI y el plugin mantienen autorizaciones independientes y revocables.

También puedes configurar solo el MCP, sin instalar el plugin:

```sh
codex mcp add pulsarcast --url https://api.pulsarcast.com/automation/mcp
codex mcp login pulsarcast --scopes library:read,library:write,history:read
```

Si trabajas en una máquina remota, `codex mcp login pulsarcast --no-browser`
permite completar la conexión con la URL de retorno. El formulario muestra
los permisos opcionales sin seleccionar: actívalos solo si los necesitas.

El MCP admite también clientes compatibles con Streamable HTTP y OAuth 2.1.
La alternativa stdio es `pulsarcast mcp`; usa la autorización de la CLI y reserva
stdout exclusivamente al protocolo. No requiere instalar el SDK de MCP.

## Alcance

Puedes consultar la biblioteca, descubrir podcasts públicos, seguir o dejar de
seguirlos, organizar carpetas, crear listas ordenadas de episodios y modificar
marcas de escucha/archivo o peticiones de descarga. El historial y los contadores
proceden de la sincronización de las apps.

Las colas son listas de episodios sincronizadas. No sustituyen «A continuación»,
que sigue siendo local, ni controlan reproducción, volumen o archivos del
dispositivo. Una petición de descarga se ejecuta cuando una app compatible
sincroniza y aplica sus reglas; no confirma que el audio esté descargado.

Los feeds privados no exponen sus URLs ni credenciales. Se pueden organizar
sus suscripciones y trabajar con episodios conocidos en listas o historial;
la consulta de nuevos episodios privados y sus credenciales se gestiona en la app.
Los feeds públicos admitidos usan HTTP/HTTPS en los puertos 80/443.

No se incluyen operaciones de pagos, administración, cuentas ajenas ni borrado
de cuenta. El paquete y el marketplace se distribuyen públicamente en GitHub. No requieren
acceso a los repositorios privados de PulsarCast. La instalación no concede acceso
a la cuenta: cada usuario debe autorizarla. La inclusión en el directorio de OpenAI
es un trámite independiente; este paquete no está publicado en el registro npm.
