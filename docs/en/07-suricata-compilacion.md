# 07. Building Suricata

*Versión en español: [../07-suricata-compilacion.md](../07-suricata-compilacion.md)*

## The requirements

The goal was an inline IPS that would inspect everything coming in from the internet (the tunnel) and the traffic between the LAN and the internet, that would coexist with fw4, with the `0x99` mark policy routing and with CrowdSec, and that would also feed CrowdSec. Before deciding, it was necessary to measure whether the device could handle it.

## Snort or Suricata

The image already shipped Snort 3 through the package seed, so the analysis started there. It got as far as being configured on NFQUEUE, but several problems showed up:

- The package's rules script (`snort-rules`) failed even with `--help`, because of a `set -u` error (unset variables).
- **PCRE without JIT in the image:** more than a thousand rules with regular expressions ran interpreted, much slower on a 1 GHz MIPS.

The final decision was **Suricata 8**, for three reasons:

- **`eve.json`**: its JSON output integrates directly with CrowdSec, which has an official collection for Suricata.
- **Hot rule reload** with a signal (`USR2`), without interrupting inspection.
- **`workers` mode with several NFQUEUE queues**, one per core.

## The OCTEON's hardware acceleration (HFA)

The OCTEON III has a hardware regular expression engine (*Hyper Finite Automata*). In theory it would be ideal for an IPS. In practice **it can't be used**: the Marvell SDK that drives it is not public, and neither Suricata nor Snort support it. Everything runs on the 4 MIPS cores.

## The recipe: the gromfeeds feed

OpenWrt doesn't ship Suricata 8 in its feeds. The community feed `gromfeeds` was used. In `feeds.conf` (a copy of `feeds.conf.default` with this line added, see `build/feeds.conf`):

```
src-git gromfeeds https://github.com/grommish/gromfeeds.git
```

```bash
./scripts/feeds update gromfeeds
./scripts/feeds install suricata
make menuconfig
```

In the Suricata menu the package was marked as a module (`M`) and only these options were kept:

| Option | Purpose |
|---|---|
| NFQUEUE | Inline IPS (the one in use) |
| AF_PACKET | Passive mode, just in case |
| Unix socket | Commands to the running process |

```
CONFIG_PACKAGE_suricata=m
CONFIG_SURICATA_ENABLE_AF_PACKET=y
CONFIG_SURICATA_ENABLE_NFQUEUE=y
CONFIG_SURICATA_ENABLE_UNIX_SOCKET=y
```

### PCRE2 with JIT

Rules using `pcre` are evaluated much faster with PCRE2's JIT compiler. The library in the image came without JIT, so it was rebuilt:

```
CONFIG_PCRE2_JIT_ENABLED=y
```

### Rust and memory

Suricata 8 needs Rust, and the first time around the tree builds the Rust toolchain for the host, which includes LLVM. **It takes several hours** and uses a lot of memory. To keep the compiler from running out of RAM, a temporary swap file was added (not left in `fstab`):

```bash
sudo fallocate -l 16G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
```

Build:

```bash
make package/suricata/compile -j$(nproc)
make package/libs/pcre2/compile -j$(nproc)
find bin/packages -name 'suricata-*.apk' -o -name 'libpcre2-*.apk' -o -name 'libnetfilter-queue*.apk'
```

The resulting packages:

| Package | Source |
|---|---|
| `suricata-8.0.3-r1.apk` | gromfeeds feed |
| `libpcre2` with JIT | Own tree |
| `libnetfilter-queue1` | Own tree |

### Installing on the PA

Device rule: a userspace package from the repository is installed only if `apk add --simulate` shows no `Upgrading` line. Otherwise it comes from the own tree. With that in mind, the `.apk` files were copied to the PA and:

```sh
cd /tmp
apk add --simulate --allow-untrusted ./libpcre2-*.apk ./libnetfilter-queue1-*.apk ./suricata-*.apk
apk add --allow-untrusted ./libpcre2-*.apk ./libnetfilter-queue1-*.apk ./suricata-*.apk
suricata --build-info | grep -iE 'version|nfqueue|jit'
```

**Suricata 8 runs on the OCTEON III without illegal instruction errors** (`SIGILL`), which was the main concern with a Rust binary for MIPS64.

## What the package ships and what isn't used

Besides the binary, the gromfeeds recipe installs an init script (`/etc/init.d/suricata`) with its UCI configuration, rules scripts and a firewall hotplug. In this project **they aren't used** and were deleted (chapter 08). The main reason is the hotplug `/etc/hotplug.d/firewall/90-suricata`: if the package's UCI is ever enabled, on every firewall reload it creates a table that sends **all forward traffic to queue 0 without `bypass`**. Nothing listens on that queue, and the PA would cut off all traffic going through it.

If the package is reinstalled, those files come back. The alternative is to remove them from the recipe in the build tree.

## Next

[Chapter 08](08-suricata-ips.md) configures Suricata as an inline IPS and integrates it with CrowdSec.
