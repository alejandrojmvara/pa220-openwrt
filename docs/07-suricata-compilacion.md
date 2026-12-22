# 07. Compilación de Suricata

## Los requisitos

El objetivo era un IPS en línea que inspeccionara todo lo que entra desde internet (el túnel) y el tráfico entre la LAN e internet, que conviviera con fw4, con el policy routing de la marca `0x99` y con CrowdSec, y que además lo alimentara. Antes de decidir había que medir si el equipo lo aguantaba.

## Snort o Suricata

La imagen ya traía Snort 3 por la semilla de paquetes, así que el análisis arrancó por ahí. Se llegó a configurar en NFQUEUE, pero aparecieron varios problemas:

- El script de reglas del paquete (`snort-rules`) fallaba hasta con `--help`, por un error con `set -u` (variables sin definir).
- **PCRE sin JIT en la imagen:** más de mil reglas con expresiones regulares quedaban interpretadas, mucho más lentas en un MIPS a 1 GHz.

La decisión final fue **Suricata 8**, por tres motivos:

- **`eve.json`**: su salida en JSON se integra directamente con CrowdSec, que tiene una colección oficial para Suricata.
- **Recarga de reglas en caliente** con una señal (`USR2`), sin cortar la inspección.
- **Modo `workers` con varias colas NFQUEUE**, uno por núcleo.

## La aceleración por hardware del OCTEON (HFA)

El OCTEON III tiene un motor de expresiones regulares por hardware (*Hyper Finite Automata*). En teoría sería ideal para un IPS. En la práctica **no se puede usar**: el SDK de Marvell que lo maneja no es público, y ni Suricata ni Snort lo soportan. Todo corre en los 4 núcleos MIPS.

## La receta: el feed gromfeeds

OpenWrt no trae Suricata 8 en sus feeds. Se usó el feed comunitario `gromfeeds`. En `feeds.conf` (una copia de `feeds.conf.default` con esta línea agregada, ver `build/feeds.conf`):

```
src-git gromfeeds https://github.com/grommish/gromfeeds.git
```

```bash
./scripts/feeds update gromfeeds
./scripts/feeds install suricata
make menuconfig
```

En el menú de Suricata se marcó el paquete como módulo (`M`) y se dejaron solo estas opciones:

| Opción | Para qué |
|---|---|
| NFQUEUE | IPS en línea (lo que se usa) |
| AF_PACKET | Modo pasivo, por si hace falta |
| Unix socket | Comandos al proceso en ejecución |

```
CONFIG_PACKAGE_suricata=m
CONFIG_SURICATA_ENABLE_AF_PACKET=y
CONFIG_SURICATA_ENABLE_NFQUEUE=y
CONFIG_SURICATA_ENABLE_UNIX_SOCKET=y
```

### PCRE2 con JIT

Las reglas con `pcre` se evalúan muchísimo más rápido con el compilador JIT de PCRE2. La librería de la imagen venía sin JIT, así que se recompiló:

```
CONFIG_PCRE2_JIT_ENABLED=y
```

### Rust y la memoria

Suricata 8 necesita Rust, y la primera vez el árbol compila el toolchain de Rust para el host, que incluye LLVM. **Tarda varias horas** y usa mucha memoria. Para que el compilador no se quede sin RAM se agregó un swap temporal (sin dejarlo en `fstab`):

```bash
sudo fallocate -l 16G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
```

Compilación:

```bash
make package/suricata/compile -j$(nproc)
make package/libs/pcre2/compile -j$(nproc)
find bin/packages -name 'suricata-*.apk' -o -name 'libpcre2-*.apk' -o -name 'libnetfilter-queue*.apk'
```

Los paquetes resultantes:

| Paquete | Origen |
|---|---|
| `suricata-8.0.3-r1.apk` | Feed gromfeeds |
| `libpcre2` con JIT | Árbol propio |
| `libnetfilter-queue1` | Árbol propio |

### Instalación en el PA

Regla del equipo: un paquete de usuario del repositorio se instala solo si `apk add --simulate` no muestra ninguna línea `Upgrading`. Si no, sale del árbol propio. Con eso, se copiaron los `.apk` al PA y:

```sh
cd /tmp
apk add --simulate --allow-untrusted ./libpcre2-*.apk ./libnetfilter-queue1-*.apk ./suricata-*.apk
apk add --allow-untrusted ./libpcre2-*.apk ./libnetfilter-queue1-*.apk ./suricata-*.apk
suricata --build-info | grep -iE 'version|nfqueue|jit'
```

**Suricata 8 corre en el OCTEON III sin errores de instrucción ilegal** (`SIGILL`), que era la duda principal con un binario de Rust para MIPS64.

## Lo que el paquete trae y lo que no se usa

La receta de gromfeeds instala, además del binario, un init (`/etc/init.d/suricata`) con su configuración UCI, scripts de reglas y un hotplug de firewall. En este proyecto **no se usan** y se borraron (capítulo 08). El motivo principal es el hotplug `/etc/hotplug.d/firewall/90-suricata`: si en algún momento se activa el UCI del paquete, en cada recarga del firewall crea una tabla que manda **todo el forward a la cola 0 sin `bypass`**. Nadie escucha esa cola, y el PA cortaría todo el tráfico que lo atraviesa.

Si se reinstala el paquete, esos archivos vuelven. La alternativa es sacarlos de la receta en el árbol de compilación.

## Lo que sigue

El [capítulo 08](08-suricata-ips.md) configura Suricata como IPS en línea y lo integra con CrowdSec.
