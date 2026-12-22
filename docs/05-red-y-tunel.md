# 05. Red, túnel a Oracle y HAProxy

## El problema: CGNAT

La conexión de internet de la casa sale por CGNAT: el router del proveedor no tiene una IP pública propia, así que no se puede abrir ningún puerto hacia adentro. La solución es alquilar una IP pública "prestada": una VM gratuita de Oracle Cloud recibe el tráfico y lo reenvía por un túnel WireGuard al PA-220.

```
internet → IP pública de la VM → firewalld (reenvío por puerto) → túnel WireGuard
        → PA-220 (HAProxy para 80/443, port forwards para el resto) → servidores de la LAN
```

| Extremo | Interfaz | IP del túnel | Notas |
|---|---|---|---|
| VM de Oracle | `wg0` | 10.10.10.1/24 | Escucha en 51820/udp, MTU 1420 |
| PA-220 | `wgoci` | 10.10.10.2/24 | Keepalive 25 s, MTU 1420 |

## Red de la casa y WAN

El PA-220 queda detrás del router del proveedor: su `eth1` es la WAN y toma IP por DHCP en la red de la casa (192.168.100.0/24). Sus servidores van en la LAN propia (192.168.1.0/24).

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

La zona `wan` del firewall ya viene definida con esos nombres de red. Hasta tener la LAN definida, **no conectar los otros puertos a la red de la casa**: el DHCP de OpenWrt competiría con el del router.

### LuCI fuera del 80 y el 443

LuCI (`uhttpd`) escuchaba en el 80 y el 443, y HAProxy necesita esos puertos. Se movió a 8000 y 4443:

```sh
uci delete uhttpd.main.listen_http
uci delete uhttpd.main.listen_https
uci add_list uhttpd.main.listen_http='0.0.0.0:8000'
uci add_list uhttpd.main.listen_https='0.0.0.0:4443'
uci set uhttpd.main.redirect_https='1'
uci commit uhttpd && /etc/init.d/uhttpd restart
```

Primero se abren los puertos nuevos en la regla de administración y después se cierran los viejos, para no quedar afuera.

### Administración desde la red de la casa

| Regla (zona `wan`) | Origen | Permite |
|---|---|---|
| `Allow-Mgmt-RedCasa` | 192.168.100.0/24 | TCP 22, 4443 y 8000 al PA |
| `Allow-WS-a-LAN` | la PC de trabajo | todo hacia la zona `lan` |
| `Allow-DNS-WS` | la PC de trabajo | DNS al PA |

Para llegar a los servidores desde la PC de trabajo (Windows), una ruta permanente hacia la LAN del PA, usando como gateway la IP WAN del PA:

```
route -p add 192.168.1.0 mask 255.255.255.0 <IP_WAN_DEL_PA>
```

Las respuestas vuelven sin NAT: el masquerade de la zona `wan` solo afecta las conexiones nuevas hacia internet.

## El túnel WireGuard

### Del lado de Oracle

VM.Standard.E2.1.Micro (la gratuita), Oracle Linux 9 con firewalld. Ejemplo de `/etc/wireguard/wg0.conf`:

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

Dos detalles que costaron:

- **MTU.** La interfaz venía con MTU 8920, heredado de la red jumbo de OCI. Hacia internet el camino es de 1500, así que se bajó a 1420 (`ip link set dev wg0 mtu 1420` en caliente, y `MTU = 1420` en el archivo).
- **Los reenvíos de firewalld son por puerto**, no un reenvío general. Cada puerto publicado necesita su línea en firewalld **y** su regla en la *Security List* de OCI.

```bash
sudo firewall-cmd --permanent --add-forward-port=port=443:proto=tcp:toport=443:toaddr=10.10.10.2
sudo firewall-cmd --reload
```

La VM necesita el reenvío de IP habilitado (`net.ipv4.ip_forward=1`).

### Del lado del PA-220

```sh
uci set network.wgoci=interface
uci set network.wgoci.proto='wireguard'
uci set network.wgoci.private_key='<WG_PRIVATE_KEY_PA>'
uci add_list network.wgoci.addresses='10.10.10.2/24'
uci set network.wgoci.mtu='1420'
uci add network wireguard_wgoci
uci set network.@wireguard_wgoci[-1].description='oracle'
uci set network.@wireguard_wgoci[-1].public_key='<WG_PUBLIC_KEY_OCI>'
uci set network.@wireguard_wgoci[-1].endpoint_host='<IP_PUBLICA_OCI>'
uci set network.@wireguard_wgoci[-1].endpoint_port='51820'
uci set network.@wireguard_wgoci[-1].persistent_keepalive='25'
uci set network.@wireguard_wgoci[-1].route_allowed_ips='0'
uci add_list network.@wireguard_wgoci[-1].allowed_ips='0.0.0.0/0'
uci commit network && ifup wgoci
```

- `allowed_ips 0.0.0.0/0` hace que el PA acepte por el túnel paquetes con **cualquier IP de origen**: es lo que permite ver la IP real de los clientes (sección siguiente).
- `route_allowed_ips 0` evita que el túnel se convierta en la ruta por defecto: el PA sigue saliendo a internet por su WAN.

La configuración completa está en `config/pa/etc/config/network`.

> **Una clave WireGuard no puede estar activa en dos equipos a la vez.** En este proyecto el PA tomó la identidad que antes tenía otro servidor (misma clave privada, misma IP .2). Mientras los dos estuvieron activos, la VM saltaba entre ambos endpoints y había cortes intermitentes. El servidor viejo se apagó en el mismo momento.

### La zona `oracle`

Zona propia para `wgoci`, cerrada por defecto: `input DROP`, `forward DROP`, `output ACCEPT`, y **log activado**, porque esos descartes alimentan a CrowdSec (capítulo 06).

| Regla | Origen | Permite |
|---|---|---|
| `Allow-Ping-Oracle` | 10.10.10.1 | ICMP echo-request |
| `Allow-HAProxy-Oracle` | zona `oracle` | TCP 80 y 443 hacia HAProxy, que corre en el propio PA |

Los port forwards hacia la LAN abren su propio camino por forward. Todos siguen el mismo patrón (ver `config/pa/etc/config/firewall`):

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

### MSS: los port forwards se colgaban

Las conexiones por los port forwards se colgaban después del saludo: el cliente anunciaba MSS 1460 y los paquetes grandes no entraban en el MTU 1420 del túnel. Se activó el ajuste de MSS en la zona:

```sh
uci set firewall.@zone[2].mtu_fix='1'
uci commit firewall
/etc/init.d/firewall reload
```

Verificado con `tcpdump`: el SYN-ACK sale con MSS 1380.

## La IP real del cliente

Por defecto, la VM de Oracle hace masquerade: todo llega al PA con origen 10.10.10.1. Así ni los logs ni CrowdSec sirven, porque todos los atacantes tienen la misma IP.

Para conservar la IP real hacen falta dos cosas:

1. **La VM reenvía sin masquerade.**
2. **El PA devuelve por el túnel las respuestas de las conexiones que entraron por él.** Sin esto, la respuesta a una IP pública saldría por la WAN (la ruta por defecto) y el cliente la descartaría.

### Sin masquerade en Oracle

Primero en caliente, para poder volver atrás con `--reload`, y después permanente:

```bash
sudo firewall-cmd --zone=public --remove-masquerade
sudo firewall-cmd --zone=public --remove-masquerade --permanent
sudo firewall-cmd --reload
```

Efecto colateral: cualquier otro peer que reciba tráfico de la VM sin pasar por el PA ya no puede responder. Todos los servicios tienen que quedar detrás del PA.

### Policy routing en el PA

Las conexiones que entran por `wgoci` se marcan en conntrack con `0x99`, y esa marca viaja con sus respuestas. Archivo `/etc/nftables.d/20-wgoci-retorno.nft`, que fw4 incluye dentro de su tabla:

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

- La primera regla marca la conexión cuando entra por el túnel.
- La segunda pone la marca de paquete a las respuestas que vienen de la LAN (tráfico reenviado, por ejemplo un port forward).
- La cadena `output` hace lo mismo para las respuestas que genera el propio PA (HAProxy, LuCI, SSH).

Y una regla de ruteo que manda los paquetes marcados a una tabla propia, cuya única ruta es el túnel:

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

Las conexiones que inicia el PA no llevan marca y usan la tabla normal. Requisito: `rp_filter` en 0, que es el valor por defecto en este equipo.

Verificación: `conntrack -L -m 0x99` tiene que mostrar conexiones con `src=` en IP públicas y estado `ASSURED`.

## HAProxy con SNI passthrough

HAProxy publica varios dominios en el mismo 443 sin descifrar nada: lee el nombre del servidor en el saludo TLS (SNI) y pasa la conexión cifrada tal cual al servidor que corresponde. Cada servidor conserva su propio certificado. El PA no ve el contenido.

```sh
apk add --simulate haproxy
apk add haproxy
```

### luci-app-haproxy-sitios

No hay una app oficial de LuCI para HAProxy, así que se escribió una, que está en `package/luci-app-haproxy-sitios/`. Genera `/etc/haproxy.cfg` a partir de `/etc/config/haproxy-sitios`, lo valida con `haproxy -c` y recién ahí lo instala. Si HAProxy rechaza la configuración, queda la anterior.

El modelo tiene dos piezas:

- **Destinos:** nombre, IP, puerto TLS, puerto HTTP opcional y chequeo de salud.
- **Publicaciones:** puerto de entrada, dominio y destino. Un dominio vacío significa "todo lo que entra por ese puerto", y sirve también para protocolos sin TLS.

El puerto 80 se arma solo, a partir del campo "Puerto HTTP" de cada destino, para que funcionen las validaciones HTTP de Let's Encrypt en los servidores.

Ejemplo en `config/pa/etc/config/haproxy-sitios`. HAProxy escucha en la IP del túnel (10.10.10.2). Hay una captura de la pantalla en [screens.md](screens.md#haproxy-sitios-publicados).

Compilación e instalación:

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

Dos trampas de la interfaz:

- **La IP de escucha es una lista dinámica:** hay que escribir la IP y apretar Enter o "+" antes de guardar. Si no, se pierde.
- **Guardar dentro de la ventana de un destino solo deja el cambio en memoria:** después hay que usar "Guardar y aplicar" en la página.

Prueba desde el propio PA:

```sh
curl -skv --resolve example.com:443:10.10.10.2 https://example.com/ -o /dev/null 2>&1 | grep -E '^< (HTTP|server)'
```

### El sitio no cargaba desde afuera

HAProxy respondía bien desde el PA, pero desde internet no. Causa: HAProxy corre **en** el PA (tráfico de *input*, no de *forward*), y la zona `oracle` tenía `input DROP`. Solución: la regla `Allow-HAProxy-Oracle` para TCP 80 y 443.

## DNS interno

`dnsmasq-full` resuelve los equipos con reserva DHCP como `<nombre>.lan`. Se le quitó la escucha en el túnel:

```sh
uci add_list dhcp.@dnsmasq[0].notinterface='wgoci'
uci commit dhcp && /etc/init.d/dnsmasq restart
```

## Lo que sigue

El [capítulo 06](06-crowdsec-y-ssh.md) agrega CrowdSec, pasa el SSH a OpenSSH y abre el acceso de administración desde afuera.
