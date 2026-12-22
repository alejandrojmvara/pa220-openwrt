'use strict';
'require view';
'require rpc';
'require poll';
'require ui';
'require dom';

var callStatus = rpc.declare({ object: 'suricata-ips', method: 'status' });
var callLogs = rpc.declare({ object: 'suricata-ips-admin', method: 'logs', params: [ 'lines' ] });
var callService = rpc.declare({ object: 'suricata-ips-admin', method: 'service', params: [ 'action' ] });
var callRulesUpdate = rpc.declare({ object: 'suricata-ips-admin', method: 'rules_update' });

var PRE = 'max-height:420px;overflow:auto;white-space:pre-wrap;font-size:85%;padding:8px;background:rgba(127,127,127,.08)';

var ACTIONS = [
	[ 'start', _('Arrancar'), _('¿Arrancar Suricata? Tarda unos 3 minutos en cargar las reglas.') ],
	[ 'stop', _('Parar'), _('Con Suricata parado, el tráfico sigue pasando por el bypass de la cola pero SIN inspección. ¿Parar Suricata?') ],
	[ 'restart', _('Reiniciar'), _('Suricata tarda unos 3 minutos en volver a cargar las reglas; mientras tanto el tráfico pasa SIN inspección. ¿Reiniciar?') ],
	[ 'reload', _('Recargar reglas'), _('Recarga las reglas en caliente (unos 2 minutos) sin cortar la inspección. ¿Recargar?') ]
];

function fmtSecs(s) {
	if (s == null)
		return '-';
	var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
	return (d ? d + 'd ' : '') + h + 'h ' + m + 'm';
}

function badge(text, color) {
	return E('span', { 'style': 'display:inline-block;padding:1px 8px;border-radius:3px;color:#fff;background:' + color }, [ text ]);
}

function kvTable(rows) {
	return E('table', { 'class': 'table' }, rows.map(function(r) {
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td left', 'style': 'width:35%' }, [ r[0] ]),
			E('td', { 'class': 'td left' }, [ r[1] ])
		]);
	}));
}

function notifyResult(res, okMsg) {
	if (res && res.ok)
		ui.addNotification(null, E('p', {}, [ okMsg + (res.output ? ' ' + res.output : '') ]), 'info');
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
		return Promise.all([ callStatus(), callLogs(100) ]);
	},

	refresh: function() {
		return this.load().then(L.bind(function(d) {
			dom.content(this.box, this.renderContent(d));
		}, this));
	},

	doService: function(a) {
		confirmModal(a[1], a[2], a[1], L.bind(function() {
			return callService(a[0]).then(L.bind(function(res) {
				notifyResult(res, _('Acción "%s" enviada.').format(a[1]));
				return this.refresh();
			}, this));
		}, this));
	},

	doRulesUpdate: function() {
		confirmModal(_('Actualizar reglas'),
			_('Baja ET Open, pasa la reputación a drop, valida y recarga Suricata. Tarda varios minutos. ¿Actualizar ahora?'),
			_('Actualizar'),
			L.bind(function() {
				return callRulesUpdate().then(L.bind(function(res) {
					notifyResult(res, _('Actualización de reglas iniciada.'));
					return this.refresh();
				}, this));
			}, this));
	},

	renderContent: function(d) {
		var st = d[0] || {}, lg = d[1] || {},
		    rulesLog = (lg.rules_log || []).filter(function(l) { return l; });

		return [
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Estado') ]),
				kvTable([
					[ _('Suricata'), st.running ? badge(_('Corriendo'), '#27ae60') : badge(_('Detenido'), '#c0392b') ],
					[ _('PID'), st.pid != null ? String(st.pid) : '-' ],
					[ _('Activo desde hace'), fmtSecs(st.uptime) ],
					[ _('Reglas cargadas'), '%d (%d con error)'.format(st.rules_loaded || 0, st.rules_failed || 0) ],
					[ _('Última recarga de reglas'), st.last_reload ? st.last_reload + ' UTC' : '-' ],
					[ _('Reglas descargadas'), st.rules_updated ? new Date(st.rules_updated * 1000).toLocaleString() : '-' ],
					[ _('Actualización de reglas'), lg.updating ? badge(_('En curso'), '#e67e22') : badge(_('Sin actualización en curso'), '#7f8c8d') ]
				])
			]),
			rulesLog.length ? E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('Historial de actualización de reglas') ]),
				E('pre', { 'style': PRE }, [ rulesLog.join('\n') ])
			]) : '',
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, [ _('suricata.log (últimas 100 líneas)') ]),
				E('pre', { 'style': PRE }, [ (lg.suricata_log || []).join('\n') ])
			])
		];
	},

	render: function(data) {
		this.box = E('div', {}, this.renderContent(data));

		var buttons = ACTIONS.map(L.bind(function(a) {
			return E('button', {
				'class': 'cbi-button ' + (a[0] == 'stop' ? 'cbi-button-negative' : 'cbi-button-action'),
				'click': L.bind(function() { this.doService(a); }, this)
			}, [ a[1] ]);
		}, this));

		buttons.push(E('button', {
			'class': 'cbi-button cbi-button-apply',
			'click': L.bind(this.doRulesUpdate, this)
		}, [ _('Actualizar reglas ahora') ]));

		poll.add(L.bind(this.refresh, this), 15);

		return E([], [
			E('h2', {}, [ _('Suricata IPS: servicio') ]),
			E('div', { 'class': 'cbi-map-descr' }, [ _('Control del servicio suricata-ips y logs. Se actualiza cada 15 segundos.') ]),
			E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px' }, buttons),
			this.box
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
