# 09. La app de LuCI para Suricata

`luci-app-suricata-ips` es una interfaz propia para **mirar y decidir**: ver qué está pasando, banear o levantar un ban, silenciar un falso positivo o apagar una firma. Está centrada en Suricata. De CrowdSec solo muestra los bans que generó Suricata; su administración general sigue en su propia app.

No se parchó la `luci-app-suricata` del feed porque estaba hecha alrededor del init viejo, de `fast.log` y de un UCI que no se usan.

## Pantallas

Todas están en *Servicios → Suricata IPS*:

| Pantalla | Qué muestra | Qué permite |
|---|---|---|
| **Resumen** | Estado del servicio, reglas cargadas, última recarga, colas (con alarma si hay atraso o descartes), números de las últimas 24 h, alertas por hora, top 10 de IP de origen, firmas y puertos | Se refresca sola cada 30 s |
| **Alertas** | Las últimas alertas de `alerts.json`, con búsqueda por IP, firma o SID, y filtros por acción, severidad y cantidad | Un botón **Acciones…** por alerta: banear, suprimir o deshabilitar la firma |
| **Firmas** | Supresiones y firmas deshabilitadas desde la interfaz, más las supresiones del paquete (solo lectura) | Quitar cada cosa, deshabilitar por SID y **Aplicar cambios** |
| **Bans** | Los bans activos generados por Suricata o desde la interfaz, con país y AS | **Levantar** y ban manual |
| **Servicio** | Estado, historial de actualizaciones de reglas y las últimas líneas de `suricata.log` | Arrancar, parar, reiniciar, recargar reglas y actualizar reglas ahora |

Toda acción que cambia algo pide confirmación en un cuadro, y el resultado aparece como aviso arriba de la página.

Hay capturas de cada pantalla en [screens.md](screens.md#suricata-ips).

## Arquitectura

La interfaz es JavaScript del lado del navegador (vistas de LuCI) y habla por ubus con un backend en **ucode**, el lenguaje nativo de rpcd en OpenWrt. ucode lee JSON sin depender de `jq` y es mucho más rápido que un backend en shell.

El backend está dividido en tres objetos ubus, cada uno con su archivo y su ACL:

| Objeto | Archivo | Métodos | Permiso |
|---|---|---|---|
| `suricata-ips` | `suricata-ips.uc` | `status`, `alerts`, `bans` | lectura |
| `suricata-ips-admin` | `suricata-ips-admin.uc` | `logs` / `ban_add`, `ban_delete`, `service`, `rules_update` | lectura / escritura |
| `suricata-ips-sig` | `suricata-ips-sig.uc` | `list` / `suppress_add`, `suppress_del`, `disable_add`, `disable_del`, `apply` | lectura / escritura |

Los archivos van en `/usr/share/rpcd/ucode/` y los permisos en `/usr/share/rpcd/acl.d/`. Separar lo que lee de lo que cambia permite, si alguna vez hace falta, dar acceso de solo lectura a otro usuario.

Los métodos se pueden probar desde la consola, sin interfaz:

```sh
ubus -v list suricata-ips
ubus call suricata-ips status
ubus call suricata-ips alerts '{"limit":2}'
ubus call suricata-ips bans
```

### Decisiones de diseño

- **`alerts` lee solo los últimos 4 MB de `alerts.json`** y devuelve como máximo 2000 alertas, porque ubus tiene un límite de alrededor de 1 MB por mensaje. Los rankings y el gráfico por hora los arma el navegador con esas alertas.
- **Todo el texto se inserta como texto, no como HTML.** Nada de lo que venga en una alerta puede inyectar código en la página.
- **Ningún dato del navegador termina armando un comando sin validar.** Cada método valida sus argumentos antes de usarlos:
  - IP o rango: formato estricto, solo números, puntos y `:`.
  - Duración: `30m`, `4h` o `7d`, hasta un año.
  - SID: número.
  - Acción del servicio: solo `start`, `stop`, `restart` o `reload`.

  Se probó con intentos de inyección (`1.2.3.4; reboot` como IP o como duración) y los rechaza.

## Bans

- **Ban manual y desde una alerta:** `cscli decisions add`, con el motivo `local/suricata-ui` para que aparezca en la pestaña Bans.
- **No se puede banear una dirección privada, local o reservada** (10/8, 172.16/12, 192.168/16, loopback, link-local, CGNAT y sus equivalentes IPv6). Un ban manual con `cscli` saltea las whitelists de CrowdSec, y sin este control se podría banear la propia LAN o el túnel y quedarse afuera.
- **Levantar un ban** solo funciona si el ban existe y lo generó Suricata o la interfaz. Desde esta app no se pueden borrar los demás bans de CrowdSec.
- En una alerta, el botón banea a **la parte externa**: el origen si viene de afuera, o el destino si un equipo propio habla con una IP pública.

## Suprimir y deshabilitar firmas

Son dos herramientas distintas, y la diferencia importa en un IPS:

| | Suprimir | Deshabilitar |
|---|---|---|
| Qué hace | La firma deja de **alertar** para una IP o red (como origen o destino) | La firma se apaga para todo el tráfico |
| Dónde se guarda | Un bloque propio dentro de `threshold.config` | `/etc/suricata/disable.conf` (un SID por línea, con nota) |
| Uso típico | Falso positivo de un equipo propio | Una regla que no tiene sentido en esta red |

> **En modo IPS, suprimir no evita el drop.** Suprimir una regla `drop` solo saca la alerta: el tráfico **sigue bloqueado**, y queda un bloqueo invisible. Para dejar de bloquear hay que deshabilitar la firma. La interfaz lo avisa cuando se intenta suprimir una alerta bloqueada.

### Cómo se deshabilita una firma

`/usr/sbin/suricata-ips-sigmgmt` aplica `disable.conf` sobre un directorio de reglas:

1. Reactiva todo lo que tenía la marca `#DIS# `.
2. Comenta con `#DIS# ` las reglas cuyos SID están en la lista.

Así deshabilitar es reversible, y el script de actualización diaria lo corre antes de validar: lo deshabilitado sigue deshabilitado después de cada actualización.

### Aplicar en tanda

Cada cambio necesita una recarga de reglas, que tarda unos 2 minutos y mientras dura usa el doble de memoria. Por eso los cambios se guardan enseguida pero se aplican juntos, con un solo botón **Aplicar cambios** (una sola recarga). Mientras haya cambios guardados sin aplicar, la pantalla Firmas lo marca.

Las líneas que trae el paquete en `threshold.config` no se tocan: la interfaz solo escribe dentro de su bloque, entre las marcas `# BEGIN suricata-ips-ui` y `# END suricata-ips-ui`.

## Empaquetado

Todo está en `package/luci-app-suricata-ips/`, con la estructura estándar de las apps de LuCI:

- `htdocs/`: las vistas (van a `/www/luci-static/resources/view/suricata-ips/`).
- `root/`: el resto, con su ruta final: menú, ACL, backend ucode, scripts de `/usr/sbin`, el init `suricata-ips`, la tabla nft y la configuración de CrowdSec (acquis y escenario).
- `Makefile`: usa `luci.mk` y declara las dependencias (`suricata`, `crowdsec`, `crowdsec-firewall-bouncer`, `rpcd-mod-ucode`, `ucode-mod-fs`).
- `root/etc/uci-defaults/90-luci-app-suricata-ips`: corre una sola vez al instalar y agrega el include del firewall y las dos líneas del cron, **solo si no existen**.

Quedan afuera del paquete, a propósito:

- **`suricata.yaml`**: pertenece al paquete `suricata` (es su archivo de configuración) y el nuestro no lo puede pisar. Va como referencia en `/usr/share/suricata-ips/suricata.yaml`.

Compilación:

```bash
cd ~/openwrt/openwrt
mkdir -p package/local
cp -a <repo>/package/luci-app-suricata-ips package/local/
echo 'CONFIG_PACKAGE_luci-app-suricata-ips=m' >> .config
make defconfig
make package/luci-app-suricata-ips/compile -j1 V=s
find bin/packages -name 'luci-app-suricata-ips*.apk'
```

### Instalación desde cero

Con el apk de `suricata` (capítulo 07) y el de esta app:

```sh
apk add --allow-untrusted ./suricata-*.apk ./luci-app-suricata-ips-*.apk
cp /usr/share/suricata-ips/suricata.yaml /etc/suricata/suricata.yaml
# revisar HOME_NET en /etc/suricata/suricata.yaml
cscli collections install crowdsecurity/suricata
/usr/sbin/suricata-ips-rules
fw4 reload
/etc/init.d/crowdsec restart
/etc/init.d/suricata-ips restart
```

## Lo que sigue

El [capítulo 10](10-rendimiento.md) mide cuánto tráfico aguanta el equipo.
