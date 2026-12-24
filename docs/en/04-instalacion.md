# 04. Installing to the eMMC

*Versión en español: [../04-instalacion.md](../04-instalacion.md)*

The installation repartitions the eMMC (a 256 MiB p1 for the kernel, p2 with the rest for the root) and writes the full image. The PR's procedure uses `sysupgrade`, but on this device **it rebooted halfway through due to the watchdog**, so the write was finished by hand, replicating what `platform.sh` does.

> **Repartitioning is the point of no return: it wipes the whole eMMC.** Don't go any further without the backup from chapter 03, verified.

## 1. Preliminary checks

On the PA-220, with OpenWrt running in RAM:

```bash
for c in sfdisk mke2fs sysupgrade; do printf "%s: " $c; command -v $c || echo MISSING; done
df -h /tmp
free -m
```

All three tools have to be there, and `/tmp` needs room for the 1.1 GB image (there were 3.9 GB free).

The procedure was checked against the code that was built, not just against the PR's description. In the build tree:

```bash
git log -1 --format=%B 280dae5318 | sed -n '/sfdisk/,/sysupgrade/p'
cat target/linux/octeon/base-files/lib/upgrade/platform.sh
```

What matters in `platform.sh` for the PA-220:

- If `/dev/mmcblk0p3` exists (the PAN-OS layout), `sysupgrade` refuses to install: you have to repartition first.
- It mounts p1 as ext3 and writes the kernel to `/boot/vmlinux.oct3-mp`, the name Palo Alto's U-Boot looks for.
- It writes the root to the partition given by `root=` in `/proc/cmdline` (`/dev/mmcblk0p2`) and then runs `resize2fs -f`.

## 2. Getting the image onto the PA-220

From the laptop:

```bash
scp -O openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar root@192.168.1.1:/tmp/
sha256sum openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar
ssh root@192.168.1.1 'sha256sum /tmp/openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar'
```

`-O` is required: the minimal image has no SFTP server. Both hashes have to match.

## 3. Repartitioning the eMMC (point of no return)

On the PA-220 console:

```bash
sfdisk --wipe always --wipe-partitions always /dev/mmcblk0 <<'EOF'
label: dos
unit: sectors
start=2048, size=524288, type=83
start=526336, type=83
EOF
```

| Partition | Start | Sectors | Size |
|---|---|---|---|
| `mmcblk0p1` | 2048 | 524288 | 256 MiB |
| `mmcblk0p2` | 526336 | the rest | 27.3 GiB |

## 4. Formatting p1

```bash
sleep 2
mke2fs -F -t ext3 -b 4096 -I 128 /dev/mmcblk0p1
```

The *128-byte inodes cannot handle dates beyond 2038* warning is expected: `-I 128` is needed so that the `ext2load` in Palo Alto's old U-Boot can read the partition.

## 5. The `sysupgrade` attempt

```bash
sysupgrade -n /tmp/openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar
```

Right after *upgrade: Commencing upgrade. Closing all shell sessions.*, `*** NMI Watchdog interrupt on Core 0x00 ***` appeared, followed by a register dump and `*** Chip soft reset soon ***`. The device rebooted **without writing anything**.

The hypothesis, not confirmed: when it shuts down the services, `sysupgrade` stops servicing the OCTEON's hardware watchdog, and with a 1 GiB image (which is also read in full twice for validation) the watchdog expires before it finishes.

Since the repartitioning was already done, the device ends up at the U-Boot prompt. Not a big deal: boot the minimal image in RAM again (chapter 03) and install by hand.

## 6. Manual installation

Boot in RAM again, set a password, and copy the tar to `/tmp` again (it was lost with the reboot). Then, on the console, the same steps `platform.sh` performs, but with OpenWrt running normally and servicing the watchdog.

### Kernel to p1

You have to **check that `mount` actually mounted before copying**: on a first attempt that line was skipped and the kernel was copied to RAM instead of to p1.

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

Expected: `/dev/mmcblk0p1 on /boot type ext3` and the roughly 13 MB kernel in `/boot/boot/`.

### Root to p2

```bash
tar -Oxf "$T" sysupgrade-paloaltonetworks_pa-220/root | dd of=/dev/mmcblk0p2 bs=4096
sync
```

Result: `262143+2 records in/out`. The `+2` are partial reads from the pipe: the bytes are the same.

### Bit-for-bit verification

```bash
tar -Oxf "$T" sysupgrade-paloaltonetworks_pa-220/root | md5sum
dd if=/dev/mmcblk0p2 bs=1M count=1024 2>/dev/null | md5sum
```

Both hashes have to match.

### Expanding and checking

```bash
resize2fs -f /dev/mmcblk0p2
mkdir -p /mnt/root
mount -t ext4 /dev/mmcblk0p2 /mnt/root
df -h /mnt/root
cat /mnt/root/etc/openwrt_release
umount /mnt/root
sync
```

Result: a 26.9 GB root with about 176 MB used, and `DISTRIB_DESCRIPTION='OpenWrt SNAPSHOT ...'`.

## 7. First boot

With `reboot`, the device boots on its own from the eMMC. After the countdown there is a pause of about a minute and a half: Palo Alto's U-Boot reads the eMMC very slowly. This is normal on every boot.

These U-Boot messages can be ignored:

```
** Invalid partition 6 **
** Bad partition - mmc 0:6 **
** Invalid partition 3 **
** Bad partition - mmc 0:3 **
** Invalid partition 5 **
** Bad partition - mmc 0:5 **
```

U-Boot looks for partitions from the PAN-OS layout that no longer exist and then loads the kernel from p1. They appear before the countdown, so they come from the bootloader's internal code and can't be removed by changing variables (inferred from the order of the messages; it isn't documented).

Checks:

```bash
passwd
grep DESCRIPTION /etc/openwrt_release
df -h /
ip addr show br-lan | grep 'inet '
ls /sys/class/net/
lsusb
```

| Check | Result |
|---|---|
| Ports | `eth1` to `eth8` and `mgt` |
| Bridge | All 9 ports in `br-lan`, 192.168.1.1/24, DHCP enabled |
| USB | Two controllers, each with a USB 2.0 and a USB 3.0 hub |
| `loop0` to `loop3` | Internal OCTEON loopback ports, not physical |

LuCI is at `https://192.168.1.1` (self-signed certificate), user `root`.

## Post-installation details

- **Packages without internet:** the PA doesn't have a WAN yet. To install something from the repository you can give it temporary internet access through the laptop (`ip_forward` and an nftables `masquerade` on the laptop, default route on the PA towards 192.168.1.10). It's all lost on reboot.
- **Signed third-party packages:** if a repository's key signs the index and not each package, a standalone `.apk` downloaded with `apk fetch` needs `--allow-untrusted`. Copying the key to `/etc/apk/keys/` isn't enough.

## Next

[Chapter 05](05-red-y-tunel.md) sets up the WAN, the tunnel to Oracle and site publishing.
