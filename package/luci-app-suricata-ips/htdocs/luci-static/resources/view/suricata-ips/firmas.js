'use strict';
'require view';
'require rpc';
'require poll';
'require ui';
'require dom';

var callList = rpc.declare({ object: 'suricata-ips-sig', method: 'list' });
var callSuppDel = rpc.declare({ object: 'suricata-ips-sig', method: 'suppress_del', params: [ 'sid', 'track', 'ip' ] });
var callDisAdd = rpc.declare({ object: 'suricata-ips-sig', method: 'disable_add', params: [ 'sid', 'note' ] });
var callDisDel = rpc.declare({ object: 'suricata-ips-sig', method: 'disable_del', params: [ 'sid' ] });
var callApply = rpc.declare({ object: 'suricata-ips-sig', method: 'apply' });

var TRACK = { by_src: _('origen'), by_dst: _('destino') };

function notifyResult(res, okMsg) {
	if (res && res.ok)
		ui.addNotification(null, E('p', {}, [ okMsg ]), 'info');
	else
		ui.addNotification(null, E('p', {}, [ _('Error: %s').format((res && (res.error || res.output)) || _('sin respuesta')) ]), 'danger');
}

function banner(text, color, extra) {
	return E('div', {
		'style': 'margin:8px 0 14px;padding:10px 12px;border-radius:4px;color:#fff;background:' + color +
			';display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap'
	}, [ E('span', {}, [ text ]), extra || '' ]);
}

function table(titles, rows, empty) {
	return E('table', { 'class': 'table' }, [
		E('tr', { 'class': 'tr table-titles' }, titles.map(function(t) {
			return E('th', { 'class': 'th' }, [ t ]);
		}))
	].concat(rows.length ? rows : [
		E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td' }, [ empty ]) ])
	]));
}

return view.extend({
	load: function() {
		return callList();
	},

	refresh: function() {
		return callList().then(L.bind(function(d) {
			dom.content(this.box, this.renderContent(d));
		}, this));
	},

	run: function(p, okMsg) {
		return p.then(L.bind(function(res) {
			notifyResult(res, okMsg);
			return this.refresh();
		}, this));
	},

	doApply: function() {
		ui.showModal(_('Aplicar cambios'), [
			E('p', {}, [ _('Aplica las firmas deshabilitadas sobre las reglas actuales y recarga Suricata con las supresiones nuevas. Tarda unos 2 minutos y no corta la inspección. ¿Aplicar?') ]),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, [ _('Cancelar') ]),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-apply',
					'click': ui.createHandlerFn(this, function() {
						return this.run(callApply(), _('Aplicando cambios: la recarga tarda unos 2 minutos.')).then(function() {
							ui.hideModal();
						});
					})
				}, [ _('Aplicar') ])
			])
		]);
	},

	renderContent: function(d) {
		d = d || {};
		var supp = d.suppress || [], dis = d.disabled || [], pkg = d.package_rules || [];
		var state;

		if (d.busy)
			state = banner(_('Hay una actualización de reglas o una aplicación de cambios en curso. La recarga tarda unos minutos.'), '#e67e22');
		else if (d.pending)
			state = banner(_('Hay cambios guardados que todavía no se aplicaron.'), '#c0392b',
				E('button', { 'class': 'cbi-button cbi-button-apply', 'click': L.bind(this.doApply, this) }, [ _('Aplicar cambios') ]));
		else
			state = banner(_('No hay cambios pendientes.'), '#27ae60');

		var suppRows = supp.map(L.bind(function(s) {
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, [ String(s.sid) ]),
				E('td', { 'class': 'td' }, [ TRACK[s.track] || s.track ]),
				E('td', { 'class': 'td' }, [ s.ip ]),
				E('td', { 'class': 'td' }, [
					E('button', {
						'class': 'cbi-button cbi-button-remove',
						'click': ui.createHandlerFn(this, function() {
							return this.run(callSuppDel(s.sid, s.track, s.ip), _('Supresión quitada. Falta aplicar los cambios.'));
						})
					}, [ _('Quitar') ])
				])
			]);
		}, this));

		var disRows = dis.map(L.bind(function(x) {
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, [ String(x.sid) ]),
				E('td', { 'class': 'td' }, [ x.note || '-' ]),
				E('td', { 'class': 'td' }, [
					E('button', {
						'class': 'cbi-button cbi-button-positive',
						'click': ui.createHandlerFn(this, function() {
							return this.run(callDisDel(x.sid), _('Firma reactivada. Falta aplicar los cambios.'));
						})
					}, [ _('Reactivar') ])
				])
			]);
		}, this));

		var pkgRows = pkg.map(function(l) {
			return E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td' }, [ E('code', {}, [ l ]) ]) ]);
		});

		return [
			state,
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Supresiones') ]),
				E('p', { 'style': 'opacity:.8' }, [ _('La firma sigue activa, pero no alerta para esa IP o red. En reglas drop, el tráfico se sigue bloqueando.') ]),
				table([ _('SID'), _('Cuando coincide el'), _('IP / red'), '' ], suppRows, _('No hay supresiones.'))
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Firmas deshabilitadas') ]),
				E('p', { 'style': 'opacity:.8' }, [ _('Se apagan para todo el tráfico y siguen apagadas después de cada actualización diaria.') ]),
				table([ _('SID'), _('Firma'), '' ], disRows, _('No hay firmas deshabilitadas.'))
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Reglas del paquete en threshold.config') ]),
				E('p', { 'style': 'opacity:.8' }, [ _('Vienen con el paquete. Se muestran solo como referencia.') ]),
				table([ _('Línea') ], pkgRows, _('Ninguna.'))
			])
		];
	},

	render: function(data) {
		this.box = E('div', {}, this.renderContent(data));

		var sid = E('input', { 'type': 'number', 'class': 'cbi-input-text', 'placeholder': _('SID'), 'style': 'width:9em' });
		var note = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': _('Nota (opcional)') });

		poll.add(L.bind(this.refresh, this), 15);

		return E([], [
			E('h2', {}, [ _('Suricata IPS: firmas') ]),
			E('div', { 'class': 'cbi-map-descr' }, [ _('Supresiones y firmas deshabilitadas. Los cambios se guardan enseguida pero toman efecto recién al aplicarlos.') ]),
			this.box,
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Deshabilitar una firma por SID') ]),
				E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, [
					sid, note,
					E('button', {
						'class': 'cbi-button cbi-button-negative',
						'click': ui.createHandlerFn(this, function() {
							if (!sid.value) {
								ui.addNotification(null, E('p', {}, [ _('Ingresá un SID.') ]), 'warning');
								return;
							}
							return this.run(callDisAdd(+sid.value, note.value), _('Firma deshabilitada. Falta aplicar los cambios.')).then(function() {
								sid.value = '';
								note.value = '';
							});
						})
					}, [ _('Deshabilitar') ])
				])
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
