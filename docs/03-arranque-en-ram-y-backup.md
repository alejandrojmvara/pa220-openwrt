# 03. Arranque en RAM y backup

Antes de instalar nada hay que tener un backup completo del equipo, y para hacerlo hace falta un sistema corriendo que pueda leer el eMMC. La solución es arrancar la imagen mínima de OpenWrt **en RAM**, cargada por TFTP desde el prompt de U-Boot. Arrancar en RAM no escribe nada en el equipo.

El problema es llegar a ese prompt: el U-Boot de Palo Alto no deja interrumpir el arranque con una tecla.

## 1. Servidor TFTP en la notebook

La notebook se conecta con un cable directo al puerto MGT del PA-220, con IP fija 192.168.1.10/24 y sin gateway.

```bash
sudo apt install tftpd-hpa
ip -br link
```

La configuración por defecto de `tftpd-hpa` sirve: carpeta `/srv/tftp`, puerto 69, opción `--secure`.

IP fija en la placa cableada. Con NetworkManager, una conexión propia con prioridad alta (en una sola línea: en zsh, los cortes con `\` se rompieron al pegar):

```bash
sudo nmcli con add type ethernet ifname <PLACA_CABLEADA> con-name pa220-mgt ipv4.method manual ipv4.addresses 192.168.1.10/24 ipv4.never-default yes ipv6.method disabled connection.autoconnect yes connection.autoconnect-priority 100
```

Arrancar el servicio, copiar la imagen mínima y probar que se sirve:

```bash
sudo systemctl start tftpd-hpa
sudo cp openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin /srv/tftp/
stat -c %s /srv/tftp/openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin
curl -s -o /tmp/prueba.bin tftp://127.0.0.1/openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin && sha256sum /tmp/prueba.bin && rm /tmp/prueba.bin
```

Anotar el tamaño que da `stat`: se compara después con lo que recibe U-Boot.

## 2. Modo mantenimiento y bootstrap

La única forma documentada de llegar al prompt de U-Boot es hacer que la carga del kernel falle. Eso se logra desde el menú de mantenimiento de PAN-OS, con un *bootstrap* del componente `maint` sobre el sysroot activo: formatea ese sysroot y, en el próximo arranque, U-Boot no encuentra el kernel y queda en su prompt.

> **Este es el primer paso que modifica el equipo: borra el PAN-OS del sysroot activo.** La partición `maint` y el repositorio de imágenes de PAN-OS no se tocan.

### Entrar al modo mantenimiento

1. Reiniciar el equipo con la consola abierta a 9600.
2. Cuando aparece `Autoboot to default partition in 5 seconds. Enter 'maint' to boot to maint partition.`, escribir `maint` y Enter. Las letras pueden no verse.
3. Esperar a que cargue el Maintenance Recovery Tool (varios minutos) y elegir **Continue**.

### Relevar el estado (solo lectura)

**Get System Info** muestra la plataforma, la revisión, el sysroot activo y las versiones. **Disk Image → Advanced Options** pide la contraseña de mantenimiento que documenta Palo Alto (no es una credencial propia del equipo). Adentro, **Status** muestra qué hay en cada partición. En este equipo:

| Partición | Estado | Versión |
|---|---|---|
| sysroot0 | ACTIVE | 10.1.4-h4 |
| sysroot1 | EMPTY | — |
| maint | READY | 10.1.4-h4 |

### Bootstrap

En **Disk Image → Advanced Options**, la pantalla trae seleccionado `sysroot1` por defecto. **Hay que cambiarlo al sysroot activo** (acá, `sysroot0`): con el vacío, el arranque normal no fallaría.

| Bloque | Selección |
|---|---|
| Versión | `(X) panos-10.1.4-h4` |
| Partición | `(X) sysroot0` (el activo) |
| Componente | `(X) maint` |

No tocar Factory Reset, Reinstall, Bootloader Recovery, Purge, Revert ni Boot. Resultado esperado: `Status: Success`. Después, **Reboot**, sin tocar teclas en la cuenta regresiva:

```
** File not found /boot/vmlinux.oct3-mp **
## No elf image at address 0x21000000
Kingfisher(ram) (mp)#
```

## 3. Arrancar OpenWrt en RAM

U-Boot no guarda las variables (`Using default environment`), así que estos comandos se repiten en cada arranque manual:

```
setenv ipaddr 192.168.1.1
setenv serverip 192.168.1.10
setenv ethact octrgmii0
ping 192.168.1.10
tftpboot 0x21000000 openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin
bootoctlinux 0x21000000 numcores=4 endbootargs
```

- El `ping` tiene que decir `host 192.168.1.10 is alive`.
- `tftpboot` tiene que reportar los mismos bytes que el `stat` de la notebook. **Si no coinciden, no se arranca.**

OpenWrt tarda alrededor de un minuto. El MGT queda en `br-lan` con 192.168.1.1. Se le pone contraseña a root (`passwd`, solo vive en RAM) y ya se puede entrar por SSH desde la notebook. Cada arranque en RAM genera una clave de host nueva: antes de reconectar, `ssh-keygen -R 192.168.1.1`.

Relevamiento de discos, solo lectura:

```bash
cat /proc/partitions
cat /proc/mtd
cat /proc/cmdline
```

| Dispositivo | Contenido |
|---|---|
| `mmcblk0` | eMMC completo, con el esquema de PAN-OS (p1 a p8) |
| `mmcblk0boot0` y `boot1` | Particiones de arranque del eMMC, 8 MiB cada una (vacías) |
| `mtd0` | SPI completa con los bootloaders |

`/proc/cmdline` dice `root=/dev/mmcblk0p2`: de ahí sale dónde va el root en la instalación.

## 4. Backup completo

El backup se hace desde la notebook por SSH, leyendo los dispositivos del PA-220 mientras OpenWrt corre en RAM.

> Este backup es la única vía de regreso a PAN-OS. Contiene el número de serie y las MAC del equipo: **no se publica**.

### SPI y particiones de arranque

```bash
mkdir -p ~/pa220-backup && cd ~/pa220-backup
ssh root@192.168.1.1 'cat /dev/mtd0' > pa220-spi-mtd0.bin
ssh root@192.168.1.1 'cat /dev/mmcblk0boot0' > pa220-emmc-boot0.bin
ssh root@192.168.1.1 'cat /dev/mmcblk0boot1' > pa220-emmc-boot1.bin
sha256sum *.bin
ssh root@192.168.1.1 'sha256sum /dev/mtd0 /dev/mmcblk0boot0 /dev/mmcblk0boot1'
```

### eMMC completo

```bash
ssh root@192.168.1.1 'cat /dev/mmcblk0' | dd of=pa220-emmc-full.img bs=1M status=progress
```

Velocidad real: 11 a 18 MB/s. El cuello de botella es el cifrado SSH en el CPU del PA-220. Unos 35 minutos en total.

**Si se corta**, se retoma desde el último MiB completo sin copiar de nuevo lo que ya está. En este caso se cortó por un Ctrl+C accidental (al intentar copiar texto de la terminal) a los 24,47 GB:

```bash
truncate -s $((23338*1048576)) pa220-emmc-full.img
ssh root@192.168.1.1 'dd if=/dev/mmcblk0 bs=1M skip=23338' | \
  dd of=pa220-emmc-full.img bs=1M seek=23338 conv=notrunc iflag=fullblock status=progress
ls -l pa220-emmc-full.img
```

El tamaño final tiene que ser exactamente el del eMMC (29.595.009.024 bytes en este equipo).

### Verificación

En dos terminales, en paralelo (el hash en el PA-220 tarda mucho más, porque lee todo el eMMC con su CPU):

```bash
ssh root@192.168.1.1 'md5sum /dev/mmcblk0'
md5sum ~/pa220-backup/pa220-emmc-full.img
```

Los dos hashes tienen que ser iguales. Guardarlos junto al backup:

```bash
md5sum pa220-emmc-full.img > pa220-emmc-full.img.md5
sha256sum pa220-spi-mtd0.bin pa220-emmc-boot0.bin pa220-emmc-boot1.bin > pa220-otros.sha256
```

Conviene tener una segunda copia del backup en otro disco.

### Tabla de particiones original de PAN-OS (queda dentro del backup)

| Partición | Inicio | Fin | Tamaño | Tipo |
|---|---|---|---|---|
| p1 | 16 | 3967 | 1,9 MB | Linux |
| p2 (sysroot0) | 3968 | 8004031 | 3,8 GB | Linux |
| p3 (sysroot1) | 8004032 | 16004095 | 3,8 GB | Linux |
| p4 | 16004096 | 57802751 | 19,9 GB | Extendida |
| p5 | 16004112 | 40004159 | 11,4 GB | Linux |
| p6 | 40004176 | 48004223 | 3,8 GB | Linux |
| p7 | 48004240 | 48008191 | 1,9 MB | Swap |
| p8 | 48008208 | 57802751 | 4,7 GB | Linux |

## Lo que sigue

Con el backup verificado, el [capítulo 04](04-instalacion.md) reparticiona el eMMC e instala la imagen completa.
