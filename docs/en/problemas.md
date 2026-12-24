# Problems found and their solutions

*Versión en español: [../problemas.md](../problemas.md)*

Every problem in the project in a single table, in the order they came up. The details of each one are in its chapter.

| Stage | Problem | Cause | Solution |
|---|---|---|---|
| Build | The first image came out without LuCI or VPN | The package seed never made it into `.config` | Add it, run `make defconfig` and check with the `MISSING` line check before building |
| Build | The `luci-i18n-*-es` packages were missing | LuCI only builds language packages when the language is enabled | `CONFIG_LUCI_LANG_es=y` |
| Build | Nonexistent names: `acme`, `snmpd`, `mtr`, `luci-app-openvpn`, `proto-bonding`, `frr-vtysh` | Packages renamed or removed in this version | `acme-acmesh`, `snmpd-ssl`, `mtr-nojson`; the other three are removed |
| Build | `strongswan-full` wouldn't get selected | It depends on `CONFIG_DEVEL` and on the base `strongswan` package | `CONFIG_DEVEL=y` and `CONFIG_PACKAGE_strongswan=y` |
| Build | `snmpd-nossl` / `snmpd-ssl` conflict in `package/install` | `luci-app-snmpd` pulled in the `nossl` variant | `# CONFIG_PACKAGE_snmpd-nossl is not set` |
| Build | `make_ext4fs`: *out of space* | The system takes ~167 MiB and the root partition was 104 MiB | `CONFIG_TARGET_ROOTFS_PARTSIZE=1024` |
| Build | qt5/qt6 *recursive dependency* errors | Known warnings from the `video` feed | Harmless, ignored |
| TFTP | `'u005c'` error in `nmcli` | zsh broke the `\` line breaks when pasting | Command on a single line |
| Bootstrap | The menu has `sysroot1` selected | Default value | Switch to the active sysroot before running it; with the empty one, the normal boot doesn't fail |
| OpenWrt in RAM | `ip -br` doesn't exist | The minimal image uses BusyBox's `ip` | `ip addr show br-lan` |
| OpenWrt in RAM | Host key warning when reconnecting | Each RAM boot generates a new SSH key | `ssh-keygen -R 192.168.1.1` |
| Backup | The eMMC copy was interrupted at 24.47 GB | Accidental Ctrl+C in the terminal | Resume with `truncate` and `dd` with `skip`/`seek` and `conv=notrunc` |
| Installation | `scp` fails against the minimal image | It has no SFTP server | `scp -O` |
| Installation | `sysupgrade` rebooted with *NMI Watchdog interrupt* without writing anything | Probably the hardware watchdog stops being serviced during the upgrade and expires with the 1 GiB image (not confirmed) | Manual installation following the steps in `platform.sh` |
| Installation | The kernel was copied to RAM instead of p1 | The `mount` line was skipped | Check with `mount \| grep mmcblk0p1` before copying |
| Boot | `Invalid partition 6/3/5` messages in U-Boot | Palo Alto's U-Boot looks for the PAN-OS layout | Cosmetic; ignored |
| Packages | `apk add` with `wget ... error 4` errors | Without internet, apk tries to update the indexes | `--no-network` or temporary internet access |
| Packages | `wget error 8` and *ADB integrity error* | Stale snapshot index | `apk update` and simulate again |
| Packages | `UNTRUSTED signature` with a standalone `.apk` | The repository key signs the index, not the packages | `--allow-untrusted` |
| Tunnel | The VM's WireGuard interface had MTU 8920 | Inherited from OCI's jumbo-frame network | MTU 1420 live and in `wg0.conf` |
| Tunnel | Intermittent drops during the migration | The same WireGuard key active on two machines | Shut down the old machine at the same moment |
| LuCI | HAProxy couldn't take ports 80 and 443 | uhttpd was listening on those ports | LuCI moved to 4443 and 8000 |
| HAProxy | The site wouldn't load from outside, even though HAProxy answered on the PA | HAProxy runs on the PA (input) and the `oracle` zone had input DROP | `Allow-HAProxy-Oracle` rule (TCP 80 and 443) |
| HAProxy | The listening IP was lost on save | Dynamic list: without Enter or "+" the value doesn't count | Enter before saving, or `uci add_list` |
| HAProxy | A change to a backend wasn't applied | Saving in the dialog only keeps the change in memory | Save in the dialog and then "Save & Apply" |
| Network | Logs and CrowdSec saw everything as 10.10.10.1 | The VM was masquerading | No masquerading on the VM, plus return policy routing with the `0x99` mark |
| Network | Port forwards hung after the handshake | MSS 1460 against a 1420 MTU on the tunnel | `mtu_fix` on the `oracle` zone |
| CrowdSec | `apk` reported "1 error" on every operation | `crowdsec` and the bouncer both ship `/etc/config/crowdsec` | `bouncer` section added by hand and `apk fix --force-overwrite` after a backup |
| CrowdSec | The engine wasn't analyzing anything | `acquis.yaml` pointed to files that don't exist on OpenWrt | Syslog source on 127.0.0.1:4242 with `logd` forwarding there |
| SSH | CrowdSec didn't recognize failed attempts | Its parser doesn't understand dropbear's format | Migration to OpenSSH |
| SSH | SSH was lost when restarting OpenSSH | `restart` killed the session and the script before the start, with dropbear already shut down | Start `sshd` from LuCI and always use `reload` |
| SSH | *REMOTE HOST IDENTIFICATION HAS CHANGED* | OpenSSH's host key differs from dropbear's | `ssh-keygen -R <IP>` on every machine |
| ACME | Issuance died without leaving anything in `/etc/acme` | acme.sh 3.1.8 rejects `ec-256` without `--force`, and the error doesn't show up in the log | `key_type ec384` |
| ACME | The Porkbun API answered `API_ACCESS_DISABLED` | API access is off by default on each domain | Enable it in the domain details |
| Packages | `ss` couldn't be installed from the repository | It depends on `kmod-netlink-diag`, which doesn't exist for this kernel | Build both in your own tree |
| Snort | `snort-rules` failed even with `--help` | `set -u` error in the script | Snort was dropped in favor of Suricata |
| Snort / Suricata | Slow `pcre` rules | The image's PCRE2 had no JIT | Rebuild `libpcre2` with `CONFIG_PCRE2_JIT_ENABLED=y` |
| Suricata | Hours-long build running out of memory | The Rust toolchain builds LLVM for the host | 16 GB temporary swap and patience |
| Suricata | `suricata -T` printed nothing | The console is disabled in the configuration | Read `suricata.log` |
| Suricata | `-T` exited with an error | No rules had been downloaded yet | Download the rules before validating |
| Suricata | Risk of cutting off all forward traffic | The package's `90-suricata` hotplug creates a queue 0 without `bypass` if its UCI is enabled | Delete the hotplug and the old init script |
| Suricata + CrowdSec | Suricata alerts never produced a ban | The community scenario for severity 2 has capacity 2 with `distinct` and no `remediation` | Local `trigger` scenario for the reputation signatures |
| Suricata | Suppressing a blocked alert didn't stop the blocking | In IPS mode, suppressing only removes the alert | Disable the signature instead of suppressing it |
| Performance | With `iperf3 -P 4` all traffic went to a single queue | The NFQUEUE hash uses only the IPs, not the ports | Expected behavior: one core per pair of hosts |
