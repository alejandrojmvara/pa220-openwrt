# 10. Performance

*Versión en español: [../10-rendimiento.md](../10-rendimiento.md)*

## How it was measured

With `iperf3`, with one end on each side of the PA-220, so the traffic **goes through it** and passes through the `forward` chain (and Suricata's queue):

- **Server** on a machine on the PA's LAN (192.168.1.0/24).
- **Client** on a PC on the home network, which is the WAN side for the PA.

30-second tests with 4 parallel connections, first without the IPS (temporarily removing the `inet ips` table) and then with Suricata and all the rules:

```bash
# on the server
iperf3 -s
# on the client: upload and download
iperf3 -c <SERVER_IP> -t 30 -P 4
iperf3 -c <SERVER_IP> -t 30 -P 4 -R
```

On the PA, while each test runs:

```sh
top -d 2
cat /proc/net/netfilter/nfnetlink_queue
```

## Results

### Without the IPS

| Measurement | Value |
|---|---|
| Upload (client → LAN) | **810 Mbit/s** |
| CPU during the download | `sirq` 74 %, `idle` 22 %: three `ksoftirqd` threads each taking a whole core |

The PA routes at almost gigabit speed with just fw4 and CrowdSec. But routing that traffic already takes **almost 3 of the 4 cores**: kernel packet processing is expensive on this 1 GHz MIPS.

### With Suricata

| Measurement | Value |
|---|---|
| Suricata CPU | 25 %, that is, **one whole core** |
| `idle` | 69 % |
| Queue used | almost all traffic went to **a single queue** |
| Drops in the queues | 0 |

The throughput figure with Suricata active wasn't recorded. The device didn't hang or drop packets; the queue backlog reached a few thousand packets at some point, which means that worker was at its limit.

## Why a single queue

`queue ... to 4-7` spreads connections across queues with a hash that uses **only the source and destination IPs**, not the ports. Between two fixed machines, the 4 connections from `-P 4` always land on the same queue, and therefore on a single Suricata worker and a single core.

With real traffic (many internet IPs) the distribution is good: after the reboot, several queues were seen carrying traffic. But the test figure is the **ceiling per pair of hosts**, for example for a large download between a LAN machine and a server.

nftables has a `fanout` option, which distributes by the core that received the packet instead of by hash. It wasn't used: the same flow could end up in different queues depending on its direction, and Suricata needs to see both directions of a connection in the same worker to reassemble TCP.

## What happens if Suricata gets saturated

It's configured **not to cut traffic**:

- `fail-open: yes` in Suricata: if the queue fills up, packets go through uninspected.
- `bypass` in the nftables rule: if Suricata isn't running, packets go through.

It's a deliberate decision for a homelab: uninspected traffic for a while is better than no network. What is monitored is whether it happens: the interface's Overview screen shows in red when a queue has backlog or drops.

## Memory and timings

| Measurement | Value |
|---|---|
| Suricata RAM with ~53,000 rules | about 1.3 GB |
| Initial rule load | about 3 minutes |
| Hot reload | about two and a half minutes, with twice the memory while it lasts |
| Idle CPU, with the IPS active | around 97 % free |

## Conclusion

The PA-220 handles the traffic of a home connection of several hundred megabits with the IPS active and without interruptions. The real limit is **one core per pair of hosts**, which is more than enough for published services with many different clients, but not for sustaining a single transfer at gigabit speed with full inspection.

## Next

[Chapter 11](11-operacion-y-recuperacion.md) covers daily operations, rescue and upgrades.
