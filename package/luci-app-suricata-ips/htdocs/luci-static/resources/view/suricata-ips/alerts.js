'use strict';
'require view';
'require rpc';
'require ui';
'require dom';

var callAlerts = rpc.declare({ object: 'suricata-ips', method: 'alerts', params: [ 'limit' ] });
var callBanAdd = rpc.declare({ object: 'suricata-ips-admin', method: 'ban_add', params: [ 'value', 'duration' ] });
var callSuppAdd = rpc.declare({ object: 'suricata-ips-sig', method: 'suppress_add', params: [ 'sid', 'track', 'ip' ] });
var callDisAdd = rpc.declare({ object: 'suricata-ips-sig', method: 'disable_add', params: [ 'sid', 'note' ] });

var SEV_COLOR = { 1: '#c0392b', 2: '#e67e22', 3: '#7f8c8d' };
var DURATIONS = [
	[ '15m', _('15 minutos') ], [ '1h', _('1 hora') ], [ '4h', _('4 horas') ],
	[ '24h', _('1 día') ], [ '7d', _('7 días') ], [ '30d', _('30 días') ]
];
var PENDING_MSG = _('Guardado. Para que tome efecto, aplicá los cambios en Suricata IPS → Firmas.');

function parseTs(ts) {
	if (!ts)
		return NaN;
	return Date.parse(String(ts).replace(/\.(\d{3})\d*/, '.$1').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
}

function fmtTs(ts) {
	var t = parseTs(ts);
	return isNaN(t) ? String(ts || '-') : new Date(t).toLocaleString();
}

function badge(text, color) {
	return E('span', { 'style': 'display:inline-block;padding:1px 8px;border-radius:3px;color:#fff;background:' + color }, [ text ]);
}

function hostPort(ip, port) {
	if (ip == null)
		return '-';
	if (port == null)
		return ip;
	return (ip.indexOf(':') >= 0 ? '[' + ip + ']' : ip) + ':' + port;
}

function isPrivate(ip) {
	if (!ip)
		return true;
	if (ip.indexOf(':') >= 0)
		return /^(::1?$|f[c-f])/i.test(ip);
	var o = ip.split('.').map(Number);
	return o[0] == 0 || o[0] == 10 || o[0] == 127 || o[0] >= 224 ||
		(o[0] == 169 && o[1] == 254) ||
		(o[0] == 172 && o[1] >= 16 && o[1] <= 31) ||
		(o[0] == 192 && o[1] == 168) ||
		(o[0] == 100 && o[1] >= 64 && o[1] <= 127);
}

function notifyResult(res, okMsg) {
	if (res && res.ok)
		ui.addNotification(null, E('p', {}, [ okMsg ]), 'info');
	else
		ui.addNotification(null, E('p', {}, [ _('Error: %s').format((res && (res.error || res.output)) || _('sin respuesta')) ]), 'danger');
}

function durationSelect(def) {
	return E('select', { 'class': 'cbi-input-select' }, DURATIONS.map(function(d) {
		return E('option', { 'value': d[0], 'selected': d[0] == def ? 'selected' : null }, [ d[1] ]);
	}));
}

function box(title, children) {
	return E('div', { 'style': 'margin:10px 0;padding:8px 10px;border:1px solid rgba(127,127,127,.35);border-radius:4px' },
		[ E('strong', {}, [ title ]) ].concat(children));
}

function actionsModal(a) {
	var target = null;
	if (!isPrivate(a.src))
		target = a.src;
	else if (!isPrivate(a.dst))
		target = a.dst;

	var parts = [
		E('p', {}, [ (a.sig || '-') + ' [' + a.sid + ']' ]),
		E('p', { 'style': 'opacity:.8' }, [
			'%s → %s · %s'.format(hostPort(a.src, a.sport), hostPort(a.dst, a.dport),
				a.action == 'blocked' ? _('bloqueada') : _('solo alertada'))
		])
	];

	if (target) {
		var dur = durationSelect('24h');
		parts.push(box(_('Banear %s en CrowdSec').format(target), [
			E('div', { 'style': 'display:flex;gap:8px;align-items:center;margin-top:6px' }, [
				dur,
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'click': ui.createHandlerFn(null, function() {
						return callBanAdd(target, dur.value).then(function(res) {
							ui.hideModal();
							notifyResult(res, _('%s baneada por %s.').format(target, dur.value));
						});
					})
				}, [ _('Banear') ])
			])
		]));
	}

	var opts = [];
	if (a.src)
		opts.push(E('option', { 'value': 'by_src' }, [ _('cuando el origen es %s').format(a.src) ]));
	if (a.dst)
		opts.push(E('option', { 'value': 'by_dst' }, [ _('cuando el destino es %s').format(a.dst) ]));
	var track = E('select', { 'class': 'cbi-input-select' }, opts);

	parts.push(box(_('Suprimir la alerta'), [
		E('p', { 'style': 'margin:4px 0' }, [ _('La firma sigue activa para el resto del tráfico; deja de alertar solo para esa IP.') ]),
		a.action == 'blocked' ? E('p', { 'style': 'margin:4px 0;color:#c0392b' }, [
			_('Atención: esta alerta viene de una regla drop. Suprimirla oculta la alerta, pero el tráfico SIGUE bloqueado. Para dejar de bloquear, deshabilitá la firma.')
		]) : '',
		E('div', { 'style': 'display:flex;gap:8px;align-items:center;margin-top:6px' }, [
			track,
			E('button', {
				'class': 'cbi-button cbi-button-action',
				'click': ui.createHandlerFn(null, function() {
					var ip = (track.value == 'by_src') ? a.src : a.dst;
					return callSuppAdd(a.sid, track.value, ip).then(function(res) {
						ui.hideModal();
						notifyResult(res, PENDING_MSG);
					});
				})
			}, [ _('Suprimir') ])
		])
	]));

	parts.push(box(_('Deshabilitar la firma'), [
		E('p', { 'style': 'margin:4px 0' }, [ _('Apaga la firma para todo el tráfico, también después de las actualizaciones diarias. Si era una regla drop, deja de bloquear.') ]),
		E('button', {
			'class': 'cbi-button cbi-button-negative',
			'click': ui.createHandlerFn(null, function() {
				return callDisAdd(a.sid, a.sig || '').then(function(res) {
					ui.hideModal();
					notifyResult(res, PENDING_MSG);
				});
			})
		}, [ _('Deshabilitar firma %d').format(a.sid) ])
	]));

	parts.push(E('div', { 'class': 'right' }, [
		E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, [ _('Cerrar') ])
	]));

	ui.showModal(_('Acciones sobre la alerta'), parts);
}

return view.extend({
	load: function() {
		return callAlerts(500);
	},

	render: function(data) {
		this.alerts = (data && data.alerts) || [];

		this.search = E('input', {
			'type': 'text', 'class': 'cbi-input-text',
			'placeholder': _('IP, firma o SID'),
			'keyup': L.bind(this.redraw, this)
		});
		this.action = E('select', { 'class': 'cbi-input-select', 'change': L.bind(this.redraw, this) }, [
			E('option', { 'value': '' }, [ _('Todas las acciones') ]),
			E('option', { 'value': 'blocked' }, [ _('Bloqueadas') ]),
			E('option', { 'value': 'allowed' }, [ _('Solo alertadas') ])
		]);
		this.sev = E('select', { 'class': 'cbi-input-select', 'change': L.bind(this.redraw, this) }, [
			E('option', { 'value': '' }, [ _('Todas las severidades') ]),
			E('option', { 'value': '1' }, [ _('Severidad 1 (alta)') ]),
			E('option', { 'value': '2' }, [ _('Severidad 2 (media)') ]),
			E('option', { 'value': '3' }, [ _('Severidad 3 (baja)') ])
		]);
		this.lim = E('select', { 'class': 'cbi-input-select', 'change': ui.createHandlerFn(this, 'reload') },
			[ 200, 500, 1000, 2000 ].map(function(n) {
				return E('option', { 'value': n, 'selected': n == 500 ? 'selected' : null }, [ _('Últimas %d').format(n) ]);
			}));
		this.count = E('span', { 'style': 'opacity:.8' });
		this.table = E('table', { 'class': 'table' });

		this.redraw();

		return E([], [
			E('h2', {}, [ _('Suricata IPS: alertas') ]),
			E('div', { 'class': 'cbi-map-descr' }, [ _('Alertas de alerts.json, de la más nueva a la más vieja. La hora es la de este navegador.') ]),
			E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px' }, [
				this.search, this.action, this.sev, this.lim,
				E('button', { 'class': 'cbi-button cbi-button-action', 'click': ui.createHandlerFn(this, 'reload') }, [ _('Actualizar') ]),
				this.count
			]),
			this.table
		]);
	},

	reload: function() {
		return callAlerts(+this.lim.value).then(L.bind(function(d) {
			this.alerts = (d && d.alerts) || [];
			this.redraw();
		}, this));
	},

	redraw: function() {
		var q = this.search.value.trim().toLowerCase(),
		    act = this.action.value,
		    sev = this.sev.value;

		var rows = this.alerts.filter(function(a) {
			if (act && a.action != act)
				return false;
			if (sev && String(a.sev) != sev)
				return false;
			if (!q)
				return true;
			return [ a.src, a.dst, a.sig, a.sid ].some(function(v) {
				return v != null && String(v).toLowerCase().indexOf(q) >= 0;
			});
		});

		this.count.textContent = _('%d de %d').format(rows.length, this.alerts.length);

		dom.content(this.table, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, [ _('Hora') ]),
				E('th', { 'class': 'th' }, [ _('Origen') ]),
				E('th', { 'class': 'th' }, [ _('Destino') ]),
				E('th', { 'class': 'th' }, [ _('Proto') ]),
				E('th', { 'class': 'th' }, [ _('Firma') ]),
				E('th', { 'class': 'th center' }, [ _('Sev') ]),
				E('th', { 'class': 'th center' }, [ _('Acción') ]),
				E('th', { 'class': 'th' }, [ '' ])
			])
		].concat(rows.map(function(a) {
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'style': 'white-space:nowrap' }, [ fmtTs(a.ts) ]),
				E('td', { 'class': 'td' }, [ hostPort(a.src, a.sport) ]),
				E('td', { 'class': 'td' }, [ hostPort(a.dst, a.dport) ]),
				E('td', { 'class': 'td' }, [ (a.proto || '-') + (a.app ? ' / ' + a.app : '') ]),
				E('td', { 'class': 'td', 'title': a.cat || '' }, [
					(a.sig || '-') + ' ',
					E('small', { 'style': 'opacity:.7' }, [ '[' + a.sid + ']' ])
				]),
				E('td', { 'class': 'td center' }, [ badge(String(a.sev), SEV_COLOR[a.sev] || '#7f8c8d') ]),
				E('td', { 'class': 'td center' }, [
					a.action == 'blocked' ? badge(_('bloqueada'), '#c0392b') : badge(_('alertada'), '#e67e22')
				]),
				E('td', { 'class': 'td', 'style': 'white-space:nowrap' }, [
					E('button', {
						'class': 'cbi-button cbi-button-action',
						'click': function() { actionsModal(a); }
					}, [ _('Acciones…') ])
				])
			]);
		})));
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
