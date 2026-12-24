# PA-220 con OpenWrt

*English version: [README_en.md](README_en.md) · Full documentation in English: [docs/en/](docs/en/)*

Un Palo Alto PA-220 sin licencia, convertido en el borde de un homelab con OpenWrt: túnel WireGuard para salir del CGNAT, publicación de sitios por SNI sin descifrar, bloqueo de atacantes con CrowdSec e IPS en línea con Suricata 8, todo administrable desde LuCI.

<p align="center">
  <img src="docs/img/rack-pa220.jpg" alt="El PA-220 arriba del rack, con la consola mostrando el estado de un servidor" width="45%">
  &nbsp;
  <img src="docs/img/rack-completo.jpg" alt="El rack completo del homelab, con el PA-220 arriba y los servidores debajo" width="45%">
</p>
<p align="center"><em>El PA-220 (arriba, en celeste) en el rack del homelab, junto a los servidores que protege.</em></p>

Este repositorio documenta cómo se hizo, en el orden en que se hizo, con los problemas que aparecieron y cómo se resolvieron. La idea es que alguien con otro PA-220 pueda reproducirlo y que entienda el porqué de cada decisión.

> **Advertencia.** La instalación reparticiona el eMMC del equipo y borra PAN-OS. La única vuelta atrás es un backup completo hecho antes (capítulo 03). Todo esto se hizo sobre un snapshot de OpenWrt compilado desde un pull request que todavía no estaba incorporado. No es una configuración soportada por Palo Alto ni por OpenWrt. Antes de seguir, leé el [aviso](AVISO.md): este proyecto no tiene relación con Palo Alto Networks y no es una recomendación.

## Qué quedó funcionando

- **OpenWrt SNAPSHOT** (kernel 6.18) compilado desde el [PR #26312](https://github.com/openwrt/openwrt/pull/26312), instalado en el eMMC y arrancando desde el bootloader original de Palo Alto, que no se tocó.
- **Entrada desde internet a pesar del CGNAT**: una VM gratuita de Oracle Cloud con IP pública reenvía el tráfico por un túnel WireGuard al PA-220.
- **IP real de cada cliente**: la VM reenvía sin enmascarar y el PA-220 devuelve por el túnel las respuestas de lo que entró por él (policy routing con marcas de conntrack). Sin esto, los logs y CrowdSec solo verían la IP de la VM.
- **HAProxy con SNI passthrough**: publica varios dominios en el 443 sin descifrar nada; cada servidor conserva su certificado. Se administra con una app de LuCI propia, `luci-app-haproxy-sitios`.
- **CrowdSec**: motor y bouncer en el PA-220, con la blocklist comunitaria más lo que detecta localmente (escaneos, fuerza bruta SSH).
- **Suricata 8 como IPS en línea** (NFQUEUE, 4 colas, *fail-open*), con las ~53.000 reglas de ET Open actualizadas a diario y las de reputación en modo `drop`. Sus alertas alimentan a CrowdSec, que banea en el firewall.
- **`luci-app-suricata-ips`**: app de LuCI propia para mirar y decidir: tablero, alertas con filtros, banear o levantar bans, suprimir o deshabilitar firmas, control del servicio.

## Arquitectura

```
                          Internet
                             |
                             v
         VM en Oracle Cloud (IP publica, firewalld)
         reenvio por puerto hacia 10.10.10.2, sin masquerade
                             |
                 WireGuard 10.10.10.1 <-> 10.10.10.2 (MTU 1420)
                             |
                             v
   +------------------- PA-220 con OpenWrt -------------------+
   | zona oracle (wgoci): HAProxy SNI en :80 y :443           |
   |                      port forwards hacia la LAN          |
   |                      policy routing de retorno (0x99)    |
   | CrowdSec: motor + bouncer nftables                       |
   | Suricata 8: IPS en linea, NFQUEUE 4-7, ET Open           |
   | WAN (eth1): router del proveedor, detras de CGNAT        |
   | LAN (br-lan, 192.168.1.0/24): servidores                 |
   +----------------------------------------------------------+
```

## El equipo

| Dato | Valor |
|---|---|
| Modelo | Palo Alto PA-220 (placa KINGFISHER, revisión 1.1) |
| CPU | Cavium/Marvell OCTEON III CN7130, 4 núcleos MIPS64 a 1 GHz |
| RAM | 8 GiB |
| Almacenamiento | eMMC de 27,6 GiB y SPI flash de 16 MiB (bootloaders) |
| Puertos | MGT más 8 puertos gigabit |
| Consola | 9600 8N1, RJ-45 o micro USB |

## Por dónde empezar

Los capítulos están en `docs/`, en el orden en que se hizo el trabajo:

1. [Hardware y por qué OpenWrt](docs/01-hardware-y-decision.md)
2. [Compilación de la imagen](docs/02-compilacion.md)
3. [Arranque en RAM y backup](docs/03-arranque-en-ram-y-backup.md)
4. [Instalación en el eMMC](docs/04-instalacion.md)
5. [Red, túnel a Oracle y HAProxy](docs/05-red-y-tunel.md)
6. [CrowdSec, SSH y acceso desde afuera](docs/06-crowdsec-y-ssh.md)
7. [Compilación de Suricata](docs/07-suricata-compilacion.md)
8. [Suricata como IPS](docs/08-suricata-ips.md)
9. [La app de LuCI para Suricata](docs/09-luci-app-suricata-ips.md)
10. [Rendimiento](docs/10-rendimiento.md)
11. [Operación y recuperación](docs/11-operacion-y-recuperacion.md)

Y una tabla con [todos los problemas y sus soluciones](docs/problemas.md), más las [capturas de pantalla](docs/screens.md) de las dos apps de LuCI.

## Contenido del repositorio

| Carpeta | Qué hay |
|---|---|
| `docs/` | La documentación, por capítulos |
| `build/` | Lo necesario para reproducir la compilación: `diffconfig`, semilla de paquetes, `feeds.conf` y el commit base |
| `package/luci-app-suricata-ips/` | Paquete de OpenWrt: interfaz, backend ucode, scripts, init y configuración de Suricata IPS |
| `package/luci-app-haproxy-sitios/` | Paquete de OpenWrt: publicación de sitios con HAProxy por SNI |
| `config/pa/` | Configuración del PA-220, saneada, como referencia |

En `config/pa/` las claves, credenciales, dominios e IP públicas están reemplazados por marcadores (`<WG_PRIVATE_KEY_PA>`, `example.com`, `203.0.113.10`). Son ejemplos para entender la configuración, no para copiar tal cual.

## Reglas que conviene respetar en este equipo

- **`apk add` sí, `apk upgrade` nunca.** La imagen es un snapshot compilado localmente: un upgrade mezcla versiones.
- **Los módulos del kernel (`kmod-*`) salen siempre del árbol de compilación propio**, nunca del repositorio, porque tienen que coincidir exactamente con el kernel.
- **Paquetes de usuario del repositorio, solo si no actualizan nada.** Antes de instalar, `apk add --simulate`: si aparece alguna línea `Upgrading`, el paquete se compila en el árbol propio.
- **No usar `sysupgrade`.** En este equipo reinició por watchdog a mitad de camino (capítulo 04). Para actualizar se repite la instalación manual.

## Créditos

- Los autores del PR #26312, que agregaron el soporte del PA-220 a OpenWrt.
- [OpenWrt](https://openwrt.org/), [Suricata](https://suricata.io/) (OISF), [CrowdSec](https://www.crowdsec.net/) y las reglas [ET Open](https://rules.emergingthreats.net/) de Proofpoint.
- El feed comunitario [gromfeeds](https://github.com/grommish/gromfeeds), del que sale la receta de Suricata 8.
- La documentación, los scripts y las dos apps de LuCI se desarrollaron con la asistencia de Claude (Anthropic).

## Licencia

GPL-2.0, igual que OpenWrt. Ver [LICENSE](LICENSE).
