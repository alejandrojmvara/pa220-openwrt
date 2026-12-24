# 05. Network, tunnel to Oracle and HAProxy

*Versión en español: [../05-red-y-tunel.md](../05-red-y-tunel.md)*

## The problem: CGNAT

The home internet connection goes out through CGNAT: the ISP's router doesn't have a public IP of its own, so no inbound port can be opened. The solution is to "borrow" a public IP: a free Oracle Cloud VM receives the traffic and forwards it through a WireGuard tunnel to the PA-220.

```
internet → VM public IP → firewalld (per-port forwarding) → WireGuard tunnel
        → PA-220 (HAProxy for 80/443, port forwards for the rest) → LAN servers
```

| End | Interface | Tunnel IP | Notes |
|---|---|---|---|
| Oracle VM | `wg0` | 10.10.10.1/24 | Listens on 51820/udp, MTU 1420 |
| PA-220 | `wgoci` | 10.10.10.2/24 | Keepalive 25 s, MTU 1420 |

## Home network and WAN

The PA-220 sits behind the ISP's router: its `eth1` is the WAN and gets an IP via DHCP on the home network (192.168.100.0/24). Its servers live on its own LAN (192.168.1.0/24).

```sh
uci del_list network.@device[0].ports='eth1'
uci set network.wan=interface
uci set network.wan.device='eth1'
uci set network.wan.proto='dhcp'
uci set network.wan6=interface
uci set network.wan6.device='eth1'
uci set network.wan6.proto='dhcpv6'
uci commit network
/etc/init.d/network reload
```

The firewall's `wan` zone already comes defined with those network names. Until the LAN is set up, **don't connect the other ports to the home network**: OpenWrt's DHCP would compete with the router's.

### LuCI off ports 80 and 443

LuCI (`uhttpd`) was listening on 80 and 443, and HAProxy needs those ports. It was moved to 8000 and 4443:

```sh
uci delete uhttpd.main.listen_http
uci delete uhttpd.main.listen_https
uci add_list uhttpd.main.listen_http='0.0.0.0:8000'
uci add_list uhttpd.main.listen_https='0.0.0.0:4443'
uci set uhttpd.main.redirect_https='1'
uci commit uhttpd && /etc/init.d/uhttpd restart
```

Open the new ports in the management rule first and close the old ones afterwards, so you don't lock yourself out.

### Management from the home network

| Rule (`wan` zone) | Source | Allows |
|---|---|---|
| `Allow-Mgmt-RedCasa` | 192.168.100.0/24 | TCP 22, 4443 and 8000 to the PA |
| `Allow-WS-a-LAN` | the work PC | everything towards the `lan` zone |
| `Allow-DNS-WS` | the work PC | DNS to the PA |

To reach the servers from the work PC (Windows), a persistent route to the PA's LAN, using the PA's WAN IP as the gateway:

```
route -p add 192.168.1.0 mask 255.255.255.0 <PA_WAN_IP>
```

Replies come back without NAT: masquerading on the `wan` zone only affects new connections towards the internet.

## The WireGuard tunnel

### On the Oracle side

VM.Standard.E2.1.Micro (the free one), Oracle Linux 9 with firewalld. Example `/etc/wireguard/wg0.conf`:

```ini
[Interface]
Address = 10.10.10.1/24
ListenPort = 51820
MTU = 1420
PrivateKey = <WG_PRIVATE_KEY_OCI>

[Peer]
# PA-220
PublicKey = <WG_PUBLIC_KEY_PA>
AllowedIPs = 10.10.10.2/32
```

Two details that took some effort:

- **MTU.** The interface came with MTU 8920, inherited from OCI's jumbo-frame network. The path towards the internet is 1500, so it was lowered to 1420 (`ip link set dev wg0 mtu 1420` live, and `MTU = 1420` in the file).
- **firewalld forwards are per port**, not a general forward. Each published port needs its line in firewalld **and** its rule in the OCI *Security List*.

```bash
sudo firewall-cmd --permanent --add-forward-port=port=443:proto=tcp:toport=443:toaddr=10.10.10.2
sudo firewall-cmd --reload
```

The VM needs IP forwarding enabled (`net.ipv4.ip_forward=1`).

### On the PA-220 side

```sh
uci set network.wgoci=interface
uci set network.wgoci.proto='wireguard'
uci set network.wgoci.private_key='<WG_PRIVATE_KEY_PA>'
uci add_list network.wgoci.addresses='10.10.10.2/24'
uci set network.wgoci.mtu='1420'
uci add network wireguard_wgoci
uci set network.@wireguard_wgoci[-1].description='oracle'
uci set network.@wireguard_wgoci[-1].public_key='<WG_PUBLIC_KEY_OCI>'
uci set network.@wireguard_wgoci[-1].endpoint_host='<OCI_PUBLIC_IP>'
uci set network.@wireguard_wgoci[-1].endpoint_port='51820'
uci set network.@wireguard_wgoci[-1].persistent_keepalive='25'
uci set network.@wireguard_wgoci[-1].route_allowed_ips='0'
uci add_list network.@wireguard_wgoci[-1].allowed_ips='0.0.0.0/0'
uci commit network && ifup wgoci
```

- `allowed_ips 0.0.0.0/0` makes the PA accept packets from **any source IP** through the tunnel: that's what lets it see the clients' real IPs (next section).
- `route_allowed_ips 0` keeps the tunnel from becoming the default route: the PA still goes out to the internet through its WAN.

The full configuration is in `config/pa/etc/config/network`.

> **A WireGuard key can't be active on two machines at the same time.** In this project the PA took over the identity another server had before (same private key, same .2 IP). While both were active, the VM kept flipping between the two endpoints and there were intermittent drops. The old server was shut down at the same moment.

### The `oracle` zone

A dedicated zone for `wgoci`, closed by default: `input DROP`, `forward DROP`, `output ACCEPT`, and **logging enabled**, because those drops feed CrowdSec (chapter 06).

| Rule | Source | Allows |
|---|---|---|
| `Allow-Ping-Oracle` | 10.10.10.1 | ICMP echo-request |
| `Allow-HAProxy-Oracle` | `oracle` zone | TCP 80 and 443 to HAProxy, which runs on the PA itself |

Port forwards to the LAN open their own path through forward. They all follow the same pattern (see `config/pa/etc/config/firewall`):

```sh
uci add firewall redirect
uci set firewall.@redirect[-1].name='oraculo-8096'
uci set firewall.@redirect[-1].src='oracle'
uci set firewall.@redirect[-1].src_dport='8096'
uci set firewall.@redirect[-1].dest='lan'
uci set firewall.@redirect[-1].dest_ip='192.168.1.15'
uci set firewall.@redirect[-1].proto='tcp'
uci set firewall.@redirect[-1].target='DNAT'
uci commit firewall
```

### MSS: the port forwards were hanging

Connections through the port forwards hung after the handshake: the client advertised an MSS of 1460 and large packets didn't fit in the tunnel's 1420 MTU. MSS clamping was enabled on the zone:

```sh
uci set firewall.@zone[2].mtu_fix='1'
uci commit firewall
/etc/init.d/firewall reload
```

Verified with `tcpdump`: the SYN-ACK goes out with MSS 1380.

## The client's real IP

By default, the Oracle VM masquerades: everything reaches the PA with 10.10.10.1 as its source. That makes both the logs and CrowdSec useless, because every attacker has the same IP.

Keeping the real IP takes two things:

1. **The VM forwards without masquerading.**
2. **The PA sends replies back through the tunnel for connections that came in through it.** Without this, the reply to a public IP would go out through the WAN (the default route) and the client would drop it.

### No masquerading on Oracle

Live first, so it can be undone with `--reload`, and then permanently:

```bash
sudo firewall-cmd --zone=public --remove-masquerade
sudo firewall-cmd --zone=public --remove-masquerade --permanent
sudo firewall-cmd --reload
```

Side effect: any other peer that receives traffic from the VM without going through the PA can no longer reply. All services have to sit behind the PA.

### Policy routing on the PA

Connections coming in through `wgoci` get conntrack mark `0x99`, and that mark travels with their replies. File `/etc/nftables.d/20-wgoci-retorno.nft`, which fw4 includes inside its table:

```
chain wgoci_retorno_pre {
	type filter hook prerouting priority mangle; policy accept;
	iifname "wgoci" ct state new ct mark set 0x99
	iifname != "wgoci" ct mark 0x99 meta mark set 0x99
}

chain wgoci_retorno_out {
	type route hook output priority mangle; policy accept;
	ct mark 0x99 meta mark set 0x99
}
```

- The first rule marks the connection when it comes in through the tunnel.
- The second sets the packet mark on replies coming from the LAN (forwarded traffic, for example a port forward).
- The `output` chain does the same for replies generated by the PA itself (HAProxy, LuCI, SSH).

And a routing rule that sends marked packets to a dedicated table whose only route is the tunnel:

```sh
uci add network rule
uci set network.@rule[-1].mark='0x99'
uci set network.@rule[-1].lookup='99'
uci set network.@rule[-1].priority='100'
uci add network route
uci set network.@route[-1].interface='wgoci'
uci set network.@route[-1].target='0.0.0.0'
uci set network.@route[-1].netmask='0.0.0.0'
uci set network.@route[-1].table='99'
uci commit network && /etc/init.d/network reload && /etc/init.d/firewall reload
```

Connections initiated by the PA carry no mark and use the normal table. Requirement: `rp_filter` set to 0, which is the default on this device.

Verification: `conntrack -L -m 0x99` should show connections with `src=` on public IPs and `ASSURED` state.

## HAProxy with SNI passthrough

HAProxy publishes several domains on the same port 443 without decrypting anything: it reads the server name from the TLS handshake (SNI) and passes the encrypted connection as-is to the right server. Each server keeps its own certificate. The PA never sees the content.

```sh
apk add --simulate haproxy
apk add haproxy
```

### luci-app-haproxy-sitios

There's no official LuCI app for HAProxy, so one was written; it's in `package/luci-app-haproxy-sitios/`. It generates `/etc/haproxy.cfg` from `/etc/config/haproxy-sitios`, validates it with `haproxy -c` and only then installs it. If HAProxy rejects the configuration, the previous one stays in place.

The model has two parts:

- **Backends** (*Destinos*): name, IP, TLS port, optional HTTP port and health check.
- **Publications** (*Publicaciones*): listening port, domain and backend. An empty domain means "everything that comes in on that port", and also works for non-TLS protocols.

Port 80 is built automatically from each backend's "Puerto HTTP" (HTTP port) field, so Let's Encrypt HTTP validations work on the servers.

Example in `config/pa/etc/config/haproxy-sitios`. HAProxy listens on the tunnel IP (10.10.10.2). There's a screenshot of the page in [screens.md](screens.md#haproxy-published-sites). The app's interface is in Spanish.

Building and installing:

```bash
cd ~/openwrt/openwrt
cp -a <repo>/package/luci-app-haproxy-sitios package/
echo 'CONFIG_PACKAGE_luci-app-haproxy-sitios=m' >> .config
make defconfig
make package/luci-app-haproxy-sitios/compile -j$(nproc)
scp $(find bin -name 'luci-app-haproxy-sitios*.apk') root@192.168.1.1:/tmp/
```

```sh
apk add --allow-untrusted /tmp/luci-app-haproxy-sitios-*.apk
```

Two interface gotchas:

- **The listening IP is a dynamic list:** you have to type the IP and press Enter or "+" before saving. Otherwise it's lost.
- **Saving inside a backend's dialog only keeps the change in memory:** afterwards you have to use "Save & Apply" on the page.

Test from the PA itself:

```sh
curl -skv --resolve example.com:443:10.10.10.2 https://example.com/ -o /dev/null 2>&1 | grep -E '^< (HTTP|server)'
```

### The site wouldn't load from outside

HAProxy answered fine from the PA, but not from the internet. Cause: HAProxy runs **on** the PA (*input* traffic, not *forward*), and the `oracle` zone had `input DROP`. Solution: the `Allow-HAProxy-Oracle` rule for TCP 80 and 443.

## Internal DNS

`dnsmasq-full` resolves the hosts with a DHCP reservation as `<name>.lan`. Listening on the tunnel was removed:

```sh
uci add_list dhcp.@dnsmasq[0].notinterface='wgoci'
uci commit dhcp && /etc/init.d/dnsmasq restart
```

## Next

[Chapter 06](06-crowdsec-y-ssh.md) adds CrowdSec, moves SSH to OpenSSH and opens management access from outside.
