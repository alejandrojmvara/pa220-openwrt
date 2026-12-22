# 01. Hardware y por qué OpenWrt

## El punto de partida

Un PA-220 sin licencia vigente sigue arrancando PAN-OS, pero queda congelado: sin acceso a actualizaciones de software ni a las suscripciones (prevención de amenazas, filtrado de URL, firmas). Para un homelab es un firewall con buen hardware y un sistema que se queda viejo.

Se evaluaron tres caminos:

| Alternativa | Evaluación |
|---|---|
| Seguir con PAN-OS sin licencia | Funciona, pero sin actualizaciones ni firmas. No resuelve nada a mediano plazo. |
| Firmware comunitario con bootloader reemplazado | Exige reflashear el bootloader en la SPI. Si algo sale mal ahí, el equipo no arranca y solo se recupera con un programador SPI. |
| **OpenWrt desde el PR #26312** | Soporte oficial en camino (todavía sin incorporar) y, sobre todo, **arranca desde el bootloader original de Palo Alto, sin tocarlo**. La SPI queda intacta y siempre existe la vía de rescate por TFTP. |

La decisión fue OpenWrt justamente por no tocar el bootloader: cualquier error posterior se rescata arrancando una imagen en RAM (capítulo 03), y con un backup del eMMC se puede volver a PAN-OS.

## Datos del equipo

| Dato | Valor |
|---|---|
| Modelo | PA-220 (placa KINGFISHER, revisión 1.1) |
| CPU | Cavium/Marvell OCTEON III CN7130, 4 núcleos MIPS64 a 1 GHz |
| RAM | 8 GiB |
| eMMC | 27,56 GiB (29.595.009.024 bytes) |
| SPI flash | Winbond W25Q128BV, 16 MiB |
| PAN-OS original | 10.1.4-h4 |
| U-Boot | 10.1.4.2-13 (dos copias en la SPI: 0x10000 y 0x100000) |
| Consola | 9600 8N1, sin control de flujo (RJ-45 o micro USB, chip MCP2221) |

El OCTEON III tiene un acelerador de expresiones regulares por hardware (HFA). Se investigó para Suricata y **no se puede usar**: su SDK es de Marvell y no es público (capítulo 07). Todo el procesamiento corre en los 4 núcleos MIPS.

### Puertos e interfaces

| Puerto físico | En U-Boot | En OpenWrt |
|---|---|---|
| MGT | `octrgmii0` (el que se usa para TFTP) | `mgt` |
| 1 a 8 | `octeth0` a `octeth7` | `eth1` a `eth8` |

Con la configuración por defecto de OpenWrt, los 9 puertos quedan en el bridge `br-lan` con 192.168.1.1/24. Más adelante `eth1` pasa a ser la WAN (capítulo 05).

## Entorno de trabajo

| Máquina | Para qué |
|---|---|
| Equipo de compilación (Linux x86_64, usuario común) | Compilar OpenWrt y los paquetes. En este proyecto se llama **oraculo**. |
| Notebook con Linux | Servidor TFTP para arrancar el PA-220 en RAM, destino del backup y SSH al equipo. Va con un cable directo al puerto MGT. |
| PC con consola serie | La consola del PA-220 a 9600 8N1 (PuTTY o similar, con log activado). |

La consola serie es imprescindible: el modo mantenimiento, el prompt de U-Boot y la instalación se hacen desde ahí.

## Lo que sigue

El [capítulo 02](02-compilacion.md) compila dos imágenes: una mínima para arrancar en RAM y hacer el backup, y una completa para instalar.
