'use strict';

import { readfile, open, popen, stat, lsdir } from 'fs';

const LOGDIR = '/var/log/suricata';
const ALERTS = LOGDIR + '/alerts.json';
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_ALERTS = 2000;

function suricata_pid() {
	for (let d in lsdir('/proc') || []) {
		if (!match(d, /^[0-9]+$/))
			continue;
		let cmd = readfile('/proc/' + d + '/cmdline');
		if (cmd && index(cmd, '/usr/bin/suricata') == 0)
			return +d;
	}
	return null;
}

/* segundos desde que arranco el proceso */
function proc_age(pid) {
	let st = readfile('/proc/' + pid + '/stat');
	let up = readfile('/proc/uptime');
	if (!st || !up)
		return null;
	let f = split(substr(st, rindex(st, ')') + 2), ' ');
	return int(+split(up, ' ')[0] - +f[19] / 100);
}

function log_info() {
	let info = {};
	for (let line in split(readfile(LOGDIR + '/suricata.log') || '', '\n')) {
		let m = match(line, /([0-9]+) rules successfully loaded, ([0-9]+) rules failed/);
		if (m) {
			info.rules_loaded = +m[1];
			info.rules_failed = +m[2];
		}
		m = match(line, /^\[[0-9]+ - [^\]]+\] ([0-9-]+ [0-9:]+) .*Engine started/);
		if (m)
			info.engine_started = m[1];
		m = match(line, /^\[[0-9]+ - [^\]]+\] ([0-9-]+ [0-9:]+) .*rule reload complete/);
		if (m)
			info.last_reload = m[1];
	}
	return info;
}

function queues() {
	let out = [];
	for (let line in split(readfile('/proc/net/netfilter/nfnetlink_queue') || '', '\n')) {
		let f = split(trim(line), /\s+/);
		if (length(f) < 8)
			continue;
		push(out, {
			queue: +f[0], waiting: +f[2],
			queue_dropped: +f[5], user_dropped: +f[6], packets: +f[7]
		});
	}
	return out;
}

function read_tail(path, maxb) {
	let st = stat(path);
	if (!st || !st.size)
		return [];
	let fh = open(path, 'r');
	if (!fh)
		return [];
	let off = st.size > maxb ? st.size - maxb : 0;
	if (off)
		fh.seek(off);
	let lines = split(fh.read('all') || '', '\n');
	fh.close();
	if (off)
		shift(lines);
	return lines;
}

return {
	'suricata-ips': {
		status: {
			call: function() {
				let pid = suricata_pid();
				let r = log_info();
				r.running = (pid != null);
				r.pid = pid;
				r.uptime = pid ? proc_age(pid) : null;
				r.queues = queues();
				r.rules_updated = stat('/etc/suricata/rules')?.mtime;
				r.files = {};
				for (let n in [ 'alerts.json', 'eve.json', 'suricata.log' ])
					r.files[n] = stat(LOGDIR + '/' + n)?.size ?? 0;
				return r;
			}
		},

		alerts: {
			args: { limit: 0 },
			call: function(req) {
				let limit = int(req.args?.limit ?? 1000);
				if (!(limit >= 1 && limit <= MAX_ALERTS))
					limit = 1000;
				let lines = read_tail(ALERTS, MAX_BYTES);
				let out = [];
				for (let i = length(lines) - 1; i >= 0 && length(out) < limit; i--) {
					if (!length(lines[i]))
						continue;
					let e;
					try { e = json(lines[i]); } catch (err) { continue; }
					if (e?.event_type != 'alert')
						continue;
					push(out, {
						ts: e.timestamp, src: e.src_ip, sport: e.src_port,
						dst: e.dest_ip, dport: e.dest_port, proto: e.proto,
						iface: e.in_iface, app: e.app_proto,
						sid: e.alert?.signature_id, sig: e.alert?.signature,
						cat: e.alert?.category, sev: e.alert?.severity,
						action: e.alert?.action
					});
				}
				return { alerts: out, file_size: stat(ALERTS)?.size ?? 0 };
			}
		},

		bans: {
			call: function() {
				let p = popen('cscli decisions list -o json 2>/dev/null', 'r');
				if (!p)
					return { error: 'no se pudo ejecutar cscli' };
				let data = p.read('all');
				p.close();
				let list;
				try { list = json(data || 'null'); } catch (err) { return { error: 'salida de cscli no valida' }; }
				let out = [];
				for (let a in list || []) {
					for (let d in a.decisions || []) {
						if (!match(d.scenario ?? '', /^(local|crowdsecurity)\/suricata/))
							continue;
						push(out, {
							id: d.id, alert_id: a.id, value: d.value, scope: d.scope,
							type: d.type, duration: d.duration, scenario: d.scenario,
							origin: d.origin, created: a.created_at,
							country: a.source?.cn, as_name: a.source?.as_name,
							as_number: a.source?.as_number
						});
					}
				}
				return { bans: out };
			}
		}
	}
};
