'use strict';
'require view';
'require rpc';
'require poll';
'require ui';
'require dom';

var callBans = rpc.declare({ object: 'suricata-ips', method: 'bans' });
var callBanAdd = rpc.declare({ object: 'suricata-ips-admin', method: 'ban_add', params: [ 'value', 'duration' ] });
var callBanDelete = rpc.declare({ object: 'suricata-ips-admin', method: 'ban_delete', params: [ 'id' ] });

var DURATIONS = [
	[ '15m', _('15 minutos') ], [ '1h', _('1 hora') ], [ '4h', _('4 horas') ],
	[ '24h', _('1 día') ], [ '7d', _('7 días') ], [ '30d', _('30 días') ]
];

function fmtDur(d) {
	return d ? String(d).replace(/\.\d+s$/, 's') : '-';
}

function fmtTs(ts) {
	var t = Date.parse(ts);
	return isNaN(t) ? String(ts || '-') : new Date(t).toLocaleString();
}

function notifyResult(res, okMsg) {
	if (res && res.ok)
		ui.addNotification(null, E('p', {}, [ okMsg ]), 'info');
	else
		ui.addNotification(null, E('p', {}, [ _('Error: %s').format((res && (res.error || res.output)) || _('sin respuesta')) ]), 'danger');
}

function confirmModal(title, text, label, fn) {
	ui.showModal(title, [
		E('p', {}, [ text ]),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, [ _('Cancelar') ]),
			' ',
			E('button', {
				'class': 'cbi-button cbi-button-negative',
				'click': ui.createHandlerFn(null, function() {
					return Promise.resolve(fn()).then(function() { ui.hideModal(); });
				})
			}, [ label ])
		])
	]);
}

return view.extend({
	load: function() {
		return callBans();
	},

	refresh: function() {
		return callBans().then(L.bind(function(d) {
			dom.content(this.box, [ this.renderTable(d) ]);
		}, this));
	},

	unban: function(b) {
		confirmModal(_('Levantar ban'),
			_('¿Levantar el ban de %s (%s)?').format(b.value, b.scenario),
			_('Levantar'),
			L.bind(function() {
				return callBanDelete(b.id).then(L.bind(function(res) {
					notifyResult(res, _('Ban de %s levantado. El bouncer lo aplica en unos segundos.').format(b.value));
					return this.refresh();
				}, this));
			}, this));
	},

	manualBan: function() {
		var v = this.manualIp.value.trim(), d = this.manualDur.value;
		if (!v) {
			ui.addNotification(null, E('p', {}, [ _('Ingresá una IP o un rango.') ]), 'warning');
			return;
		}
		confirmModal(_('Ban manual'),
			_('¿Banear %s por %s?').format(v, d),
			_('Banear'),
			L.bind(function() {
				return callBanAdd(v, d).then(L.bind(function(res) {
					notifyResult(res, _('%s baneada por %s.').format(v, d));
					if (res && res.ok) {
						this.manualIp.value = '';
						return this.refresh();
					}
				}, this));
			}, this));
	},

	renderTable: function(data) {
		if (data && data.error)
			return E('p', {}, [ _('Error: %s').format(data.error) ]);

		var bans = (data && data.bans) || [];
		var body = bans.length ? bans.map(L.bind(function(b) {
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, [ b.value || '-' ]),
				E('td', { 'class': 'td' }, [ b.scenario || '-' ]),
				E('td', { 'class': 'td' }, [ b.country || '-' ]),
				E('td', { 'class': 'td' }, [ b.as_number ? 'AS' + b.as_number + ' ' + (b.as_name || '') : '-' ]),
				E('td', { 'class': 'td', 'style': 'white-space:nowrap' }, [ fmtTs(b.created) ]),
				E('td', { 'class': 'td', 'style': 'white-space:nowrap' }, [ fmtDur(b.duration) ]),
				E('td', { 'class': 'td' }, [
					E('button', {
						'class': 'cbi-button cbi-button-positive',
						'click': L.bind(function() { this.unban(b); }, this)
					}, [ _('Levantar') ])
				])
			]);
		}, this)) : [ E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td' }, [ _('No hay bans activos generados por Suricata.') ]) ]) ];

		return E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, [ _('IP / rango') ]),
				E('th', { 'class': 'th' }, [ _('Escenario') ]),
				E('th', { 'class': 'th' }, [ _('País') ]),
				E('th', { 'class': 'th' }, [ _('AS') ]),
				E('th', { 'class': 'th' }, [ _('Creado') ]),
				E('th', { 'class': 'th' }, [ _('Vence en') ]),
				E('th', { 'class': 'th' }, [ '' ])
			])
		].concat(body));
	},

	render: function(data) {
		this.box = E('div', {}, [ this.renderTable(data) ]);

		this.manualIp = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': _('IP o rango, ej. 203.0.113.5 o 203.0.113.0/24') });
		this.manualDur = E('select', { 'class': 'cbi-input-select' }, DURATIONS.map(function(d) {
			return E('option', { 'value': d[0], 'selected': d[0] == '24h' ? 'selected' : null }, [ d[1] ]);
		}));

		poll.add(L.bind(this.refresh, this), 30);

		return E([], [
			E('h2', {}, [ _('Suricata IPS: bans') ]),
			E('div', { 'class': 'cbi-map-descr' }, [ _('Bans activos de CrowdSec generados a partir de alertas de Suricata o desde esta interfaz. Se actualiza cada 30 segundos.') ]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Ban manual') ]),
				E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, [
					this.manualIp, this.manualDur,
					E('button', { 'class': 'cbi-button cbi-button-negative', 'click': L.bind(this.manualBan, this) }, [ _('Banear') ])
				]),
				E('p', { 'style': 'opacity:.8;font-size:90%' }, [ _('No se aceptan direcciones privadas, locales ni reservadas.') ])
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Bans activos') ]),
				this.box
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
