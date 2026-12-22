'use strict';

import { readfile, writefile, rename, stat, popen } from 'fs';

const THRESHOLD = '/etc/suricata/threshold.config';
const DISABLE = '/etc/suricata/disable.conf';
const PENDING = '/etc/suricata/.sigmgmt-pending';
const LOCK = '/var/run/suricata-ips-rules.lock';
const BEGIN = '# BEGIN suricata-ips-ui';
const END = '# END suricata-ips-ui';
const SUPP_RE = /^suppress gen_id 1, sig_id ([0-9]+), track (by_src|by_dst), ip ([0-9a-fA-F.:\/]+)$/;

function valid_sid(v) {
	let n = int(v);
	return (n >= 1 && n <= 99999999) ? n : null;
}

/* IP o red; aca se aceptan privadas (son para supresiones) */
function valid_net(v) {
	v = trim(v ?? '');
	let parts = split(v, '/');
	if (length(parts) > 2)
		return null;
	let addr = parts[0], pfx = parts[1];
	if (pfx != null && !match(pfx, /^[0-9]{1,3}$/))
		return null;
	let m = match(addr, /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/);
	if (m) {
		for (let i = 1; i <= 4; i++)
			if (+m[i] > 255)
				return null;
		if (pfx != null && (+pfx < 8 || +pfx > 32))
			return null;
		return v;
	}
	if (index(addr, ':') >= 0 && match(addr, /^[0-9a-fA-F:]{2,39}$/)) {
		if (pfx != null && (+pfx < 16 || +pfx > 128))
			return null;
		return v;
	}
	return null;
}

function atomic_write(path, data) {
	let tmp = path + '.tmp';
	if (writefile(tmp, data) == null)
		return false;
	return !!rename(tmp, path);
}

function read_threshold() {
	let t = { before: [], block: [], after: [] }, state = 0;
	for (let l in split(readfile(THRESHOLD) || '', '\n')) {
		if (state == 0 && l == BEGIN) { state = 1; continue; }
		if (state == 1 && l == END) { state = 2; continue; }
		push(state == 0 ? t.before : (state == 1 ? t.block : t.after), l);
	}
	return t;
}

function write_threshold(t) {
	let out = [];
	for (let l in t.before) push(out, l);
	for (let l in t.after) push(out, l);
	while (length(out) && out[length(out) - 1] == '')
		pop(out);
	push(out, '', BEGIN);
	for (let l in t.block)
		if (length(l))
			push(out, l);
	push(out, END, '');
	return atomic_write(THRESHOLD, join('\n', out));
}

function read_disabled() {
	let out = [];
	for (let l in split(readfile(DISABLE) || '', '\n')) {
		let m = match(l, /^([0-9]+)[ \t]*(#[ \t]*(.*))?$/);
		if (m)
			push(out, { sid: +m[1], note: m[3] ?? '' });
	}
	return out;
}

function write_disabled(list) {
	let out = [ '# SIDs deshabilitados desde la interfaz de Suricata IPS' ];
	for (let d in list)
		push(out, length(d.note) ? sprintf('%d # %s', d.sid, d.note) : sprintf('%d', d.sid));
	push(out, '');
	return atomic_write(DISABLE, join('\n', out));
}

function clean_note(s) {
	return substr(replace(trim('' + (s ?? '')), /[\r\n\t]/g, ' '), 0, 200);
}

function mark_pending() {
	writefile(PENDING, '1');
}

function supp_args(req) {
	let sid = valid_sid(req.args?.sid), track = req.args?.track, ip = valid_net(req.args?.ip);
	if (!sid)
		return { error: 'SID invalido' };
	if (!(track in [ 'by_src', 'by_dst' ]))
		return { error: 'track invalido (by_src o by_dst)' };
	if (!ip)
		return { error: 'IP o red invalida' };
	return { line: sprintf('suppress gen_id 1, sig_id %d, track %s, ip %s', sid, track, ip) };
}

return {
	'suricata-ips-sig': {
		list: {
			call: function() {
				let t = read_threshold(), supp = [], other = [];
				for (let l in t.block) {
					let m = match(l, SUPP_RE);
					if (m)
						push(supp, { sid: +m[1], track: m[2], ip: m[3] });
				}
				for (let l in t.before)
					if (match(l, /^[ \t]*(suppress|threshold|event_filter|rate_filter)/))
						push(other, trim(l));
				for (let l in t.after)
					if (match(l, /^[ \t]*(suppress|threshold|event_filter|rate_filter)/))
						push(other, trim(l));
				return {
					suppress: supp, disabled: read_disabled(), package_rules: other,
					pending: !!stat(PENDING), busy: !!stat(LOCK)
				};
			}
		},

		suppress_add: {
			args: { sid: 0, track: '', ip: '' },
			call: function(req) {
				let a = supp_args(req);
				if (a.error)
					return { ok: false, error: a.error };
				let t = read_threshold();
				if (a.line in t.block)
					return { ok: true, output: 'ya existia' };
				push(t.block, a.line);
				if (!write_threshold(t))
					return { ok: false, error: 'no se pudo escribir threshold.config' };
				mark_pending();
				return { ok: true };
			}
		},

		suppress_del: {
			args: { sid: 0, track: '', ip: '' },
			call: function(req) {
				let a = supp_args(req);
				if (a.error)
					return { ok: false, error: a.error };
				let t = read_threshold();
				if (!(a.line in t.block))
					return { ok: false, error: 'esa supresion no existe' };
				t.block = filter(t.block, (l) => l != a.line);
				if (!write_threshold(t))
					return { ok: false, error: 'no se pudo escribir threshold.config' };
				mark_pending();
				return { ok: true };
			}
		},

		disable_add: {
			args: { sid: 0, note: '' },
			call: function(req) {
				let sid = valid_sid(req.args?.sid);
				if (!sid)
					return { ok: false, error: 'SID invalido' };
				let list = read_disabled();
				for (let d in list)
					if (d.sid == sid)
						return { ok: true, output: 'ya estaba deshabilitada' };
				push(list, { sid: sid, note: clean_note(req.args?.note) });
				if (!write_disabled(list))
					return { ok: false, error: 'no se pudo escribir disable.conf' };
				mark_pending();
				return { ok: true };
			}
		},

		disable_del: {
			args: { sid: 0 },
			call: function(req) {
				let sid = valid_sid(req.args?.sid);
				if (!sid)
					return { ok: false, error: 'SID invalido' };
				let list = read_disabled();
				let rest = filter(list, (d) => d.sid != sid);
				if (length(rest) == length(list))
					return { ok: false, error: 'ese SID no estaba deshabilitado' };
				if (!write_disabled(rest))
					return { ok: false, error: 'no se pudo escribir disable.conf' };
				mark_pending();
				return { ok: true };
			}
		},

		apply: {
			call: function() {
				if (stat(LOCK))
					return { ok: false, error: 'hay una actualizacion o aplicacion en curso' };
				let p = popen(sprintf(
					'( [ -f %s ] && exit 0; touch %s; /usr/sbin/suricata-ips-sigmgmt /etc/suricata/rules && rm -f %s; /etc/init.d/suricata-ips reload; rm -f %s ) >/dev/null 2>&1 &',
					LOCK, LOCK, PENDING, LOCK), 'r');
				if (!p)
					return { ok: false, error: 'no se pudo ejecutar' };
				p.close();
				return { ok: true, output: 'aplicando cambios' };
			}
		}
	}
};
