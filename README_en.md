# PA-220 running OpenWrt

*Versión en español: [README.md](README.md). The full documentation is available in English in [`docs/en/`](docs/en/) and in Spanish in [`docs/`](docs/).*

An unlicensed Palo Alto PA-220 turned into the edge router of a homelab with OpenWrt: a WireGuard tunnel to get around CGNAT, SNI-based site publishing without decrypting traffic, attacker blocking with CrowdSec, and inline IPS with Suricata 8, all manageable from LuCI.

<p align="center">
  <img src="docs/img/rack-pa220.jpg" alt="The PA-220 at the top of the rack, with the console showing a server's status" width="45%">
  &nbsp;
  <img src="docs/img/rack-completo.jpg" alt="The full homelab rack, with the PA-220 at the top and the servers below" width="45%">
</p>
<p align="center"><em>The PA-220 (top, in blue) in the homelab rack, alongside the servers it protects.</em></p>

This repository documents how it was done, in the order it was done, including the problems that came up and how they were solved. The goal is that someone with another PA-220 can reproduce it and understand the reasoning behind each decision.

> **Warning.** The installation repartitions the device's eMMC and wipes PAN-OS. The only way back is a full backup taken beforehand (chapter 03). Everything here was done on an OpenWrt snapshot built from a pull request that had not been merged yet. This is not a configuration supported by Palo Alto or by OpenWrt. Before going further, read the [notice](AVISO.md#notice): this project is not affiliated with Palo Alto Networks and is not a recommendation.

## What ended up working

- **OpenWrt SNAPSHOT** (kernel 6.18) built from [PR #26312](https://github.com/openwrt/openwrt/pull/26312), installed on the eMMC and booting from Palo Alto's original bootloader, which was left untouched.
- **Inbound access despite CGNAT**: a free Oracle Cloud VM with a public IP forwards traffic through a WireGuard tunnel to the PA-220.
- **Real client IPs**: the VM forwards without masquerading, and the PA-220 sends replies back through the tunnel for connections that came in through it (policy routing with conntrack marks). Without this, logs and CrowdSec would only ever see the VM's IP.
- **HAProxy with SNI passthrough**: publishes several domains on port 443 without decrypting anything; each server keeps its own certificate. Managed with a custom LuCI app, `luci-app-haproxy-sitios`.
- **CrowdSec**: engine and bouncer on the PA-220, with the community blocklist plus local detections (port scans, SSH brute force).
- **Suricata 8 as an inline IPS** (NFQUEUE, 4 queues, *fail-open*), with ~53,000 ET Open rules updated daily and the reputation rules set to `drop`. Its alerts feed CrowdSec, which bans at the firewall.
- **`luci-app-suricata-ips`**: a custom LuCI app to monitor and act: dashboard, filterable alerts, ban or unban, suppress or disable signatures, service control.

## Architecture

```
                          Internet
                             |
                             v
         Oracle Cloud VM (public IP, firewalld)
         per-port forwarding to 10.10.10.2, no masquerade
                             |
                 WireGuard 10.10.10.1 <-> 10.10.10.2 (MTU 1420)
                             |
                             v
   +------------------- PA-220 running OpenWrt ---------------+
   | oracle zone (wgoci): HAProxy SNI on :80 and :443         |
   |                      port forwards to the LAN            |
   |                      return policy routing (0x99)        |
   | CrowdSec: engine + nftables bouncer                      |
   | Suricata 8: inline IPS, NFQUEUE 4-7, ET Open             |
   | WAN (eth1): ISP router, behind CGNAT                     |
   | LAN (br-lan, 192.168.1.0/24): servers                    |
   +----------------------------------------------------------+
```

## The hardware

| Item | Value |
|---|---|
| Model | Palo Alto PA-220 (KINGFISHER board, revision 1.1) |
| CPU | Cavium/Marvell OCTEON III CN7130, 4 MIPS64 cores at 1 GHz |
| RAM | 8 GiB |
| Storage | 27.6 GiB eMMC and 16 MiB SPI flash (bootloaders) |
| Ports | MGT plus 8 gigabit ports |
| Console | 9600 8N1, RJ-45 or micro USB |

## Where to start

The chapters are in `docs/en/` (Spanish originals in `docs/`), in the order the work was done:

1. [Hardware and why OpenWrt](docs/en/01-hardware-y-decision.md)
2. [Building the image](docs/en/02-compilacion.md)
3. [Booting from RAM and taking a backup](docs/en/03-arranque-en-ram-y-backup.md)
4. [Installing to the eMMC](docs/en/04-instalacion.md)
5. [Network, tunnel to Oracle and HAProxy](docs/en/05-red-y-tunel.md)
6. [CrowdSec, SSH and remote access](docs/en/06-crowdsec-y-ssh.md)
7. [Building Suricata](docs/en/07-suricata-compilacion.md)
8. [Suricata as an IPS](docs/en/08-suricata-ips.md)
9. [The LuCI app for Suricata](docs/en/09-luci-app-suricata-ips.md)
10. [Performance](docs/en/10-rendimiento.md)
11. [Operations and recovery](docs/en/11-operacion-y-recuperacion.md)

Plus a table of [every problem and its solution](docs/en/problemas.md), and [screenshots](docs/en/screens.md) of both LuCI apps.

## Repository contents

| Folder | Contents |
|---|---|
| `docs/` | The documentation, by chapter (Spanish originals; English translation in `docs/en/`) |
| `build/` | What you need to reproduce the build: `diffconfig`, package seed, `feeds.conf` and the base commit |
| `package/luci-app-suricata-ips/` | OpenWrt package: UI, ucode backend, scripts, init and configuration for Suricata IPS |
| `package/luci-app-haproxy-sitios/` | OpenWrt package: SNI-based site publishing with HAProxy |
| `config/pa/` | The PA-220 configuration, sanitized, for reference |

In `config/pa/`, keys, credentials, domains and public IPs are replaced with placeholders (`<WG_PRIVATE_KEY_PA>`, `example.com`, `203.0.113.10`). They are examples to understand the setup, not to copy as-is.

## Rules worth following on this device

- **`apk add` yes, `apk upgrade` never.** The image is a locally built snapshot: an upgrade mixes versions.
- **Kernel modules (`kmod-*`) always come from your own build tree**, never from the package repository, because they must match the kernel exactly.
- **Userspace packages from the repository only if they don't upgrade anything.** Run `apk add --simulate` first: if any line says `Upgrading`, build that package in your own tree instead.
- **Don't use `sysupgrade`.** On this device it rebooted halfway through due to the hardware watchdog (chapter 04). To update, repeat the manual installation.

## Credits

- The authors of PR #26312, who added PA-220 support to OpenWrt.
- [OpenWrt](https://openwrt.org/), [Suricata](https://suricata.io/) (OISF), [CrowdSec](https://www.crowdsec.net/) and the [ET Open](https://rules.emergingthreats.net/) rules by Proofpoint.
- The community feed [gromfeeds](https://github.com/grommish/gromfeeds), which provides the Suricata 8 recipe.
- The documentation, scripts and both LuCI apps were developed with the assistance of Claude (Anthropic).

## License

GPL-2.0, same as OpenWrt. See [LICENSE](LICENSE).
