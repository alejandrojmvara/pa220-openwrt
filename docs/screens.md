# Capturas

Capturas de LuCI en el PA-220 en funcionamiento. Las IP privadas son las de la red de ejemplo de la documentación; las IP públicas que aparecen en alertas y bans son de los atacantes bloqueados, no de esta instalación. El tema visual de LuCI es uno propio y no forma parte de este repositorio.

## Panel general

![Panel general de LuCI](img/screens/01-panel-general.png)

Estado del equipo de un vistazo: enlace de subida, CPU, memoria, almacenamiento y el recorrido de la red desde internet hasta los equipos de la LAN. Con el IPS activo y tráfico normal, la CPU queda en un 2 %.

## HAProxy: sitios publicados

![HAProxy: sitios publicados](img/screens/02-haproxy-sitios.png)

La app `luci-app-haproxy-sitios` ([capítulo 05](05-red-y-tunel.md)). Arriba, la configuración general con las IP de escucha en el túnel. Abajo, los destinos: cada servidor interno con su IP, el puerto TLS, el puerto HTTP opcional para las validaciones de Let's Encrypt y el chequeo de salud. Más abajo en la misma página están las publicaciones, que asocian cada dominio a un destino.

## Suricata IPS

Las pantallas de `luci-app-suricata-ips` ([capítulo 09](09-luci-app-suricata-ips.md)).

### Resumen

![Suricata IPS: resumen](img/screens/03-suricata-resumen.png)

Estado del servicio, reglas cargadas (unas 53.500, sin errores), última recarga y estado de las colas NFQUEUE. Debajo, las últimas 24 horas: más de mil alertas, casi 400 de ellas bloqueadas en línea por las reglas de reputación, más de 380 IP de origen distintas y 54 bans activos en CrowdSec. El gráfico muestra las alertas por hora (en rojo, las bloqueadas).

### Alertas

![Suricata IPS: alertas](img/screens/04-suricata-alertas.png)

Las últimas alertas, con búsqueda por IP, firma o SID y filtros por acción y severidad. En la captura, todas son de reputación (ET CINS, ET DROP Dshield y Spamhaus) y fueron bloqueadas. Las que tienen destino `10.10.10.2` iban al propio PA a través del túnel, y las que van a `192.168.1.15` a servicios publicados con port forward. El botón **Acciones…** de cada fila permite banear, suprimir o deshabilitar la firma.

### Firmas

![Suricata IPS: firmas](img/screens/05-suricata-firmas.png)

Supresiones y firmas deshabilitadas desde la interfaz, y las supresiones que trae el paquete (solo lectura). En la captura hay una supresión: la firma de BitTorrent DHT (SID 2008581) deja de alertar cuando el origen es un servidor propio de la LAN. El cartel verde indica que no hay cambios pendientes de aplicar.

### Bans

![Suricata IPS: bans](img/screens/06-suricata-bans.png)

Los bans activos de CrowdSec generados por Suricata, con país, sistema autónomo, fecha de creación y tiempo restante. Cada uno se puede levantar con un botón, y arriba hay un formulario de ban manual que rechaza las direcciones privadas, locales o reservadas.

### Servicio

![Suricata IPS: servicio](img/screens/07-suricata-servicio.png)

Control del servicio (arrancar, parar, reiniciar, recargar reglas y actualizarlas en el momento), estado de la actualización de reglas y las últimas líneas de `suricata.log`. En el log se ve Suricata 8.0.3 corriendo en los 4 núcleos, NFQ en modo *fail-open* y las dos salidas eve (`eve.json` y `alerts.json`).
