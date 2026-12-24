# 02. Compilación de la imagen

La imagen se compila en un equipo Linux x86_64, con un usuario común (no root), desde la rama del PR #26312 de OpenWrt. Salen dos juegos de imágenes:

- una **mínima**, chica, para arrancar en RAM por TFTP y hacer el backup (capítulo 03);
- una **completa**, con todos los paquetes, para instalar en el eMMC (capítulo 04).

Todo lo necesario para reproducirla está en `build/`:

| Archivo | Qué es |
|---|---|
| `openwrt-base-commit.txt` | El commit exacto del que se partió (el último del PR) |
| `feeds.conf` | Los feeds usados, incluido `gromfeeds` para Suricata 8 (capítulo 07) |
| `feeds-commits.txt` | El commit exacto de cada feed usado en las imágenes publicadas |
| `pa220.seed` | La semilla de paquetes, ya corregida |
| `diffconfig` | Solo lo que cambia respecto del `.config` por defecto. Con esto se rearma la configuración completa |

## 1. Dependencias

En Ubuntu o Debian:

```bash
sudo apt update
sudo apt install build-essential clang flex bison g++ gawk gcc-multilib g++-multilib \
  gettext git libncurses-dev libssl-dev python3-setuptools rsync swig unzip zlib1g-dev file wget
```

## 2. Código fuente y rama del PR

```bash
git clone https://github.com/openwrt/openwrt.git && cd openwrt
git fetch origin pull/26312/head:pa220 && git checkout pa220
./scripts/feeds update -a && ./scripts/feeds install -a
```

Commits del PR incluidos en esta compilación:

| Commit | Descripción |
|---|---|
| 314a91099c | octeon: distribute PA-220 receive groups across four cores |
| 0d23b02354 | octeon: initialize CN70xx PKO queue resources |
| 70d646e600 | octeon: backport TX cleanup scheduling fix |
| 280dae5318 | octeon: add support for Palo Alto Networks PA-220 (su mensaje trae el procedimiento de instalación) |
| 5700101d7c | Base de OpenWrt sobre la que se aplica el PR |

Si el PR cambió desde entonces, para reproducir exactamente lo mismo se puede volver a ese commit con `git checkout $(cut -d' ' -f1 build/openwrt-base-commit.txt)`.

## 3. Configuración con `make menuconfig`

| Menú | Valor |
|---|---|
| Target System | Cavium Networks Octeon |
| Subtarget | Generic |
| Target Profile | Palo Alto Networks PA-220 |
| Target Images → ramdisk | Activado (genera la initramfs para TFTP) |
| Target Images → ext4 | Activado. Reserved blocks 0, block size 4k, journaling activado |
| Target Images → squashfs | Irrelevante (no se usa en el PA-220) |
| Root filesystem partition size | 104 MiB (por defecto) en la mínima; **1024 MiB** en la completa |
| Make /var persistent | Desactivado |

## 4. Primera compilación: la imagen mínima

```bash
make download -j8
make -j$(nproc)
mkdir -p ~/pa220-imagenes/minima
cp bin/targets/octeon/generic/*pa-220* bin/targets/octeon/generic/sha256sums ~/pa220-imagenes/minima/
```

Esta primera compilación salió **sin paquetes extra**, porque la semilla todavía no se había agregado al `.config`. Fue un error, pero resultó útil: la initramfs mínima pesa 24 MB, por debajo del límite práctico de unos 32 MB que suele tener TFTP con este U-Boot. La de la imagen completa pesa 181 MB y no sirve para arrancar en RAM.

Conviene hacerlo a propósito: **compilar primero sin semilla y guardar la imagen mínima aparte**. Es la que se usa para el backup, para la instalación y para cualquier rescate futuro.

## 5. La semilla de paquetes

`build/pa220.seed` es una lista de líneas `CONFIG_PACKAGE_...=y` que se agrega al final del `.config`. Incluye LuCI en español, DNS con `dnsmasq-full` y DNS cifrado, WireGuard, strongSwan, OpenVPN, Tailscale, ZeroTier, túneles (GRE, VXLAN, IPIP, 6in4), PPPoE, mwan3, FRR completo, keepalived, banIP, Squid, SQM, monitoreo (collectd, nlbwmon, SNMP, softflowd), soporte USB y módems, y herramientas (tcpdump, iperf3, ethtool, conntrack, mtr).

La versión del repo ya tiene corregidos los nombres que fallaron durante la compilación (ver la tabla de problemas más abajo).

> La semilla original incluía `snort3`. Después se reemplazó por Suricata (capítulos 07 y 08), así que esa línea se puede sacar.

## 6. Aplicar la semilla y verificar antes de compilar

```bash
cat pa220.seed >> .config
make defconfig
while read -r l; do
  case "$l" in CONFIG_*=y) grep -qxF "$l" .config || echo "FALTA: $l";; esac
done < pa220.seed
grep -q '^CONFIG_PACKAGE_dnsmasq=y' .config && echo "OJO: dnsmasq simple sigue activo"
echo "chequeo terminado"
```

Si aparece una línea `FALTA`, ese nombre no existe en esta versión o le falta una dependencia: se busca con `./scripts/feeds search <nombre>` antes de compilar. Este chequeo es importante porque `make defconfig` **descarta en silencio** lo que no puede seleccionar.

Los errores de *recursive dependency* de qt5/qt6 (feed `video`) aparecen en cada `make defconfig` y son inofensivos.

## 7. Compilación completa

```bash
sed -i 's/^CONFIG_TARGET_ROOTFS_PARTSIZE=.*/CONFIG_TARGET_ROOTFS_PARTSIZE=1024/' .config
make defconfig
make -j$(nproc)
./scripts/diffconfig.sh > ~/pa220-imagenes/pa220.diffconfig
```

La partición root tiene que ser de 1024 MiB: con todos los paquetes el sistema ocupa unos 167 MiB y no entra en los 104 MiB por defecto. Al instalar, el sistema de archivos se expande a todo el eMMC.

Para reproducir la configuración en un árbol limpio alcanza con el `diffconfig`:

```bash
cp build/diffconfig .config
make defconfig
```

Verificación rápida del manifest (tiene que dar 9):

```bash
grep -cE '^(luci|frr|strongswan|wireguard-tools|snmpd-ssl|dnsmasq-full|tailscale|squid|snort3) ' \
  bin/targets/octeon/generic/*pa-220.manifest
```

Resultado:

| Imagen completa | Tamaño |
|---|---|
| `openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar` | 1,1 GB |
| `openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin` | 181 MB (no se usa: supera el límite de TFTP) |

El `sysupgrade.tar` contiene tres archivos: `kernel` (unos 13 MB, va a `/boot/vmlinux.oct3-mp` en la partición 1), `root` (1 GiB exacto, va entero a la partición 2) y `CONTROL` (metadatos).

## Problemas de esta etapa

| Problema | Causa | Solución |
|---|---|---|
| La primera imagen salió sin LuCI ni VPN | La semilla no se llegó a agregar al `.config` | Agregarla, `make defconfig` y el chequeo de líneas `FALTA` |
| Faltaban los paquetes `luci-i18n-*-es` | LuCI solo genera los paquetes de idioma con el idioma habilitado | `CONFIG_LUCI_LANG_es=y` |
| Nombres inexistentes: `acme`, `snmpd`, `mtr`, `luci-app-openvpn`, `proto-bonding`, `frr-vtysh` | Paquetes renombrados o eliminados en esta versión | `acme-acmesh`, `snmpd-ssl`, `mtr-nojson`; los otros tres se quitan |
| `strongswan-full` no se seleccionaba | Depende de `CONFIG_DEVEL` y del paquete base `strongswan` | `CONFIG_DEVEL=y` y `CONFIG_PACKAGE_strongswan=y` |
| Conflicto `snmpd-nossl` / `snmpd-ssl` en `package/install` | `luci-app-snmpd` traía la variante `nossl` | `# CONFIG_PACKAGE_snmpd-nossl is not set` |
| `make_ext4fs`: *out of space* en `target/install` | El sistema ocupa ~167 MiB y la partición era de 104 MiB | `CONFIG_TARGET_ROOTFS_PARTSIZE=1024` |

## Lo que sigue

Con la imagen mínima lista, el [capítulo 03](03-arranque-en-ram-y-backup.md) arranca OpenWrt en RAM y hace el backup completo antes de tocar nada.
