# 11. Operations and recovery

*Versión en español: [../11-operacion-y-recuperacion.md](../11-operacion-y-recuperacion.md)*

## Device rules

- **`apk add` yes, `apk upgrade` never.** The image is a locally built snapshot: an upgrade mixes versions.
- **`kmod-*` always from your own tree.** The repository's modules don't match the kernel that was built.
- **Userspace packages from the repository only if `apk add --simulate` shows no `Upgrading`.** If it would upgrade some library, build it in your own tree.
- If `apk` shows `wget ... error 8` or integrity errors, the snapshot index is stale: `apk update` and simulate again.

### Example: a package that depends on a kernel module

`ss` (from `iproute2`) depends on `kmod-netlink-diag`, which doesn't exist in the repository for this kernel. Both are built in the tree:

```bash
echo 'CONFIG_PACKAGE_kmod-netlink-diag=m' >> .config
echo 'CONFIG_PACKAGE_ss=m' >> .config
make defconfig
make package/kernel/linux/compile package/network/utils/iproute2/compile -j$(nproc)
```

The same goes for any USB device that needs drivers (a Wi-Fi adapter, for example): the `kmod-*` and the firmware from the tree; the userspace tools from the repository.

## Everyday commands

| Purpose | Command |
|---|---|
| Suricata status | `ubus call suricata-ips status` |
| Queues (backlog and drops) | `cat /proc/net/netfilter/nfnetlink_queue` |
| Reload rules | `/etc/init.d/suricata-ips reload` |
| Update rules now | `/usr/sbin/suricata-ips-rules` |
| Update history | `cat /var/log/suricata/rules-update.log` |
| Latest alerts | `tail -5 /var/log/suricata/alerts.json` |
| Suricata bans | `cscli decisions list | grep -i suricata` |
| CrowdSec metrics | `cscli metrics` |
| Connections that came in through the tunnel | `conntrack -L -m 0x99` |
| Effective OpenSSH config | `sshd -T` |

If a new menu doesn't show up in LuCI, it's the cache: `rm -f /tmp/luci-indexcache*; rm -rf /tmp/luci-modulecache/` and log in again.

## Rescue if OpenWrt won't boot

The SPI flash and U-Boot were never touched, so any OpenWrt failure is rescued the same way as the first time: laptop with TFTP, cable to MGT and boot the minimal image in RAM (chapter 03). From there you can inspect p1 and p2 or reinstall with the steps from chapter 04.

To manually boot the kernel installed on p1, from the U-Boot prompt:

```
ext2load mmc 0:1 0x21000000 /boot/vmlinux.oct3-mp
bootoctlinux 0x21000000 numcores=4 endbootargs
```

## Upgrading OpenWrt

Don't use `sysupgrade` (it rebooted due to the watchdog) or `apk upgrade`. The safe procedure:

1. Build the new image starting from `build/diffconfig`.
2. Boot the minimal image in RAM over TFTP.
3. Copy the `ext4-sysupgrade.tar` to the PA's `/tmp` and check its hash.
4. Repeat the manual installation from chapter 04: kernel to p1, `dd` of the root to p2, verification and `resize2fs`.

With this method **everything configured in `/etc` is lost**. There are two ways to keep it:

- Put the files in the build tree's `files/` folder (for example `files/etc/config/network`): they end up inside every image.
- Back up the configuration first (`sysupgrade -b /tmp/backup.tar.gz` creates the archive without installing anything) and restore it afterwards.

And then reinstall your own packages: `luci-app-suricata-ips`, `luci-app-haproxy-sitios`, Suricata and its libraries.

## Going back to PAN-OS (untested)

The chapter 03 backup was taken **after** the bootstrap: the active sysroot is formatted, but it keeps the `maint` partition, the PAN-OS image repository and the configuration. The path would be:

1. Boot OpenWrt in RAM over TFTP.
2. Restore the eMMC from the laptop and check the hash against the backup's:

   ```bash
   cat ~/pa220-backup/pa220-emmc-full.img | ssh root@192.168.1.1 'dd of=/dev/mmcblk0 bs=1M && sync'
   ssh root@192.168.1.1 'md5sum /dev/mmcblk0'
   ```

3. Reboot, type `maint` during the countdown and use **Disk Image → Reinstall** with the PAN-OS version available in the repository.

The SPI flash doesn't need restoring, because the installation didn't modify it. Its backup is only useful if the bootloader is ever replaced, and it's written back with an SPI programmer.

## The Oracle VM

The free VM (1/8 OCPU, 1 GB of RAM) gets saturated when bots hammer its SSH. Symptoms: SSH logs in "sometimes" and then doesn't even greet, and ping through the tunnel goes up from about 40 ms to 200 or more. The sites may keep working.

- Diagnosis from the PA: `ping 10.10.10.1` and `timeout 5 bash -c 'head -1 </dev/tcp/10.10.10.1/22'`.
- **Stop + Start, not Reboot**, from the OCI console. A Reboot once left the VM hung for two days. If it's still "Stopping" after 5 minutes, Force stop. When it came back, the public IP was kept and the tunnel came up on its own.
- Prevention: restrict the VM's port 22 and the management ports to your own IPs in the *Security List*.

## Security: things worth reviewing

- **Published ports.** Every port forward from the VM is attack surface. Services like the Proxmox web interface, FTP or admin panels are better left unpublished, restricted by source IP, or reachable only over VPN.
- **DNS.** If a LAN server publishes its BIND, check from outside that it isn't an open resolver (`dig @<PUBLIC_IP> google.com` should return `REFUSED`).
- **Backups.** Keep a second copy of the eMMC backup on another disk.
