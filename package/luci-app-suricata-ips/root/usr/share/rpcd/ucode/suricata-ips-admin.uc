'use strict';

import { readfile, popen, stat } from 'fs';

const RULES_LOCK = '/var/run/suricata-ips-rules.lock';
const RULES_HIST = '/var/log/suricata/rules-update.log';
const UI_REASON = 'local/suricata-ui';

function run(cmd) {
	let p = popen(cmd + ' 2>&1', 'r');
	if (!p)
		return { code: -1, output: 'no se pudo ejecutar' };
	let out = p.read('all');
	let code = p.close();
	return { code: code, output: trim(out || '') };
}

function valid_v4(ip) {
	let m = match(ip, /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/);
	if (!m)
		return null;
	let o = [ +m[1], +m[2], +m[3], +m[4] ];
	for (let x in o)
		if (x > 255)
			return null;
	return o;
}

function protected_v4(o) {
	return o[0] == 0 || o[0] == 10 || o[0] == 127 || o[0] >= 224 ||
		(o[0] == 169 && o[1] == 254) ||
		(o[0] == 172 && o[1] >= 16 && o[1] <= 31) ||
		(o[0] == 192 && o[1] == 168) ||
		(o[0] == 100 && o[1] >= 64 && o[1] <= 127);
}

/* devuelve { flag, value } o { error } */
function parse_target(v) {
	v = trim(v ?? '');
	let parts = split(v, '/');
	if (length(parts) > 2)
		return { error: 'formato invalido' };
	let addr = parts[0], pfx = parts[1];
	if (pfx != null && !match(pfx, /^[0-9]{1,3}$/))
		return { error: 'prefijo invalido' };

	let o = valid_v4(addr);
	if (o) {
		if (protected_v4(o))
			return { error: 'no se permite banear direcciones privadas, locales o reservadas' };
		if (pfx != null && (+pfx < 16 || +pfx > 32))
			return { error: 'el prefijo IPv4 debe estar entre /16 y /32' };
	}
	else if (index(addr, ':') >= 0 && match(addr, /^[0-9a-fA-F:]{2,39}$/)) {
		let l = lc(addr);
		if (l == '::' || l == '::1' || match(l, /^f[c-f]/))
			return { error: 'no se permite banear direcciones privadas, locales o reservadas' };
		if (pfx != null && (+pfx < 32 || +pfx > 128))
			return { error: 'el prefijo IPv6 debe estar entre /32 y /128' };
	}
	else
		return { error: 'no es una IP o rango valido' };

	return (pfx != null) ? { flag: '--range', value: addr + '/' + pfx } : { flag: '--ip', value: addr };
}

function parse_duration(d) {
	let m = match(trim(d ?? ''), /^([0-9]{1,4})([mhd])$/);
	if (!m || +m[1] < 1)
		return null;
	let n = +m[1];
	if (m[2] == 'd')
		return (n <= 365) ? (n * 24) + 'h' : null;
	if (m[2] == 'h' && n > 8760)
		return null;
	return n + m[2];
}

function suricata_decision_ids() {
	let p = popen('cscli decisions list -o json 2>/dev/null', 'r');
	if (!p)
		return null;
	let data = p.read('all');
	p.close();
	let list;
	try { list = json(data || 'null'); } catch (err) { return null; }
	let ids = {};
	for (let a in list || [])
		for (let d in a.decisions || [])
			if (match(d.scenario ?? '', /^(local|crowdsecurity)\/suricata/))
				ids['' + d.id] = true;
	return ids;
}

return {
	'suricata-ips-admin': {
		ban_add: {
			args: { value: '', duration: '' },
			call: function(req) {
				let t = parse_target(req.args?.value);
				if (t.error)
					return { ok: false, error: t.error };
				let dur = parse_duration(req.args?.duration ?? '4h');
				if (!dur)
					return { ok: false, error: 'duracion invalida (ej: 30m, 4h, 7d)' };
				let r = run(sprintf("cscli decisions add %s '%s' --duration %s --type ban --reason %s",
					t.flag, t.value, dur, UI_REASON));
				return { ok: r.code == 0, output: r.output };
			}
		},

		ban_delete: {
			args: { id: 0 },
			call: function(req) {
				let id = int(req.args?.id);
				if (!(id > 0))
					return { ok: false, error: 'id invalido' };
				let ids = suricata_decision_ids();
				if (ids == null)
					return { ok: false, error: 'no se pudo leer la lista de CrowdSec' };
				if (!ids['' + id])
					return { ok: false, error: 'ese ban no existe o no lo genero Suricata' };
				let r = run(sprintf('cscli decisions delete --id %d', id));
				return { ok: r.code == 0, output: r.output };
			}
		},

		service: {
			args: { action: '' },
			call: function(req) {
				let a = req.args?.action;
				if (!(a in [ 'start', 'stop', 'restart', 'reload' ]))
					return { ok: false, error: 'accion invalida' };
				let r = run('/etc/init.d/suricata-ips ' + a);
				return { ok: r.code == 0, output: r.output };
			}
		},

		rules_update: {
			call: function() {
				if (stat(RULES_LOCK))
					return { ok: false, error: 'ya hay una actualizacion en curso' };
				let r = run('( /usr/sbin/suricata-ips-rules >/dev/null 2>&1 & )');
				return { ok: r.code == 0, output: 'actualizacion iniciada' };
			}
		},

		logs: {
			args: { lines: 0 },
			call: function(req) {
				let n = int(req.args?.lines ?? 100);
				if (!(n >= 5 && n <= 500))
					n = 100;
				let log = split(trim(readfile('/var/log/suricata/suricata.log') || ''), '\n');
				let upd = split(trim(readfile(RULES_HIST) || ''), '\n');
				return {
					suricata_log: slice(log, -n),
					rules_log: slice(upd, -30),
					updating: !!stat(RULES_LOCK)
				};
			}
		}
	}
};
