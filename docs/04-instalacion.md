# 04. Instalación en el eMMC

La instalación reparticiona el eMMC (p1 de 256 MiB para el kernel, p2 con el resto para el root) y escribe la imagen completa. El procedimiento del PR usa `sysupgrade`, pero en este equipo **reinició por watchdog a mitad de camino**, así que la escritura se terminó a mano, replicando lo que hace `platform.sh`.

> **El reparticionado es el punto sin retorno: borra todo el eMMC.** No seguir sin el backup del capítulo 03 verificado.

## 1. Verificaciones previas

En el PA-220, con OpenWrt corriendo en RAM:

```bash
for c in sfdisk mke2fs sysupgrade; do printf "%s: " $c; command -v $c || echo FALTA; done
df -h /tmp
free -m
```

Tienen que estar las tres herramientas, y `/tmp` necesita lugar para la imagen de 1,1 GB (había 3,9 GB libres).

El procedimiento se confirmó contra el código que se compiló, no solo contra la descripción del PR. En el árbol de compilación:

```bash
git log -1 --format=%B 280dae5318 | sed -n '/sfdisk/,/sysupgrade/p'
cat target/linux/octeon/base-files/lib/upgrade/platform.sh
```

Lo relevante de `platform.sh` para el PA-220:

- Si existe `/dev/mmcblk0p3` (el esquema de PAN-OS), `sysupgrade` se niega a instalar: hay que reparticionar antes.
- Monta p1 como ext3 y escribe el kernel en `/boot/vmlinux.oct3-mp`, el nombre que busca el U-Boot de Palo Alto.
- Escribe el root en la partición de `root=` de `/proc/cmdline` (`/dev/mmcblk0p2`) y después corre `resize2fs -f`.

## 2. Llevar la imagen al PA-220

Desde la notebook:

```bash
scp -O openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar root@192.168.1.1:/tmp/
sha256sum openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar
ssh root@192.168.1.1 'sha256sum /tmp/openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar'
```

`-O` es obligatorio: la imagen mínima no trae servidor SFTP. Los dos hashes tienen que coincidir.

## 3. Reparticionar el eMMC (punto sin retorno)

En la consola del PA-220:

```bash
sfdisk --wipe always --wipe-partitions always /dev/mmcblk0 <<'EOF'
label: dos
unit: sectors
start=2048, size=524288, type=83
start=526336, type=83
EOF
```

| Partición | Inicio | Sectores | Tamaño |
|---|---|---|---|
| `mmcblk0p1` | 2048 | 524288 | 256 MiB |
| `mmcblk0p2` | 526336 | el resto | 27,3 GiB |

## 4. Formatear p1

```bash
sleep 2
mke2fs -F -t ext3 -b 4096 -I 128 /dev/mmcblk0p1
```

El aviso *128-byte inodes cannot handle dates beyond 2038* es esperable: `-I 128` hace falta para que el `ext2load` del U-Boot viejo de Palo Alto pueda leer la partición.

## 5. El intento con `sysupgrade`

```bash
sysupgrade -n /tmp/openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar
```

Apenas después de *upgrade: Commencing upgrade. Closing all shell sessions.* apareció `*** NMI Watchdog interrupt on Core 0x00 ***`, un volcado de registros y `*** Chip soft reset soon ***`. El equipo reinició **sin escribir nada**.

La hipótesis, no confirmada: al cerrar los servicios, `sysupgrade` deja de atender el watchdog por hardware del OCTEON, y con una imagen de 1 GiB (que además se lee entera dos veces para validarla) el watchdog vence antes de terminar.

Como el reparticionado ya estaba hecho, el equipo queda en el prompt de U-Boot. No es grave: se vuelve a arrancar la imagen mínima en RAM (capítulo 03) y se instala a mano.

## 6. Instalación manual

Se vuelve a arrancar en RAM, se pone contraseña, y se copia otra vez el tar a `/tmp` (se perdió con el reinicio). Después, en la consola, los mismos pasos que hace `platform.sh`, pero con OpenWrt corriendo normalmente y atendiendo el watchdog.

### Kernel a p1

Hay que **verificar que el `mount` realmente montó antes de copiar**: en un primer intento se salteó esa línea y el kernel se copió a la RAM en vez de a p1.

```bash
T=/tmp/openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar
mkdir -p /boot
mount -t ext3 /dev/mmcblk0p1 /boot
mount | grep mmcblk0p1
mkdir -p /boot/boot
tar -Oxf "$T" sysupgrade-paloaltonetworks_pa-220/kernel > /boot/boot/vmlinux.oct3-mp
ls -l /boot/boot/
df -h /boot
sync
umount /boot
```

Esperado: `/dev/mmcblk0p1 on /boot type ext3` y el kernel de unos 13 MB en `/boot/boot/`.

### Root a p2

```bash
tar -Oxf "$T" sysupgrade-paloaltonetworks_pa-220/root | dd of=/dev/mmcblk0p2 bs=4096
sync
```

Resultado: `262143+2 records in/out`. Los `+2` son lecturas parciales del pipe: los bytes son los mismos.

### Verificación bit a bit

```bash
tar -Oxf "$T" sysupgrade-paloaltonetworks_pa-220/root | md5sum
dd if=/dev/mmcblk0p2 bs=1M count=1024 2>/dev/null | md5sum
```

Los dos hashes tienen que coincidir.

### Expansión y revisión

```bash
resize2fs -f /dev/mmcblk0p2
mkdir -p /mnt/root
mount -t ext4 /dev/mmcblk0p2 /mnt/root
df -h /mnt/root
cat /mnt/root/etc/openwrt_release
umount /mnt/root
sync
```

Resultado: 26,9 GB de root con unos 176 MB usados, y `DISTRIB_DESCRIPTION='OpenWrt SNAPSHOT ...'`.

## 7. Primer arranque

Con `reboot`, el equipo arranca solo desde el eMMC. Después de la cuenta regresiva hay una pausa de alrededor de un minuto y medio: el U-Boot de Palo Alto lee el eMMC muy despacio. Es normal en cada arranque.

Estos mensajes de U-Boot se ignoran:

```
** Invalid partition 6 **
** Bad partition - mmc 0:6 **
** Invalid partition 3 **
** Bad partition - mmc 0:3 **
** Invalid partition 5 **
** Bad partition - mmc 0:5 **
```

U-Boot busca particiones del esquema de PAN-OS que ya no existen y después carga el kernel de p1. Aparecen antes de la cuenta regresiva, así que salen del código interno del bootloader y no se eliminan cambiando variables (deducido por el orden de los mensajes, no está documentado).

Comprobaciones:

```bash
passwd
grep DESCRIPTION /etc/openwrt_release
df -h /
ip addr show br-lan | grep 'inet '
ls /sys/class/net/
lsusb
```

| Comprobación | Resultado |
|---|---|
| Puertos | `eth1` a `eth8` y `mgt` |
| Bridge | Los 9 puertos en `br-lan`, 192.168.1.1/24, DHCP activo |
| USB | Dos controladores, cada uno con hub USB 2.0 y 3.0 |
| `loop0` a `loop3` | Puertos internos de loopback del OCTEON, no son físicos |

LuCI queda en `https://192.168.1.1` (certificado autofirmado), usuario `root`.

## Detalles de post-instalación

- **Paquetes sin internet:** el PA todavía no tiene WAN. Para instalar algo del repositorio se le puede dar salida temporal por la notebook (`ip_forward` y un `masquerade` con nftables en la notebook, ruta por defecto en el PA hacia 192.168.1.10). Todo se pierde al reiniciar.
- **Paquetes de terceros firmados:** si la clave de un repositorio firma el índice y no cada paquete, un `.apk` suelto bajado con `apk fetch` necesita `--allow-untrusted`. Copiar la clave a `/etc/apk/keys/` no alcanza.

## Lo que sigue

El [capítulo 05](05-red-y-tunel.md) configura la WAN, el túnel a Oracle y la publicación de sitios.
