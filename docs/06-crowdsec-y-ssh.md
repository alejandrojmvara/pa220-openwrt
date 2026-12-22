# 06. CrowdSec, SSH y acceso desde afuera

## CrowdSec

El motor y el bouncer corren en el PA-220. El motor lee los logs, detecta comportamientos (escaneos de puertos, fuerza bruta) y decide bans. El bouncer los aplica en nftables, junto con la blocklist comunitaria (unas 15.000 IP). La versión del repositorio es la 1.6.2.

```sh
apk update
apk add crowdsec crowdsec-firewall-bouncer luci-app-crowdsec-firewall-bouncer luci-i18n-crowdsec-firewall-bouncer-es
```

### El conflicto de `/etc/config/crowdsec`

Los dos paquetes traen su propio `/etc/config/crowdsec`. El bouncer no pudo escribir el suyo, su sección `config bouncer` no se creó, y desde entonces `apk` mostraba "1 error" en todas las operaciones.

Arreglo:

1. Agregar a mano la sección `bouncer` con los valores por defecto del paquete, más `ipv6 '0'` y las interfaces `eth1` y `wgoci` (ver `config/pa/etc/config/crowdsec`).
2. Backup del archivo y `apk fix --force-overwrite crowdsec-firewall-bouncer`. `apk` respetó el archivo modificado y dejó su versión en `crowdsec.apk-new`, que se borró. Con `md5sum` se comprobó que la configuración no cambió.

### Logs por syslog local

OpenWrt guarda los logs en memoria (`logread`), no en archivos, así que el `acquis.yaml` genérico de CrowdSec no leía nada. Se reemplazó por una fuente syslog local:

```yaml
source: syslog
listen_addr: 127.0.0.1
listen_port: 4242
labels:
  type: syslog
```

Y `logd` reenvía ahí:

```sh
uci set system.@system[0].log_ip='127.0.0.1'
uci set system.@system[0].log_port='4242'
uci commit system && /etc/init.d/log restart
```

`logd` solo admite un destino remoto, y queda ocupado por CrowdSec.

| Colección | Fuente | Detecta |
|---|---|---|
| `crowdsecurity/iptables` | Paquetes descartados en la zona `oracle` (por eso el log de la zona está activado) | Escaneos de puertos |
| `crowdsecurity/sshd` | OpenSSH del PA | Fuerza bruta SSH |
| `crowdsecurity/haproxy` | HAProxy (solo IP, dominio y duración: el tráfico va cifrado) | Poco |
| `crowdsecurity/suricata` | Alertas de Suricata (capítulo 08) | Lo que detecta el IPS |

La lista blanca por defecto (`crowdsecurity/whitelists`) incluye las redes privadas, así que nunca se banea una IP interna ni la del túnel.

### Bouncer

La clave de API se genera y se carga sin que quede a la vista:

```sh
KEY=$(cscli bouncers add pa220-firewall -o raw)
uci set crowdsec.@bouncer[0].api_key="$KEY"
uci set crowdsec.@bouncer[0].enabled='1'
uci commit crowdsec
unset KEY
/etc/init.d/crowdsec-firewall-bouncer enable
/etc/init.d/crowdsec-firewall-bouncer restart
```

Verificación: `cscli bouncers list` (último contacto reciente), `cscli metrics` (líneas leídas y parseadas) y `nft list table ip crowdsec`.

## SSH: de dropbear a OpenSSH

El cambio se hizo para que CrowdSec reconozca los intentos fallidos: su parser entiende el formato de log de OpenSSH, no el de dropbear.

> **Regla de oro: dentro de una sesión SSH, a OpenSSH se lo recarga con `reload`, nunca con `restart`.** `restart` mata las sesiones abiertas, y con ellas el script que iba a volver a levantar el servicio. Así se perdió el SSH una vez, con dropbear ya apagado: se recuperó desde LuCI (Sistema → Arranque).

El orden seguro:

1. Instalar OpenSSH en el 2222, con dropbear todavía en el 22. OpenSSH toma **la primera aparición** de cada opción, así que las que importan van al principio del archivo:

   ```sh
   apk add openssh-server
   cp /etc/ssh/sshd_config /etc/ssh/sshd_config.orig
   { printf 'Port 2222\nPermitRootLogin yes\nPasswordAuthentication yes\n'; cat /etc/ssh/sshd_config.orig; } > /etc/ssh/sshd_config
   sshd -t && /etc/init.d/sshd enable && /etc/init.d/sshd start
   ```

2. Abrir el 2222 en la regla de administración y entrar en una sesión nueva por ese puerto.
3. Desde esa sesión, apagar dropbear y sumar el 22:

   ```sh
   /etc/init.d/dropbear stop
   /etc/init.d/dropbear disable
   sed -i 's/^Port 2222$/Port 22\nPort 2222/' /etc/ssh/sshd_config
   sshd -t && /etc/init.d/sshd reload
   ```

4. Probar el 22 desde otra sesión. La clave de host cambia: `ssh-keygen -R <IP>` en cada equipo que conocía la de dropbear.
5. Sacar el 2222 con `sed -i '/^Port 2222$/d' /etc/ssh/sshd_config` y `reload`.

## Acceso de administración desde afuera

Por el túnel de Oracle se llega a dos servicios del PA, en puertos propios:

| Puerto externo | Servicio | Camino |
|---|---|---|
| 4443 | LuCI (HTTPS) | VM → túnel → PA:4443 |
| 8000 | LuCI (HTTP, redirige a 4443) | Igual |
| 8106 | SSH del PA, solo con clave | VM → túnel → redirección del PA a su propio :22 |

En la VM, un reenvío por puerto para cada uno. En el PA, la zona `oracle` descarta todo lo que va al router, así que LuCI necesita una regla:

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

Las respuestas vuelven por el túnel gracias a la marca `0x99` de la cadena `wgoci_retorno_out` (capítulo 05).

### SSH por el 8106

Una redirección sin `dest` ni `dest_ip` hace que fw4 redirija al propio router y acepte solo las conexiones redirigidas: el 22 directo sigue cerrado desde el túnel.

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

### Clave desde afuera, contraseña solo desde adentro

En `/etc/ssh/sshd_config` (completo en `config/pa/etc/ssh/sshd_config`):

- `PasswordAuthentication no` al principio, como regla general.
- `AuthorizedKeysFile .ssh/authorized_keys /etc/dropbear/authorized_keys`, para que también valgan las claves cargadas desde LuCI.
- Al final:

  ```
  Match Address 192.168.1.0/24,192.168.100.0/24,127.0.0.1
      PasswordAuthentication yes
  ```

Esto funciona **porque la VM no enmascara**: sshd ve la IP real del cliente y puede distinguir adentro de afuera. Se aplica con `sshd -t` y `/etc/init.d/sshd reload`.

Verificación: desde afuera, `ssh -p 8106 -o PubkeyAuthentication=no root@<dominio>` tiene que cortar con `Permission denied (publickey)` sin pedir contraseña.

> Recomendación: limitar en la *Security List* de OCI los puertos de administración (4443, 8000, 8106 y el 22 de la propia VM) a las IP propias. Además de la seguridad, baja la carga de la VM, que con 1 GB de RAM se satura cuando los bots golpean el SSH.

## Certificado de Let's Encrypt para LuCI

LuCI usa un certificado válido para su nombre (`wrt.example.com` en los ejemplos) que el PA renueva solo. La validación es por **DNS-01**: el PA crea y borra el registro TXT `_acme-challenge` en el DNS del dominio usando la API del proveedor (Porkbun en este caso). No hace falta exponer el puerto 80 del PA, y sirve también para certificados comodín.

En Porkbun hace falta crear una clave de API (*Account → API Access*) y **activar el acceso por API en cada dominio** (*Domain Management → dominio → Details → API Access*), que viene apagado. Sin esto la API responde `API_ACCESS_DISABLED`.

Paquetes: `acme`, `luci-app-acme` y `acme-acmesh-dnsapi` (trae `dns_porkbun.sh`). Las credenciales se cargan con `read -rs`, **cada una en su propia línea** (si se pegan en bloque, `read` toma la línea siguiente como valor):

```sh
read -rs PB_KEY
read -rs PB_SECRET
uci set acme.@acme[0].account_email='<TU_EMAIL>'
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

El último comando tiene que dar `0` (credenciales no vacías).

> **`key_type` tiene que ser `ec384`.** acme.sh 3.1.8 rechaza `ec-256` sin `--force`, y el script de OpenWrt no muestra ese error: el proceso muere sin crear nada en `/etc/acme`.

Para emitir en el momento (`service acme restart` solo programa la renovación nocturna):

```sh
service acme renew
sleep 120
logread -e acme | tail -15
```

Con staging funcionando se pasa a producción. La carpeta de staging se renombra para que acme.sh no se saltee la emisión:

```sh
mv /etc/acme/wrt.example.com_ecc /etc/acme/wrt.example.com_ecc.staging
uci set acme.wrt.staging='0'
uci commit acme
service acme renew
```

uhttpd toma el certificado nuevo:

```sh
uci set uhttpd.main.cert='/etc/acme/wrt.example.com_ecc/fullchain.cer'
uci set uhttpd.main.key='/etc/acme/wrt.example.com_ecc/wrt.example.com.key'
uci commit uhttpd
/etc/init.d/uhttpd restart
```

Y para que lo recargue en cada renovación, un script de hotplug:

```sh
cat > /etc/hotplug.d/acme/10-uhttpd <<'EOF'
#!/bin/sh
case "$ACTION" in
  issued|renewed)
    logger -t acme-hotplug "certificado $ACTION, reiniciando uhttpd"
    /etc/init.d/uhttpd restart
    ;;
esac
EOF
chmod +x /etc/hotplug.d/acme/10-uhttpd
```

Prueba: `ACTION=renewed sh /etc/hotplug.d/acme/10-uhttpd` y `logread -e acme-hotplug`.

## Lo que sigue

El [capítulo 07](07-suricata-compilacion.md) compila Suricata 8 para el OCTEON.
