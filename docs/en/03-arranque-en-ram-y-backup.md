# 03. Booting in RAM and taking a backup

*Versión en español: [../03-arranque-en-ram-y-backup.md](../03-arranque-en-ram-y-backup.md)*

Before installing anything you need a full backup of the device, and to take it you need a running system that can read the eMMC. The solution is to boot the minimal OpenWrt image **in RAM**, loaded over TFTP from the U-Boot prompt. Booting in RAM writes nothing to the device.

The problem is getting to that prompt: Palo Alto's U-Boot doesn't let you interrupt the boot with a key press.

## 1. TFTP server on the laptop

The laptop is connected with a direct cable to the PA-220's MGT port, with a static IP of 192.168.1.10/24 and no gateway.

```bash
sudo apt install tftpd-hpa
ip -br link
```

The default `tftpd-hpa` configuration works: folder `/srv/tftp`, port 69, `--secure` option.

Static IP on the wired NIC. With NetworkManager, a dedicated connection with high priority (on a single line: in zsh, the `\` line breaks broke when pasting):

```bash
sudo nmcli con add type ethernet ifname <WIRED_NIC> con-name pa220-mgt ipv4.method manual ipv4.addresses 192.168.1.10/24 ipv4.never-default yes ipv6.method disabled connection.autoconnect yes connection.autoconnect-priority 100
```

Start the service, copy the minimal image and check that it's being served:

```bash
sudo systemctl start tftpd-hpa
sudo cp openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin /srv/tftp/
stat -c %s /srv/tftp/openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin
curl -s -o /tmp/prueba.bin tftp://127.0.0.1/openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin && sha256sum /tmp/prueba.bin && rm /tmp/prueba.bin
```

Write down the size `stat` reports: it will be compared later with what U-Boot receives.

## 2. Maintenance mode and bootstrap

The only documented way to reach the U-Boot prompt is to make the kernel load fail. That's done from the PAN-OS maintenance menu, with a *bootstrap* of the `maint` component onto the active sysroot: it formats that sysroot, and on the next boot U-Boot can't find the kernel and stays at its prompt.

> **This is the first step that modifies the device: it wipes PAN-OS from the active sysroot.** The `maint` partition and the PAN-OS image repository are left untouched.

### Entering maintenance mode

1. Reboot the device with the console open at 9600.
2. When `Autoboot to default partition in 5 seconds. Enter 'maint' to boot to maint partition.` appears, type `maint` and press Enter. The letters may not be echoed.
3. Wait for the Maintenance Recovery Tool to load (several minutes) and choose **Continue**.

### Surveying the current state (read only)

**Get System Info** shows the platform, the revision, the active sysroot and the versions. **Disk Image → Advanced Options** asks for the maintenance password documented by Palo Alto (it isn't a credential specific to the device). Inside, **Status** shows what's on each partition. On this device:

| Partition | State | Version |
|---|---|---|
| sysroot0 | ACTIVE | 10.1.4-h4 |
| sysroot1 | EMPTY | — |
| maint | READY | 10.1.4-h4 |

### Bootstrap

In **Disk Image → Advanced Options**, the screen has `sysroot1` selected by default. **You have to change it to the active sysroot** (here, `sysroot0`): with the empty one, the normal boot wouldn't fail.

| Block | Selection |
|---|---|
| Version | `(X) panos-10.1.4-h4` |
| Partition | `(X) sysroot0` (the active one) |
| Component | `(X) maint` |

Don't touch Factory Reset, Reinstall, Bootloader Recovery, Purge, Revert or Boot. Expected result: `Status: Success`. Then **Reboot**, without pressing any keys during the countdown:

```
** File not found /boot/vmlinux.oct3-mp **
## No elf image at address 0x21000000
Kingfisher(ram) (mp)#
```

## 3. Booting OpenWrt in RAM

U-Boot doesn't save its variables (`Using default environment`), so these commands have to be repeated on every manual boot:

```
setenv ipaddr 192.168.1.1
setenv serverip 192.168.1.10
setenv ethact octrgmii0
ping 192.168.1.10
tftpboot 0x21000000 openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin
bootoctlinux 0x21000000 numcores=4 endbootargs
```

- The `ping` has to say `host 192.168.1.10 is alive`.
- `tftpboot` has to report the same number of bytes as `stat` on the laptop. **If they don't match, don't boot.**

OpenWrt takes about a minute. MGT ends up in `br-lan` with 192.168.1.1. Set a root password (`passwd`, it only lives in RAM) and you can SSH in from the laptop. Each RAM boot generates a new host key: before reconnecting, run `ssh-keygen -R 192.168.1.1`.

Disk survey, read only:

```bash
cat /proc/partitions
cat /proc/mtd
cat /proc/cmdline
```

| Device | Contents |
|---|---|
| `mmcblk0` | The whole eMMC, with the PAN-OS layout (p1 to p8) |
| `mmcblk0boot0` and `boot1` | eMMC boot partitions, 8 MiB each (empty) |
| `mtd0` | The whole SPI flash with the bootloaders |

`/proc/cmdline` says `root=/dev/mmcblk0p2`: that's where the root goes during installation.

## 4. Full backup

The backup is taken from the laptop over SSH, reading the PA-220's devices while OpenWrt runs in RAM.

> This backup is the only way back to PAN-OS. It contains the device's serial number and MAC addresses: **don't publish it**.

### SPI flash and boot partitions

```bash
mkdir -p ~/pa220-backup && cd ~/pa220-backup
ssh root@192.168.1.1 'cat /dev/mtd0' > pa220-spi-mtd0.bin
ssh root@192.168.1.1 'cat /dev/mmcblk0boot0' > pa220-emmc-boot0.bin
ssh root@192.168.1.1 'cat /dev/mmcblk0boot1' > pa220-emmc-boot1.bin
sha256sum *.bin
ssh root@192.168.1.1 'sha256sum /dev/mtd0 /dev/mmcblk0boot0 /dev/mmcblk0boot1'
```

### Whole eMMC

```bash
ssh root@192.168.1.1 'cat /dev/mmcblk0' | dd of=pa220-emmc-full.img bs=1M status=progress
```

Actual speed: 11 to 18 MB/s. The bottleneck is SSH encryption on the PA-220's CPU. About 35 minutes in total.

**If it gets interrupted**, it can be resumed from the last complete MiB without copying again what's already there. Here it was interrupted by an accidental Ctrl+C (while trying to copy text from the terminal) at 24.47 GB:

```bash
truncate -s $((23338*1048576)) pa220-emmc-full.img
ssh root@192.168.1.1 'dd if=/dev/mmcblk0 bs=1M skip=23338' | \
  dd of=pa220-emmc-full.img bs=1M seek=23338 conv=notrunc iflag=fullblock status=progress
ls -l pa220-emmc-full.img
```

The final size has to be exactly the size of the eMMC (29,595,009,024 bytes on this device).

### Verification

In two terminals, in parallel (the hash on the PA-220 takes much longer, because it reads the whole eMMC with its CPU):

```bash
ssh root@192.168.1.1 'md5sum /dev/mmcblk0'
md5sum ~/pa220-backup/pa220-emmc-full.img
```

Both hashes have to match. Save them alongside the backup:

```bash
md5sum pa220-emmc-full.img > pa220-emmc-full.img.md5
sha256sum pa220-spi-mtd0.bin pa220-emmc-boot0.bin pa220-emmc-boot1.bin > pa220-otros.sha256
```

It's a good idea to keep a second copy of the backup on another disk.

### Original PAN-OS partition table (preserved inside the backup)

| Partition | Start | End | Size | Type |
|---|---|---|---|---|
| p1 | 16 | 3967 | 1.9 MB | Linux |
| p2 (sysroot0) | 3968 | 8004031 | 3.8 GB | Linux |
| p3 (sysroot1) | 8004032 | 16004095 | 3.8 GB | Linux |
| p4 | 16004096 | 57802751 | 19.9 GB | Extended |
| p5 | 16004112 | 40004159 | 11.4 GB | Linux |
| p6 | 40004176 | 48004223 | 3.8 GB | Linux |
| p7 | 48004240 | 48008191 | 1.9 MB | Swap |
| p8 | 48008208 | 57802751 | 4.7 GB | Linux |

## Next

With the backup verified, [chapter 04](04-instalacion.md) repartitions the eMMC and installs the full image.
