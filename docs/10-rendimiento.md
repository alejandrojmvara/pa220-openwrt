# 10. Rendimiento

## Cómo se midió

Con `iperf3`, con un extremo de cada lado del PA-220, para que el tráfico **lo atraviese** y pase por la cadena `forward` (y por la cola de Suricata):

- **Servidor** en un equipo de la LAN del PA (192.168.1.0/24).
- **Cliente** en una PC de la red de la casa, que para el PA es el lado WAN.

Pruebas de 30 segundos con 4 conexiones en paralelo, primero sin IPS (sacando temporalmente la tabla `inet ips`) y después con Suricata y todas las reglas:

```bash
# en el servidor
iperf3 -s
# en el cliente: subida y bajada
iperf3 -c <IP_DEL_SERVIDOR> -t 30 -P 4
iperf3 -c <IP_DEL_SERVIDOR> -t 30 -P 4 -R
```

En el PA, mientras corre cada prueba:

```sh
top -d 2
cat /proc/net/netfilter/nfnetlink_queue
```

## Resultados

### Sin IPS

| Medida | Valor |
|---|---|
| Subida (cliente → LAN) | **810 Mbit/s** |
| CPU durante la bajada | `sirq` 74 %, `idle` 22 %: tres `ksoftirqd` ocupando un núcleo entero cada uno |

El PA rutea casi a velocidad de gigabit solo con fw4 y CrowdSec. Pero rutear ese tráfico ya ocupa **casi 3 de los 4 núcleos**: el procesamiento de paquetes en el kernel es caro en este MIPS a 1 GHz.

### Con Suricata

| Medida | Valor |
|---|---|
| CPU de Suricata | 25 %, es decir **un núcleo entero** |
| `idle` | 69 % |
| Cola usada | casi todo el tráfico fue a **una sola cola** |
| Descartes en las colas | 0 |

No se registró la cifra de throughput con Suricata activo. El equipo no se colgó ni descartó paquetes; el atraso en la cola llegó a unos miles de paquetes en algún momento, lo que indica que ese worker estaba al límite.

## Por qué una sola cola

`queue ... to 4-7` reparte las conexiones entre colas con un hash que usa **solo las IP de origen y destino**, no los puertos. Entre dos equipos fijos, las 4 conexiones de `-P 4` caen siempre en la misma cola, y por lo tanto en un solo worker de Suricata y un solo núcleo.

Con tráfico real (muchas IP de internet) el reparto es bueno: después del reinicio se vieron varias colas con tráfico. Pero el número de la prueba es el **techo por par de equipos**, por ejemplo para una descarga grande de un equipo de la LAN contra un servidor.

Existe la opción `fanout` de nftables, que reparte por el núcleo que recibió el paquete en vez de por hash. No se usó: el mismo flujo podría terminar en colas distintas según la dirección, y Suricata necesita ver las dos direcciones de una conexión en el mismo worker para reensamblar el TCP.

## Qué pasa si Suricata se satura

Está configurado para **no cortar**:

- `fail-open: yes` en Suricata: si la cola se llena, los paquetes pasan sin inspeccionar.
- `bypass` en la regla de nftables: si Suricata no está corriendo, los paquetes pasan.

Es una decisión consciente para un homelab: preferible tráfico sin inspeccionar por un rato a quedarse sin red. Lo que sí se monitorea es si pasa: la pantalla Resumen de la interfaz muestra en rojo cuando una cola tiene atraso o descartes.

## Memoria y tiempos

| Medida | Valor |
|---|---|
| RAM de Suricata con ~53.000 reglas | unos 1,3 GB |
| Carga inicial de reglas | unos 3 minutos |
| Recarga en caliente | unos 2 minutos y medio, con el doble de memoria mientras dura |
| CPU en reposo, con el IPS activo | alrededor de 97 % libre |

## Conclusión

El PA-220 aguanta el tráfico de una conexión doméstica de varios cientos de megabits con el IPS activo y sin cortes. El límite real es **un núcleo por par de equipos**, que alcanza de sobra para servicios publicados con muchos clientes distintos, pero no para sostener una sola transferencia a velocidad de gigabit con inspección completa.

## Lo que sigue

El [capítulo 11](11-operacion-y-recuperacion.md) cubre la operación diaria, el rescate y la actualización.
