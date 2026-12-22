# Problemas encontrados y soluciones

Todos los problemas del proyecto en una sola tabla, en el orden en que aparecieron. El detalle de cada uno está en su capítulo.

| Etapa | Problema | Causa | Solución |
|---|---|---|---|
| Compilación | La primera imagen salió sin LuCI ni VPN | La semilla de paquetes no se llegó a agregar al `.config` | Agregarla, `make defconfig` y verificar con el chequeo de líneas `FALTA` antes de compilar |
| Compilación | Faltaban los paquetes `luci-i18n-*-es` | LuCI solo genera los paquetes de idioma con el idioma habilitado | `CONFIG_LUCI_LANG_es=y` |
| Compilación | Nombres inexistentes: `acme`, `snmpd`, `mtr`, `luci-app-openvpn`, `proto-bonding`, `frr-vtysh` | Paquetes renombrados o eliminados en esta versión | `acme-acmesh`, `snmpd-ssl`, `mtr-nojson`; los otros tres se quitan |
| Compilación | `strongswan-full` no se seleccionaba | Depende de `CONFIG_DEVEL` y del paquete base `strongswan` | `CONFIG_DEVEL=y` y `CONFIG_PACKAGE_strongswan=y` |
| Compilación | Conflicto `snmpd-nossl` / `snmpd-ssl` en `package/install` | `luci-app-snmpd` traía la variante `nossl` | `# CONFIG_PACKAGE_snmpd-nossl is not set` |
| Compilación | `make_ext4fs`: *out of space* | El sistema ocupa ~167 MiB y la partición root era de 104 MiB | `CONFIG_TARGET_ROOTFS_PARTSIZE=1024` |
| Compilación | Errores de *recursive dependency* de qt5/qt6 | Advertencias conocidas del feed `video` | Inofensivos, se ignoran |
| TFTP | Error `'u005c'` en `nmcli` | zsh rompió los cortes de línea con `\` al pegar | Comando en una sola línea |
| Bootstrap | El menú trae `sysroot1` seleccionado | Valor por defecto | Cambiar al sysroot activo antes de ejecutar; con el vacío, el arranque normal no falla |
| OpenWrt en RAM | `ip -br` no existe | La imagen mínima usa el `ip` de BusyBox | `ip addr show br-lan` |
| OpenWrt en RAM | Advertencia de clave de host al reconectar | Cada arranque en RAM genera una clave SSH nueva | `ssh-keygen -R 192.168.1.1` |
| Backup | La copia del eMMC se cortó a los 24,47 GB | Ctrl+C accidental en la terminal | Retomar con `truncate` y `dd` con `skip`/`seek` y `conv=notrunc` |
| Instalación | `scp` falla contra la imagen mínima | No trae servidor SFTP | `scp -O` |
| Instalación | `sysupgrade` reinició con *NMI Watchdog interrupt* sin escribir nada | Probablemente el watchdog por hardware deja de atenderse durante el upgrade y vence con la imagen de 1 GiB (no confirmado) | Instalación manual con los pasos de `platform.sh` |
| Instalación | El kernel se copió a la RAM en vez de a p1 | Se salteó la línea del `mount` | Verificar con `mount \| grep mmcblk0p1` antes de copiar |
| Arranque | Mensajes `Invalid partition 6/3/5` en U-Boot | El U-Boot de Palo Alto busca el esquema de PAN-OS | Cosméticos; se ignoran |
| Paquetes | `apk add` con errores `wget ... error 4` | Sin internet, apk intenta actualizar los índices | `--no-network` o salida temporal a internet |
| Paquetes | `wget error 8` y *ADB integrity error* | Índice de snapshots viejo | `apk update` y volver a simular |
| Paquetes | `UNTRUSTED signature` con un `.apk` suelto | La clave del repositorio firma el índice, no los paquetes | `--allow-untrusted` |
| Túnel | Interfaz WireGuard de la VM con MTU 8920 | Heredado de la red jumbo de OCI | MTU 1420 en caliente y en `wg0.conf` |
| Túnel | Cortes intermitentes durante la migración | La misma clave WireGuard activa en dos equipos | Apagar el equipo viejo en el mismo momento |
| LuCI | HAProxy no podía tomar el 80 y el 443 | uhttpd escuchaba en esos puertos | LuCI movido a 4443 y 8000 |
| HAProxy | El sitio no cargaba desde afuera, aunque HAProxy respondía en el PA | HAProxy corre en el PA (input) y la zona `oracle` tenía input DROP | Regla `Allow-HAProxy-Oracle` (TCP 80 y 443) |
| HAProxy | La IP de escucha se perdía al guardar | Lista dinámica: sin Enter o "+" el valor no cuenta | Enter antes de guardar, o `uci add_list` |
| HAProxy | Un cambio en un destino no se aplicaba | Guardar en la ventana solo deja el cambio en memoria | Guardar en la ventana y después "Guardar y aplicar" |
| Red | Logs y CrowdSec veían todo como 10.10.10.1 | La VM hacía masquerade | Sin masquerade en la VM y policy routing de retorno con la marca `0x99` |
| Red | Los port forwards se colgaban después del saludo | MSS 1460 contra un MTU de 1420 en el túnel | `mtu_fix` en la zona `oracle` |
| CrowdSec | `apk` daba "1 error" en todas las operaciones | `crowdsec` y el bouncer traen los dos `/etc/config/crowdsec` | Sección `bouncer` a mano y `apk fix --force-overwrite` con backup previo |
| CrowdSec | El motor no analizaba nada | `acquis.yaml` apuntaba a archivos que no existen en OpenWrt | Fuente syslog en 127.0.0.1:4242 y `logd` reenviando ahí |
| SSH | CrowdSec no reconocía los intentos fallidos | Su parser no entiende el formato de dropbear | Migración a OpenSSH |
| SSH | Se perdió el SSH al reiniciar OpenSSH | `restart` mató la sesión y el script antes del start, con dropbear ya apagado | Iniciar `sshd` desde LuCI y usar siempre `reload` |
| SSH | *REMOTE HOST IDENTIFICATION HAS CHANGED* | La clave de host de OpenSSH es distinta a la de dropbear | `ssh-keygen -R <IP>` en cada equipo |
| ACME | La emisión moría sin dejar nada en `/etc/acme` | acme.sh 3.1.8 rechaza `ec-256` sin `--force`, y el error no se ve en el log | `key_type ec384` |
| ACME | La API de Porkbun respondía `API_ACCESS_DISABLED` | El acceso por API viene apagado en cada dominio | Activarlo en los detalles del dominio |
| Paquetes | `ss` no se podía instalar del repositorio | Depende de `kmod-netlink-diag`, que no existe para este kernel | Compilar los dos en el árbol propio |
| Snort | `snort-rules` fallaba hasta con `--help` | Error con `set -u` en el script | Se abandonó Snort por Suricata |
| Snort / Suricata | Reglas con `pcre` lentas | PCRE2 de la imagen sin JIT | Recompilar `libpcre2` con `CONFIG_PCRE2_JIT_ENABLED=y` |
| Suricata | Compilación de horas y sin memoria | El toolchain de Rust compila LLVM para el host | Swap temporal de 16 GB y paciencia |
| Suricata | `suricata -T` no mostraba nada | La consola está apagada en la configuración | Leer `suricata.log` |
| Suricata | `-T` salía con error | Todavía no había reglas descargadas | Bajar las reglas antes de validar |
| Suricata | Riesgo de cortar todo el forward | El hotplug `90-suricata` del paquete crea una cola 0 sin `bypass` si se activa su UCI | Borrar el hotplug y el init viejo |
| Suricata + CrowdSec | Las alertas de Suricata nunca generaban un ban | El escenario de la comunidad para severidad 2 tiene capacidad 2 con `distinct` y no tiene `remediation` | Escenario local de tipo `trigger` para las firmas de reputación |
| Suricata | Suprimir una alerta bloqueada no dejaba de bloquear | En IPS, suprimir solo saca la alerta | Deshabilitar la firma en vez de suprimirla |
| Rendimiento | Con `iperf3 -P 4` todo el tráfico iba a una sola cola | El hash de NFQUEUE usa solo las IP, no los puertos | Es el comportamiento esperado: un núcleo por par de equipos |
