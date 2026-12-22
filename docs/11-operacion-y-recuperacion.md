# 11. Operación y recuperación

## Reglas del equipo

- **`apk add` sí, `apk upgrade` nunca.** La imagen es un snapshot compilado localmente: un upgrade mezcla versiones.
- **`kmod-*` siempre del árbol propio.** Los módulos del repositorio no coinciden con el kernel compilado.
- **Paquetes de usuario del repositorio solo si `apk add --simulate` no muestra `Upgrading`.** Si actualizaría alguna librería, se compila en el árbol propio.
- Si `apk` muestra errores `wget ... error 8` o de integridad, el índice de snapshots está viejo: `apk update` y volver a simular.

### Ejemplo: un paquete que depende de un módulo del kernel

`ss` (de `iproute2`) depende de `kmod-netlink-diag`, que no existe en el repositorio para este kernel. Se compilan los dos en el árbol:

```bash
echo 'CONFIG_PACKAGE_kmod-netlink-diag=m' >> .config
echo 'CONFIG_PACKAGE_ss=m' >> .config
make defconfig
make package/kernel/linux/compile package/network/utils/iproute2/compile -j$(nproc)
```

Lo mismo con cualquier dispositivo USB que necesite drivers (por ejemplo una placa Wi-Fi): los `kmod-*` y el firmware, del árbol; las herramientas de usuario, del repositorio.

## Comandos de todos los días

| Para qué | Comando |
|---|---|
| Estado de Suricata | `ubus call suricata-ips status` |
| Colas (atraso y descartes) | `cat /proc/net/netfilter/nfnetlink_queue` |
| Recargar reglas | `/etc/init.d/suricata-ips reload` |
| Actualizar reglas ahora | `/usr/sbin/suricata-ips-rules` |
| Historial de actualizaciones | `cat /var/log/suricata/rules-update.log` |
| Últimas alertas | `tail -5 /var/log/suricata/alerts.json` |
| Bans de Suricata | `cscli decisions list | grep -i suricata` |
| Métricas de CrowdSec | `cscli metrics` |
| Conexiones que entraron por el túnel | `conntrack -L -m 0x99` |
| Config efectiva de OpenSSH | `sshd -T` |

Si un menú nuevo no aparece en LuCI, es la caché: `rm -f /tmp/luci-indexcache*; rm -rf /tmp/luci-modulecache/` y volver a entrar.

## Rescate si OpenWrt no arranca

La SPI y el U-Boot no se tocaron, así que cualquier falla de OpenWrt se rescata igual que la primera vez: notebook con TFTP, cable al MGT y arranque de la imagen mínima en RAM (capítulo 03). Desde ahí se puede revisar p1 y p2 o reinstalar con los pasos del capítulo 04.

Para arrancar a mano el kernel instalado en p1, desde el prompt de U-Boot:

```
ext2load mmc 0:1 0x21000000 /boot/vmlinux.oct3-mp
bootoctlinux 0x21000000 numcores=4 endbootargs
```

## Actualizar OpenWrt

No usar `sysupgrade` (reinició por watchdog) ni `apk upgrade`. El procedimiento seguro:

1. Compilar la imagen nueva partiendo de `build/diffconfig`.
2. Arrancar la imagen mínima en RAM por TFTP.
3. Copiar el `ext4-sysupgrade.tar` al `/tmp` del PA y verificar su hash.
4. Repetir la instalación manual del capítulo 04: kernel a p1, `dd` del root a p2, verificación y `resize2fs`.

Con este método **se pierde todo lo configurado en `/etc`**. Hay dos formas de conservarlo:

- Poner los archivos en la carpeta `files/` del árbol de compilación (por ejemplo `files/etc/config/network`): quedan dentro de cada imagen.
- Hacer un backup de la configuración antes (`sysupgrade -b /tmp/backup.tar.gz` genera el archivo sin instalar nada) y restaurarlo después.

Y después reinstalar los paquetes propios: `luci-app-suricata-ips`, `luci-app-haproxy-sitios`, Suricata y sus librerías.

## Volver a PAN-OS (no probado)

El backup del capítulo 03 se tomó **después** del bootstrap: tiene el sysroot activo formateado, pero conserva la partición `maint`, el repositorio de imágenes de PAN-OS y la configuración. El camino sería:

1. Arrancar OpenWrt en RAM por TFTP.
2. Restaurar el eMMC desde la notebook y verificar el hash contra el del backup:

   ```bash
   cat ~/pa220-backup/pa220-emmc-full.img | ssh root@192.168.1.1 'dd of=/dev/mmcblk0 bs=1M && sync'
   ssh root@192.168.1.1 'md5sum /dev/mmcblk0'
   ```

3. Reiniciar, escribir `maint` en la cuenta regresiva y usar **Disk Image → Reinstall** con la versión de PAN-OS que haya en el repositorio.

La SPI no hace falta restaurarla, porque la instalación no la modificó. Su backup solo sirve si algún día se reemplaza el bootloader, y se escribe con un programador SPI.

## La VM de Oracle

La VM gratuita (1/8 de OCPU, 1 GB de RAM) se satura cuando los bots golpean su SSH. Síntomas: el SSH entra "a veces" y después ni saluda, y el ping por el túnel sube de unos 40 ms a 200 o más. Los sitios pueden seguir andando.

- Diagnóstico desde el PA: `ping 10.10.10.1` y `timeout 5 bash -c 'head -1 </dev/tcp/10.10.10.1/22'`.
- **Stop + Start, no Reboot**, desde la consola de OCI. Un Reboot ya dejó la VM colgada dos días. Si en 5 minutos sigue en "Stopping", Force stop. Al volver, la IP pública se mantuvo y el túnel levantó solo.
- Prevención: limitar el 22 de la VM y los puertos de administración a las IP propias en la *Security List*.

## Seguridad: lo que conviene revisar

- **Puertos publicados.** Cada port forward desde la VM es superficie de ataque. Servicios como la interfaz web de Proxmox, FTP o paneles de administración conviene no publicarlos, o limitarlos por IP de origen, o dejarlos accesibles solo por VPN.
- **DNS.** Si un servidor de la LAN publica su BIND, verificar desde afuera que no sea un resolver abierto (`dig @<IP_PUBLICA> google.com` tiene que dar `REFUSED`).
- **Backups.** Mantener una segunda copia del backup del eMMC en otro disco.
