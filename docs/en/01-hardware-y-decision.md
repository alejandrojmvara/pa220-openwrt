# 01. Hardware and why OpenWrt

*Versión en español: [../01-hardware-y-decision.md](../01-hardware-y-decision.md)*

## The starting point

A PA-220 without a valid license still boots PAN-OS, but it is frozen: no access to software updates or subscriptions (threat prevention, URL filtering, signatures). For a homelab it is a firewall with good hardware and a system that goes stale.

Three paths were evaluated:

| Option | Assessment |
|---|---|
| Keep PAN-OS without a license | Works, but with no updates or signatures. Solves nothing in the medium term. |
| Community firmware with a replaced bootloader | Requires reflashing the bootloader in the SPI flash. If something goes wrong there, the device won't boot and can only be recovered with an SPI programmer. |
| **OpenWrt from PR #26312** | Official support on its way (not merged yet) and, above all, **it boots from Palo Alto's original bootloader without touching it**. The SPI flash stays intact and the TFTP rescue path is always available. |

OpenWrt was chosen precisely because it leaves the bootloader alone: any later mistake can be rescued by booting an image in RAM (chapter 03), and with an eMMC backup you can go back to PAN-OS.

## Device details

| Item | Value |
|---|---|
| Model | PA-220 (KINGFISHER board, revision 1.1) |
| CPU | Cavium/Marvell OCTEON III CN7130, 4 MIPS64 cores at 1 GHz |
| RAM | 8 GiB |
| eMMC | 27.56 GiB (29,595,009,024 bytes) |
| SPI flash | Winbond W25Q128BV, 16 MiB |
| Original PAN-OS | 10.1.4-h4 |
| U-Boot | 10.1.4.2-13 (two copies in the SPI flash: 0x10000 and 0x100000) |
| Console | 9600 8N1, no flow control (RJ-45 or micro USB, MCP2221 chip) |

The OCTEON III has a hardware regular expression accelerator (HFA). It was looked into for Suricata and **it can't be used**: its SDK belongs to Marvell and is not public (chapter 07). All processing runs on the 4 MIPS cores.

### Ports and interfaces

| Physical port | In U-Boot | In OpenWrt |
|---|---|---|
| MGT | `octrgmii0` (the one used for TFTP) | `mgt` |
| 1 to 8 | `octeth0` to `octeth7` | `eth1` to `eth8` |

With OpenWrt's default configuration, all 9 ports are in the `br-lan` bridge with 192.168.1.1/24. Later on, `eth1` becomes the WAN (chapter 05).

## Working environment

| Machine | Purpose |
|---|---|
| Build machine (Linux x86_64, regular user) | Building OpenWrt and the packages. In this project it is called **oraculo**. |
| Linux laptop | TFTP server to boot the PA-220 in RAM, backup destination and SSH to the device. Connected with a direct cable to the MGT port. |
| PC with a serial console | The PA-220 console at 9600 8N1 (PuTTY or similar, with logging enabled). |

The serial console is essential: maintenance mode, the U-Boot prompt and the installation are all done from there.

## Next

[Chapter 02](02-compilacion.md) builds two images: a minimal one to boot in RAM and take the backup, and a full one to install.
