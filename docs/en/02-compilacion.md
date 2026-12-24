# 02. Building the image

*Versión en español: [../02-compilacion.md](../02-compilacion.md)*

The image is built on a Linux x86_64 machine, as a regular user (not root), from the OpenWrt PR #26312 branch. Two sets of images come out of it:

- a small **minimal** one, to boot in RAM over TFTP and take the backup (chapter 03);
- a **full** one, with all the packages, to install on the eMMC (chapter 04).

Everything needed to reproduce it is in `build/`:

| File | What it is |
|---|---|
| `openwrt-base-commit.txt` | The exact commit the build started from (the last one in the PR) |
| `feeds.conf` | The feeds used, including `gromfeeds` for Suricata 8 (chapter 07) |
| `feeds-commits.txt` | The exact commit of each feed used for the published images |
| `pa220.seed` | The package seed, already fixed |
| `diffconfig` | Only what differs from the default `.config`. The full configuration can be rebuilt from it |

## 1. Dependencies

On Ubuntu or Debian:

```bash
sudo apt update
sudo apt install build-essential clang flex bison g++ gawk gcc-multilib g++-multilib \
  gettext git libncurses-dev libssl-dev python3-setuptools rsync swig unzip zlib1g-dev file wget
```

## 2. Source code and the PR branch

```bash
git clone https://github.com/openwrt/openwrt.git && cd openwrt
git fetch origin pull/26312/head:pa220 && git checkout pa220
./scripts/feeds update -a && ./scripts/feeds install -a
```

PR commits included in this build:

| Commit | Description |
|---|---|
| 314a91099c | octeon: distribute PA-220 receive groups across four cores |
| 0d23b02354 | octeon: initialize CN70xx PKO queue resources |
| 70d646e600 | octeon: backport TX cleanup scheduling fix |
| 280dae5318 | octeon: add support for Palo Alto Networks PA-220 (its message includes the installation procedure) |
| 5700101d7c | OpenWrt base the PR is applied on |

If the PR has changed since then, you can go back to that commit to reproduce exactly the same build with `git checkout $(cut -d' ' -f1 build/openwrt-base-commit.txt)`.

## 3. Configuration with `make menuconfig`

| Menu | Value |
|---|---|
| Target System | Cavium Networks Octeon |
| Subtarget | Generic |
| Target Profile | Palo Alto Networks PA-220 |
| Target Images → ramdisk | Enabled (produces the initramfs for TFTP) |
| Target Images → ext4 | Enabled. Reserved blocks 0, block size 4k, journaling enabled |
| Target Images → squashfs | Irrelevant (not used on the PA-220) |
| Root filesystem partition size | 104 MiB (default) for the minimal image; **1024 MiB** for the full one |
| Make /var persistent | Disabled |

## 4. First build: the minimal image

```bash
make download -j8
make -j$(nproc)
mkdir -p ~/pa220-imagenes/minima
cp bin/targets/octeon/generic/*pa-220* bin/targets/octeon/generic/sha256sums ~/pa220-imagenes/minima/
```

This first build came out **without extra packages**, because the seed hadn't been added to `.config` yet. It was a mistake, but a useful one: the minimal initramfs is 24 MB, under the practical limit of about 32 MB that TFTP usually has with this U-Boot. The full image's initramfs is 181 MB and can't be used to boot in RAM.

It's worth doing on purpose: **build first without the seed and keep the minimal image aside**. It's the one used for the backup, for the installation and for any future rescue.

## 5. The package seed

`build/pa220.seed` is a list of `CONFIG_PACKAGE_...=y` lines appended to the end of `.config`. It includes LuCI in Spanish, DNS with `dnsmasq-full` and encrypted DNS, WireGuard, strongSwan, OpenVPN, Tailscale, ZeroTier, tunnels (GRE, VXLAN, IPIP, 6in4), PPPoE, mwan3, full FRR, keepalived, banIP, Squid, SQM, monitoring (collectd, nlbwmon, SNMP, softflowd), USB and modem support, and tools (tcpdump, iperf3, ethtool, conntrack, mtr).

The version in the repo already has the names that failed during the build fixed (see the problems table below).

> The original seed included `snort3`. It was later replaced by Suricata (chapters 07 and 08), so that line can be removed.

## 6. Apply the seed and check before building

```bash
cat pa220.seed >> .config
make defconfig
while read -r l; do
  case "$l" in CONFIG_*=y) grep -qxF "$l" .config || echo "MISSING: $l";; esac
done < pa220.seed
grep -q '^CONFIG_PACKAGE_dnsmasq=y' .config && echo "WARNING: plain dnsmasq is still enabled"
echo "check finished"
```

If a `MISSING` line shows up, that name doesn't exist in this version or is missing a dependency: look it up with `./scripts/feeds search <name>` before building. This check matters because `make defconfig` **silently drops** whatever it can't select.

The *recursive dependency* errors for qt5/qt6 (`video` feed) show up on every `make defconfig` and are harmless.

## 7. Full build

```bash
sed -i 's/^CONFIG_TARGET_ROOTFS_PARTSIZE=.*/CONFIG_TARGET_ROOTFS_PARTSIZE=1024/' .config
make defconfig
make -j$(nproc)
./scripts/diffconfig.sh > ~/pa220-imagenes/pa220.diffconfig
```

The root partition has to be 1024 MiB: with all the packages the system takes about 167 MiB and doesn't fit in the default 104 MiB. During installation, the filesystem is expanded to the whole eMMC.

To reproduce the configuration in a clean tree, the `diffconfig` is enough:

```bash
cp build/diffconfig .config
make defconfig
```

Quick manifest check (it should return 9):

```bash
grep -cE '^(luci|frr|strongswan|wireguard-tools|snmpd-ssl|dnsmasq-full|tailscale|squid|snort3) ' \
  bin/targets/octeon/generic/*pa-220.manifest
```

Result:

| Full image | Size |
|---|---|
| `openwrt-octeon-generic-paloaltonetworks_pa-220-ext4-sysupgrade.tar` | 1.1 GB |
| `openwrt-octeon-generic-paloaltonetworks_pa-220-initramfs-kernel.bin` | 181 MB (not used: exceeds the TFTP limit) |

The `sysupgrade.tar` contains three files: `kernel` (about 13 MB, goes to `/boot/vmlinux.oct3-mp` on partition 1), `root` (exactly 1 GiB, written whole to partition 2) and `CONTROL` (metadata).

## Problems at this stage

| Problem | Cause | Solution |
|---|---|---|
| The first image came out without LuCI or VPN | The seed never made it into `.config` | Add it, run `make defconfig` and the `MISSING` line check |
| The `luci-i18n-*-es` packages were missing | LuCI only builds language packages when the language is enabled | `CONFIG_LUCI_LANG_es=y` |
| Nonexistent names: `acme`, `snmpd`, `mtr`, `luci-app-openvpn`, `proto-bonding`, `frr-vtysh` | Packages renamed or removed in this version | `acme-acmesh`, `snmpd-ssl`, `mtr-nojson`; the other three are removed |
| `strongswan-full` wouldn't get selected | It depends on `CONFIG_DEVEL` and on the base `strongswan` package | `CONFIG_DEVEL=y` and `CONFIG_PACKAGE_strongswan=y` |
| `snmpd-nossl` / `snmpd-ssl` conflict in `package/install` | `luci-app-snmpd` pulled in the `nossl` variant | `# CONFIG_PACKAGE_snmpd-nossl is not set` |
| `make_ext4fs`: *out of space* in `target/install` | The system takes ~167 MiB and the partition was 104 MiB | `CONFIG_TARGET_ROOTFS_PARTSIZE=1024` |

## Next

With the minimal image ready, [chapter 03](03-arranque-en-ram-y-backup.md) boots OpenWrt in RAM and takes the full backup before touching anything.
