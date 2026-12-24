# 06. CrowdSec, SSH and remote access

*Versión en español: [../06-crowdsec-y-ssh.md](../06-crowdsec-y-ssh.md)*

## CrowdSec

The engine and the bouncer run on the PA-220. The engine reads the logs, detects behaviors (port scans, brute force) and decides on bans. The bouncer enforces them in nftables, together with the community blocklist (about 15,000 IPs). The repository version is 1.6.2.

```sh
apk update
apk add crowdsec crowdsec-firewall-bouncer luci-app-crowdsec-firewall-bouncer luci-i18n-crowdsec-firewall-bouncer-es
```

### The `/etc/config/crowdsec` conflict

Both packages ship their own `/etc/config/crowdsec`. The bouncer couldn't write its own, its `config bouncer` section was never created, and from then on `apk` showed "1 error" on every operation.

Fix:

1. Add the `bouncer` section by hand with the package's default values, plus `ipv6 '0'` and the `eth1` and `wgoci` interfaces (see `config/pa/etc/config/crowdsec`).
2. Back up the file and run `apk fix --force-overwrite crowdsec-firewall-bouncer`. `apk` kept the modified file and left its own version as `crowdsec.apk-new`, which was deleted. `md5sum` confirmed the configuration hadn't changed.

### Logs over local syslog

OpenWrt keeps logs in memory (`logread`), not in files, so CrowdSec's generic `acquis.yaml` wasn't reading anything. It was replaced with a local syslog source:

```yaml
source: syslog
listen_addr: 127.0.0.1
listen_port: 4242
labels:
  type: syslog
```

And `logd` forwards there:

```sh
uci set system.@system[0].log_ip='127.0.0.1'
uci set system.@system[0].log_port='4242'
uci commit system && /etc/init.d/log restart
```

`logd` only supports one remote destination, and it's taken by CrowdSec.

| Collection | Source | Detects |
|---|---|---|
| `crowdsecurity/iptables` | Packets dropped on the `oracle` zone (that's why zone logging is enabled) | Port scans |
| `crowdsecurity/sshd` | The PA's OpenSSH | SSH brute force |
| `crowdsecurity/haproxy` | HAProxy (only IP, domain and duration: the traffic is encrypted) | Not much |
| `crowdsecurity/suricata` | Suricata alerts (chapter 08) | Whatever the IPS detects |

The default whitelist (`crowdsecurity/whitelists`) includes the private networks, so an internal IP or the tunnel IP is never banned.

### Bouncer

The API key is generated and loaded without ever being displayed:

```sh
KEY=$(cscli bouncers add pa220-firewall -o raw)
uci set crowdsec.@bouncer[0].api_key="$KEY"
uci set crowdsec.@bouncer[0].enabled='1'
uci commit crowdsec
unset KEY
/etc/init.d/crowdsec-firewall-bouncer enable
/etc/init.d/crowdsec-firewall-bouncer restart
```

Verification: `cscli bouncers list` (recent last contact), `cscli metrics` (lines read and parsed) and `nft list table ip crowdsec`.

## SSH: from dropbear to OpenSSH

The switch was made so CrowdSec would recognize failed attempts: its parser understands OpenSSH's log format, not dropbear's.

> **Golden rule: inside an SSH session, reload OpenSSH with `reload`, never with `restart`.** `restart` kills the open sessions, and with them the script that was going to bring the service back up. SSH was lost this way once, with dropbear already shut down: it was recovered from LuCI (System → Startup).

The safe order:

1. Install OpenSSH on port 2222, with dropbear still on 22. OpenSSH uses **the first occurrence** of each option, so the ones that matter go at the top of the file:

   ```sh
   apk add openssh-server
   cp /etc/ssh/sshd_config /etc/ssh/sshd_config.orig
   { printf 'Port 2222\nPermitRootLogin yes\nPasswordAuthentication yes\n'; cat /etc/ssh/sshd_config.orig; } > /etc/ssh/sshd_config
   sshd -t && /etc/init.d/sshd enable && /etc/init.d/sshd start
   ```

2. Open 2222 in the management rule and log in with a new session on that port.
3. From that session, stop dropbear and add port 22:

   ```sh
   /etc/init.d/dropbear stop
   /etc/init.d/dropbear disable
   sed -i 's/^Port 2222$/Port 22\nPort 2222/' /etc/ssh/sshd_config
   sshd -t && /etc/init.d/sshd reload
   ```

4. Test port 22 from another session. The host key changes: run `ssh-keygen -R <IP>` on every machine that knew dropbear's.
5. Remove 2222 with `sed -i '/^Port 2222$/d' /etc/ssh/sshd_config` and `reload`.

## Management access from outside

Through the Oracle tunnel, two of the PA's services are reachable, on their own ports:

| External port | Service | Path |
|---|---|---|
| 4443 | LuCI (HTTPS) | VM → tunnel → PA:4443 |
| 8000 | LuCI (HTTP, redirects to 4443) | Same |
| 8106 | The PA's SSH, key only | VM → tunnel → PA redirect to its own :22 |

On the VM, one per-port forward for each. On the PA, the `oracle` zone drops everything addressed to the router, so LuCI needs a rule:

```sh
uci add firewall rule
uci set firewall.@rule[-1].name='Allow-LuCI-Oracle'
uci set firewall.@rule[-1].src='oracle'
uci set firewall.@rule[-1].proto='tcp'
uci set firewall.@rule[-1].dest_port='4443 8000'
uci set firewall.@rule[-1].target='ACCEPT'
uci commit firewall
/etc/init.d/firewall reload
```

Replies go back through the tunnel thanks to the `0x99` mark from the `wgoci_retorno_out` chain (chapter 05).

### SSH on 8106

A redirect with no `dest` or `dest_ip` makes fw4 redirect to the router itself and accept only redirected connections: direct access to 22 stays closed from the tunnel.

```sh
uci add firewall redirect
uci set firewall.@redirect[-1].name='pa-ssh-8106'
uci set firewall.@redirect[-1].src='oracle'
uci set firewall.@redirect[-1].src_dport='8106'
uci set firewall.@redirect[-1].dest_port='22'
uci set firewall.@redirect[-1].proto='tcp'
uci set firewall.@redirect[-1].target='DNAT'
uci commit firewall
/etc/init.d/firewall reload
```

### Keys from outside, passwords only from inside

In `/etc/ssh/sshd_config` (full file in `config/pa/etc/ssh/sshd_config`):

- `PasswordAuthentication no` at the top, as the general rule.
- `AuthorizedKeysFile .ssh/authorized_keys /etc/dropbear/authorized_keys`, so keys added from LuCI also work.
- At the end:

  ```
  Match Address 192.168.1.0/24,192.168.100.0/24,127.0.0.1
      PasswordAuthentication yes
  ```

This works **because the VM doesn't masquerade**: sshd sees the client's real IP and can tell inside from outside. Apply it with `sshd -t` and `/etc/init.d/sshd reload`.

Verification: from outside, `ssh -p 8106 -o PubkeyAuthentication=no root@<domain>` should fail with `Permission denied (publickey)` without asking for a password.

> Recommendation: restrict the management ports (4443, 8000, 8106 and the VM's own port 22) to your own IPs in the OCI *Security List*. Besides security, it lowers the load on the VM, which with 1 GB of RAM gets saturated when bots hammer SSH.

## Let's Encrypt certificate for LuCI

LuCI uses a valid certificate for its name (`wrt.example.com` in the examples) that the PA renews on its own. Validation is via **DNS-01**: the PA creates and deletes the `_acme-challenge` TXT record in the domain's DNS using the provider's API (Porkbun in this case). There's no need to expose the PA's port 80, and it also works for wildcard certificates.

On Porkbun you need to create an API key (*Account → API Access*) and **enable API access on each domain** (*Domain Management → domain → Details → API Access*), which is off by default. Without it the API answers `API_ACCESS_DISABLED`.

Packages: `acme`, `luci-app-acme` and `acme-acmesh-dnsapi` (provides `dns_porkbun.sh`). The credentials are entered with `read -rs`, **each on its own line** (if you paste them as a block, `read` takes the next line as the value):

```sh
read -rs PB_KEY
read -rs PB_SECRET
uci set acme.@acme[0].account_email='<YOUR_EMAIL>'
uci set acme.wrt=cert
uci set acme.wrt.enabled='1'
uci set acme.wrt.staging='1'
uci set acme.wrt.validation_method='dns'
uci set acme.wrt.dns='dns_porkbun'
uci set acme.wrt.key_type='ec384'
uci add_list acme.wrt.domains='wrt.example.com'
uci add_list acme.wrt.credentials="PORKBUN_API_KEY=\"$PB_KEY\""
uci add_list acme.wrt.credentials="PORKBUN_SECRET_API_KEY=\"$PB_SECRET\""
unset PB_KEY PB_SECRET
uci commit acme
grep -c 'KEY=""' /etc/config/acme
```

The last command should return `0` (credentials not empty).

> **`key_type` has to be `ec384`.** acme.sh 3.1.8 rejects `ec-256` without `--force`, and OpenWrt's script doesn't show that error: the process dies without creating anything in `/etc/acme`.

To issue right away (`service acme restart` only schedules the nightly renewal):

```sh
service acme renew
sleep 120
logread -e acme | tail -15
```

Once staging works, switch to production. The staging folder is renamed so acme.sh doesn't skip the issuance:

```sh
mv /etc/acme/wrt.example.com_ecc /etc/acme/wrt.example.com_ecc.staging
uci set acme.wrt.staging='0'
uci commit acme
service acme renew
```

uhttpd picks up the new certificate:

```sh
uci set uhttpd.main.cert='/etc/acme/wrt.example.com_ecc/fullchain.cer'
uci set uhttpd.main.key='/etc/acme/wrt.example.com_ecc/wrt.example.com.key'
uci commit uhttpd
/etc/init.d/uhttpd restart
```

And to reload it on every renewal, a hotplug script:

```sh
cat > /etc/hotplug.d/acme/10-uhttpd <<'EOF'
#!/bin/sh
case "$ACTION" in
  issued|renewed)
    logger -t acme-hotplug "certificate $ACTION, restarting uhttpd"
    /etc/init.d/uhttpd restart
    ;;
esac
EOF
chmod +x /etc/hotplug.d/acme/10-uhttpd
```

Test: `ACTION=renewed sh /etc/hotplug.d/acme/10-uhttpd` and `logread -e acme-hotplug`.

## Next

[Chapter 07](07-suricata-compilacion.md) builds Suricata 8 for the OCTEON.
