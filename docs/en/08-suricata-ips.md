# 08. Suricata as an IPS

*Versión en español: [../08-suricata-ips.md](../08-suricata-ips.md)*

All the files in this chapter are in the `package/luci-app-suricata-ips/` package, at their final path inside `root/`. This chapter explains what each one does and why.

## How traffic gets to Suricata

Suricata works in **NFQUEUE** mode: nftables hands each packet to Suricata through a kernel queue, Suricata analyzes it and returns a verdict (accept or drop).

The `inet ips` table (file `/etc/suricata/ips-queues.nft`):

```
table inet ips
delete table inet ips
table inet ips {
	chain input_ips {
		type filter hook input priority 300; policy accept;
		iifname "wgoci" counter queue flags bypass to 4-7
	}
	chain forward_ips {
		type filter hook forward priority 300; policy accept;
		counter queue flags bypass to 4-7
	}
}
```

- **`input_ips`**: what comes in from the tunnel to the PA itself (HAProxy, LuCI, SSH).
- **`forward_ips`**: everything the PA routes, in both directions.
- **Priority 300**: after fw4 (0) and CrowdSec (filter+4). Whatever the firewall or CrowdSec already dropped never reaches Suricata, and costs no CPU.
- **`queue ... to 4-7`**: four queues, one per core.
- **`bypass`**: if Suricata isn't running, the packet goes through uninspected instead of being dropped. This is the kernel-side *fail-open*. Without it, any Suricata restart would cut off the whole network.

The first two lines (`table` and `delete table`) let the file be reloaded without errors: it always replaces the whole table.

It's loaded as an fw4 include, so it comes back on its own with every firewall reload:

```sh
uci set firewall.ips=include
uci set firewall.ips.type='nftables'
uci set firewall.ips.path='/etc/suricata/ips-queues.nft'
uci set firewall.ips.position='ruleset-post'
uci commit firewall
fw4 reload
```

To remove it, the rollback is `uci delete firewall.ips; uci commit firewall; fw4 reload; nft delete table inet ips`.

> When trying this for the first time, it's a good idea to schedule an automatic rollback (for example, a `sleep 300` followed by the command above, in the background), in case the configuration leaves the device without network. Cancel it once you've confirmed everything works.

## `suricata.yaml`

The file shipped by the package was replaced with a custom one (kept for reference in `root/usr/share/suricata-ips/suricata.yaml`). The key points:

| Section | Value | Why |
|---|---|---|
| `HOME_NET` | `[192.168.1.0/24,10.10.10.2,<PA_WAN_IP>]` | The LAN, the PA's tunnel IP and its WAN IP. The home network is treated as external |
| `nfq` | `mode: accept`, `fail-open: yes`, `batchcount: 20` | If Suricata can't keep up, it lets traffic through instead of cutting it |
| `runmode` | `workers` | One thread per queue, each doing all the work for its packet |
| `detect.profile` | `high` | There are 8 GiB of RAM |
| Memory | flow 256 MB, stream and reassembly 512 MB | Plenty for homelab traffic |
| `outputs` | `eve.json` (alerts, drops, anomalies, DNS, TLS, stats) and `alerts.json` (alerts only) | See below |
| Logging | only to `/var/log/suricata/suricata.log` | Console and syslog disabled |
| `unix-command` | enabled | For live commands |
| `default-rule-path` | `/etc/suricata/rules` | Where the update script puts the rules |

There are **two eve outputs**:

- `eve.json`: the full one, read by CrowdSec. It grows fast (about 10 MB in 3 hours).
- `alerts.json`: **alerts only**, read by the LuCI interface. It grows much more slowly (about 150 KB in 3 hours), so the interface doesn't have to dig for alerts among megabytes of DNS and TLS.

`/var/log` is in RAM, so the logs are lost on reboot.

Configuration check (takes a couple of minutes, because it loads all the rules):

```sh
suricata -T -c /etc/suricata/suricata.yaml; echo "exit $?"
```

With the console disabled, `-T` prints nothing: if it fails, the reason is in `suricata.log`.

## The service: `suricata-ips`

`/etc/init.d/suricata-ips` is a custom procd init script (starts at S86). It launches Suricata on queues 4 to 7, restarts it if it dies and, if there are no rules yet, downloads them before starting. Its `reload` sends `USR2`: a hot rule reload, without interrupting inspection.

```sh
/etc/init.d/suricata-ips enable
/etc/init.d/suricata-ips start
grep 'Engine started' /var/log/suricata/suricata.log
cat /proc/net/netfilter/nfnetlink_queue
```

In `nfnetlink_queue`, each line is a queue. Column 2 is the process serving it, column 3 the packets waiting, columns 6 and 7 the drops, and column 8 the total number of packets that went through.

The initial load of the ~53,000 rules takes about 3 minutes. A hot reload takes about two and a half, and while it runs it uses **twice the memory**, because it keeps the old rules active until the new ones are ready. With the rules loaded, Suricata uses about 1.3 GB of RAM.

## The rules: ET Open, updated daily

`/usr/sbin/suricata-ips-rules` downloads ET Open for Suricata 8 and swaps the rules in **only if they validate**:

1. Downloads the `.tar.gz` to `/tmp`.
2. Switches the reputation rules to `drop` (next section).
3. Applies the list of disabled signatures (chapter 09).
4. Validates with `suricata -T` using the new rules.
5. Only then moves the current ones to `rules.prev`, copies the new ones and sends `USR2`.

If any step fails, the active rules are left untouched. It has a lock so it never runs twice at the same time, and it keeps a history in `/var/log/suricata/rules-update.log`.

Cron (the PA runs on UTC, so this is 04:23 Argentina time):

```
23 7 * * * /usr/sbin/suricata-ips-rules
```

Result: about 53,000 active rules in 54 files, zero with errors.

## Reputation rules in `drop` mode

ET Open marks all its rules as `alert`. The **reputation** rules (`ET DROP`, `ET CINS`, `ET COMPROMISED`: lists of IPs known for attacking) are switched to `drop` on every update:

```sh
sed -i -E 's/^alert (.*msg:"ET (DROP|CINS|COMPROMISED))/drop \1/' "$WORK"/rules/*.rules
```

That's about 430 rules, in `ciarmy.rules`, `compromised.rules`, `drop.rules` and `dshield.rules`. With this, Suricata cuts **the first packet** from those IPs, before CrowdSec even gets to ban them.

These rules have a `threshold` of one alert per hour per source IP. With `drop`, Suricata drops **every** matching packet: the limit only affects how many alerts it writes.

## Integration with CrowdSec

```sh
cscli collections install crowdsecurity/suricata
```

`/etc/crowdsec/acquis.d/suricata.yaml`:

```yaml
filenames:
  - /var/log/suricata/eve.json
labels:
  type: suricata-evelogs
```

### The community scenario doesn't ban

The collection's scenario for severity 2 alerts has a capacity of 2 with a `distinct`, and it also has no `remediation`: in practice **it never produced a ban**. So a local scenario was written (`/etc/crowdsec/scenarios/suricata-reputation.yaml`):

- **`trigger` type**: a single alert is enough.
- **Filter**: Suricata alerts whose signature starts with `ET DROP`, `ET CINS` or `ET COMPROMISED`.
- **`remediation: true`**: produces the ban.
- Grouped by source IP, with a 1-minute `blackhole` to avoid repeats.

Tor is left out on purpose: banning Tor exit nodes over a single alert is too aggressive.

Verification:

```sh
cscli decisions list -l 20 | grep -i reputation
```

Bans last 4 hours (the default profile).

## Log rotation

`/var/log` is in RAM. `/usr/sbin/suricata-logrotate` runs every 15 minutes from cron, moves any log over 100 MB (`eve.json`, `alerts.json` and `suricata.log`) to `.1` and sends Suricata a `SIGHUP` so it opens new files.

```
*/15 * * * * /usr/sbin/suricata-logrotate
```

## Cleaning up the old setup

What the gromfeeds package installs and isn't used was deleted:

- `/etc/init.d/suricata` (the package's init script): `disable` first, so no dangling links are left in `/etc/rc.d`, then deleted.
- `/etc/hotplug.d/firewall/90-suricata`: the dangerous one (chapter 07).
- `/usr/sbin/suricata-rules` and `/usr/sbin/suricata-logfwd`: from the old setup, unused.

Snort was uninstalled (`apk del snort3`), and `/etc/snort` and its UCI were deleted. Its UCI file remained after `apk del` because it had been modified.

## Reboot test

After rebooting the PA, everything has to come up on its own:

```sh
pgrep -fa suricata
grep 'Engine started' /var/log/suricata/suricata.log | tail -1
nft list table inet ips | grep counter
cat /proc/net/netfilter/nfnetlink_queue
cscli decisions list -l 5
```

## Next

[Chapter 09](09-luci-app-suricata-ips.md) describes the LuCI interface.
