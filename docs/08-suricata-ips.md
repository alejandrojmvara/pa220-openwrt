# 08. Suricata como IPS

Todos los archivos de este capítulo están en el paquete `package/luci-app-suricata-ips/`, con su ruta final dentro de `root/`. El capítulo explica qué hace cada uno y por qué.

## Cómo entra el tráfico a Suricata

Suricata trabaja en modo **NFQUEUE**: nftables le pasa cada paquete por una cola del kernel, Suricata lo analiza y devuelve un veredicto (aceptar o descartar).

La tabla `inet ips` (archivo `/etc/suricata/ips-queues.nft`):

```
table inet ips
delete table inet ips
table inet ips {
	chain input_ips {
		type filter hook input priority 300; policy accept;
		iifname "wgoci" counter queue flags bypass to 4-7
	}
	chain forward_ips {
		type filter hook forward priority 300; policy accept;
		counter queue flags bypass to 4-7
	}
}
```

- **`input_ips`**: lo que entra desde el túnel hacia el propio PA (HAProxy, LuCI, SSH).
- **`forward_ips`**: todo lo que el PA rutea, en las dos direcciones.
- **Prioridad 300**: después de fw4 (0) y de CrowdSec (filter+4). Lo que el firewall o CrowdSec ya descartaron no llega a Suricata, y no gasta CPU.
- **`queue ... to 4-7`**: cuatro colas, una por núcleo.
- **`bypass`**: si Suricata no está corriendo, el paquete pasa sin inspeccionar en vez de descartarse. Es el *fail-open* del lado del kernel. Sin esto, cualquier reinicio de Suricata cortaría toda la red.

Las dos primeras líneas (`table` y `delete table`) hacen que el archivo se pueda volver a cargar sin errores: siempre reemplaza la tabla entera.

Se carga como include de fw4, así que vuelve sola con cada recarga del firewall:

```sh
uci set firewall.ips=include
uci set firewall.ips.type='nftables'
uci set firewall.ips.path='/etc/suricata/ips-queues.nft'
uci set firewall.ips.position='ruleset-post'
uci commit firewall
fw4 reload
```

Para sacarlo, la vuelta atrás es `uci delete firewall.ips; uci commit firewall; fw4 reload; nft delete table inet ips`.

> Al probar esto por primera vez conviene programar una vuelta atrás automática (por ejemplo, un `sleep 300` y el comando de arriba en segundo plano), por si la configuración deja al equipo sin red. Se cancela cuando se confirma que todo anda.

## `suricata.yaml`

El archivo que trae el paquete se reemplazó por uno propio (está como referencia en `root/usr/share/suricata-ips/suricata.yaml`). Lo importante:

| Sección | Valor | Por qué |
|---|---|---|
| `HOME_NET` | `[192.168.1.0/24,10.10.10.2,<IP_WAN_DEL_PA>]` | La LAN, la IP del PA en el túnel y su IP WAN. La red de la casa queda como externa |
| `nfq` | `mode: accept`, `fail-open: yes`, `batchcount: 20` | Si Suricata no da abasto, deja pasar en vez de cortar |
| `runmode` | `workers` | Un hilo por cola, cada uno hace todo el trabajo de su paquete |
| `detect.profile` | `high` | Hay 8 GiB de RAM |
| Memoria | flow 256 MB, stream y reassembly 512 MB | Holgado para el tráfico de un homelab |
| `outputs` | `eve.json` (alertas, drops, anomalías, DNS, TLS, estadísticas) y `alerts.json` (solo alertas) | Ver abajo |
| Logging | solo a `/var/log/suricata/suricata.log` | La consola y syslog apagados |
| `unix-command` | activado | Para comandos en caliente |
| `default-rule-path` | `/etc/suricata/rules` | Ahí deja las reglas el script de actualización |

Hay **dos salidas eve**:

- `eve.json`: completa, la lee CrowdSec. Crece rápido (unos 10 MB en 3 horas).
- `alerts.json`: **solo alertas**, la lee la interfaz de LuCI. Crece mucho más despacio (unos 150 KB en 3 horas), y así la interfaz no tiene que buscar alertas entre megas de DNS y TLS.

`/var/log` está en RAM, así que los logs se pierden al reiniciar.

Validación de la configuración (tarda un par de minutos, porque carga todas las reglas):

```sh
suricata -T -c /etc/suricata/suricata.yaml; echo "salida $?"
```

Con la consola apagada, `-T` no muestra nada: si falla, el motivo está en `suricata.log`.

## El servicio: `suricata-ips`

`/etc/init.d/suricata-ips` es un init de procd propio (arranca en S86). Lanza Suricata sobre las colas 4 a 7, lo reinicia si se cae y, si todavía no hay reglas, las baja antes de arrancar. Su `reload` manda `USR2`: recarga de reglas en caliente, sin cortar la inspección.

```sh
/etc/init.d/suricata-ips enable
/etc/init.d/suricata-ips start
grep 'Engine started' /var/log/suricata/suricata.log
cat /proc/net/netfilter/nfnetlink_queue
```

En `nfnetlink_queue`, cada línea es una cola. La columna 2 es el proceso que la atiende, la 3 los paquetes en espera, la 6 y la 7 los descartes, y la 8 el total de paquetes que pasaron.

La carga inicial de las ~53.000 reglas tarda unos 3 minutos. Una recarga en caliente, unos 2 y medio, y mientras dura usa **el doble de memoria**, porque mantiene las reglas viejas activas hasta que las nuevas están listas. Con las reglas cargadas, Suricata ocupa alrededor de 1,3 GB de RAM.

## Las reglas: ET Open, actualización diaria

`/usr/sbin/suricata-ips-rules` baja ET Open para Suricata 8 y las reemplaza **solo si validan**:

1. Baja el `.tar.gz` a `/tmp`.
2. Pasa las reglas de reputación a `drop` (sección siguiente).
3. Aplica la lista de firmas deshabilitadas (capítulo 09).
4. Valida con `suricata -T` usando las reglas nuevas.
5. Recién entonces mueve las actuales a `rules.prev`, copia las nuevas y manda `USR2`.

Si cualquier paso falla, las reglas activas no se tocan. Tiene un lock para no correr dos veces a la vez, y deja un historial en `/var/log/suricata/rules-update.log`.

Cron (el PA está en UTC, así que es las 04:23 de Argentina):

```
23 7 * * * /usr/sbin/suricata-ips-rules
```

Resultado: unas 53.000 reglas activas en 54 archivos, cero con error.

## Reputación en modo `drop`

ET Open marca todas sus reglas como `alert`. Las de **reputación** (`ET DROP`, `ET CINS`, `ET COMPROMISED`: listas de IP conocidas por atacar) se pasan a `drop` en cada actualización:

```sh
sed -i -E 's/^alert (.*msg:"ET (DROP|CINS|COMPROMISED))/drop \1/' "$WORK"/rules/*.rules
```

Son unas 430 reglas, en `ciarmy.rules`, `compromised.rules`, `drop.rules` y `dshield.rules`. Con esto Suricata corta **el primer paquete** de esas IP, antes de que CrowdSec llegue a banearlas.

Estas reglas tienen un `threshold` de una alerta por hora por IP de origen. Con `drop`, Suricata descarta **todos** los paquetes que coinciden: el límite solo afecta cuántas alertas escribe.

## Integración con CrowdSec

```sh
cscli collections install crowdsecurity/suricata
```

`/etc/crowdsec/acquis.d/suricata.yaml`:

```yaml
filenames:
  - /var/log/suricata/eve.json
labels:
  type: suricata-evelogs
```

### El escenario de la comunidad no banea

El escenario de la colección para alertas de severidad 2 tiene capacidad 2 con un `distinct`, y además no tiene `remediation`: en la práctica **nunca generaba un ban**. Por eso se escribió un escenario local (`/etc/crowdsec/scenarios/suricata-reputation.yaml`):

- **Tipo `trigger`**: alcanza con una sola alerta.
- **Filtro**: alertas de Suricata cuya firma empieza con `ET DROP`, `ET CINS` o `ET COMPROMISED`.
- **`remediation: true`**: genera el ban.
- Agrupado por IP de origen, con `blackhole` de 1 minuto para no repetir.

Tor queda afuera a propósito: banear salidas de Tor por una sola alerta es demasiado agresivo.

Verificación:

```sh
cscli decisions list -l 20 | grep -i reputation
```

Los bans duran 4 horas (el perfil por defecto).

## Rotación de logs

`/var/log` está en RAM. `/usr/sbin/suricata-logrotate` corre cada 15 minutos por cron, mueve a `.1` cualquiera de los logs que pase los 100 MB (`eve.json`, `alerts.json` y `suricata.log`) y le manda `SIGHUP` a Suricata para que abra archivos nuevos.

```
*/15 * * * * /usr/sbin/suricata-logrotate
```

## Limpieza del esquema viejo

Lo que instala el paquete de gromfeeds y no se usa se borró:

- `/etc/init.d/suricata` (el init del paquete): primero `disable`, para que no queden enlaces colgando en `/etc/rc.d`, y después borrado.
- `/etc/hotplug.d/firewall/90-suricata`: el peligroso (capítulo 07).
- `/usr/sbin/suricata-rules` y `/usr/sbin/suricata-logfwd`: del esquema viejo, nadie los usa.

Snort se desinstaló (`apk del snort3`), y se borraron `/etc/snort` y su UCI. Su UCI quedó después del `apk del` porque estaba modificado.

## Prueba de reinicio

Después de reiniciar el PA, todo tiene que levantar solo:

```sh
pgrep -fa suricata
grep 'Engine started' /var/log/suricata/suricata.log | tail -1
nft list table inet ips | grep counter
cat /proc/net/netfilter/nfnetlink_queue
cscli decisions list -l 5
```

## Lo que sigue

El [capítulo 09](09-luci-app-suricata-ips.md) describe la interfaz de LuCI.
