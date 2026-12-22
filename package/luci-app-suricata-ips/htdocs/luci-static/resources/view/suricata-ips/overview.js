'use strict';
'require view';
'require rpc';
'require poll';
'require dom';

var callStatus = rpc.declare({ object: 'suricata-ips', method: 'status' });
var callAlerts = rpc.declare({ object: 'suricata-ips', method: 'alerts', params: [ 'limit' ] });
var callBans = rpc.declare({ object: 'suricata-ips', method: 'bans' });

var DAY = 86400000;

function parseTs(ts) {
	if (!ts)
		return NaN;
	return Date.parse(String(ts).replace(/\.(\d{3})\d*/, '.$1').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
}

function fmtSecs(s) {
	if (s == null)
		return '-';
	var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
	return (d ? d + 'd ' : '') + h + 'h ' + m + 'm';
}

function fmtBytes(b) {
	if (b == null)
		return '-';
	if (b >= 1048576)
		return (b / 1048576).toFixed(1) + ' MB';
	if (b >= 1024)
		return (b / 1024).toFixed(1) + ' KB';
	return b + ' B';
}

function badge(text, color) {
	return E('span', { 'style': 'display:inline-block;padding:1px 8px;border-radius:3px;color:#fff;background:' + color }, [ text ]);
}

function countTop(list, keyFn, n) {
	var c = {};
	list.forEach(function(a) {
		var k = keyFn(a);
		if (k != null)
			c[k] = (c[k] || 0) + 1;
	});
	return Object.keys(c).map(function(k) { return [ k, c[k] ]; })
		.sort(function(x, y) { return y[1] - x[1]; }).slice(0, n);
}

function kvTable(rows) {
	return E('table', { 'class': 'table' }, rows.map(function(r) {
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td left', 'style': 'width:35%' }, [ r[0] ]),
			E('td', { 'class': 'td left' }, [ r[1] ])
		]);
	}));
}

function topSection(title, rows) {
	var body = rows.length ? rows.map(function(r) {
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td left' }, [ r[0] ]),
			E('td', { 'class': 'td right' }, [ String(r[1]) ])
		]);
	}) : [ E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left' }, [ _('Sin alertas') ]) ]) ];

	return E('div', { 'class': 'cbi-section' }, [
		E('h3', {}, [ title ]),
		E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th left' }, [ _('Valor') ]),
				E('th', { 'class': 'th right' }, [ _('Alertas') ])
			])
		].concat(body))
	]);
}

function hourChart(alerts, now) {
	var total = [], blocked = [];
	for (var i = 0; i < 24; i++) {
		total.push(0);
		blocked.push(0);
	}
	alerts.forEach(function(a) {
		var age = now - a._t;
		if (!(age >= 0 && age < DAY))
			return;
		var idx = 23 - Math.floor(age / 3600000);
		total[idx]++;
		if (a.action == 'blocked')
			blocked[idx]++;
	});
	var max = Math.max.apply(null, total.concat([ 1 ]));
	return E('div', {}, [
		E('div', { 'style': 'display:flex;align-items:flex-end;gap:3px;height:120px' }, total.map(function(v, i) {
			return E('div', {
				'title': _('hace %d h: %d alertas, %d bloqueadas').format(23 - i, v, blocked[i]),
				'style': 'flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%;background:rgba(127,127,127,.08)'
			}, [
				E('div', { 'style': 'background:#e67e22;height:' + ((v - blocked[i]) / max * 100) + '%' }),
				E('div', { 'style': 'background:#c0392b;height:' + (blocked[i] / max * 100) + '%' })
			]);
		})),
		E('div', { 'style': 'display:flex;justify-content:space-between;font-size:90%;opacity:.7' }, [
			E('span', {}, [ _('hace 24 h') ]),
			E('span', {}, [ _('ahora') ])
		]),
		E('div', { 'style': 'margin-top:4px;font-size:90%' }, [
			badge(_('bloqueadas'), '#c0392b'), ' ', badge(_('solo alertadas'), '#e67e22')
		])
	]);
}

return view.extend({
	load: function() {
		return Promise.all([ callStatus(), callAlerts(2000), callBans() ]);
	},

	renderContent: function(data) {
		var st = data[0] || {},
		    alerts = (data[1] && data[1].alerts) || [],
		    bans = (data[2] && data[2].bans) || [],
		    now = Date.now();

		alerts.forEach(function(a) { a._t = parseTs(a.ts); });

		var day = alerts.filter(function(a) { return now - a._t < DAY; }),
		    blocked = day.filter(function(a) { return a.action == 'blocked'; }).length,
		    q = st.queues || [],
		    waiting = q.reduce(function(s, x) { return s + x.waiting; }, 0),
		    dropped = q.reduce(function(s, x) { return s + x.queue_dropped + x.user_dropped; }, 0),
		    truncated = alerts.length >= 2000 && now - alerts[alerts.length - 1]._t < DAY,
		    files = st.files || {},
		    srcs = {};

		day.forEach(function(a) { srcs[a.src] = 1; });

		var queueState = (waiting || dropped)
			? badge(_('Con atraso o descartes: posible fail-open'), '#c0392b')
			: badge(_('Sin atraso ni descartes'), '#27ae60');

		var status = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, [ _('Estado') ]),
			kvTable([
				[ _('Suricata'), st.running ? badge(_('Corriendo'), '#27ae60') : badge(_('Detenido'), '#c0392b') ],
				[ _('Activo desde hace'), fmtSecs(st.uptime) ],
				[ _('Reglas cargadas'), '%d (%d con error)'.format(st.rules_loaded || 0, st.rules_failed || 0) ],
				[ _('Último arranque'), st.engine_started ? st.engine_started + ' UTC' : '-' ],
				[ _('Última recarga de reglas'), st.last_reload ? st.last_reload + ' UTC' : '-' ],
				[ _('Reglas descargadas'), st.rules_updated ? new Date(st.rules_updated * 1000).toLocaleString() : '-' ],
				[ _('Colas'), queueState ],
				[ _('Logs'), 'alerts.json %s · eve.json %s'.format(fmtBytes(files['alerts.json']), fmtBytes(files['eve.json'])) ]
			])
		]);

		var summary = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, [ _('Últimas 24 horas') ]),
			truncated ? E('p', { 'style': 'opacity:.8' }, [ _('Se muestran las últimas 2000 alertas; hubo más en el período.') ]) : '',
			kvTable([
				[ _('Alertas'), String(day.length) ],
				[ _('Bloqueadas (drop)'), String(blocked) ],
				[ _('Solo alertadas'), String(day.length - blocked) ],
				[ _('IPs de origen distintas'), String(Object.keys(srcs).length) ],
				[ _('Bans activos generados por Suricata'), String(bans.length) ]
			]),
			hourChart(day, now)
		]);

		var tops = E('div', { 'style': 'display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px' }, [
			topSection(_('Top IPs de origen'), countTop(day, function(a) { return a.src; }, 10)),
			topSection(_('Top firmas'), countTop(day, function(a) { return a.sig ? a.sig + ' [' + a.sid + ']' : null; }, 10)),
			topSection(_('Top puertos destino'), countTop(day, function(a) { return a.dport != null ? a.proto + '/' + a.dport : a.proto; }, 10))
		]);

		var queues = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, [ _('Colas NFQUEUE') ]),
			E('table', { 'class': 'table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, [ _('Cola') ]),
					E('th', { 'class': 'th right' }, [ _('Paquetes') ]),
					E('th', { 'class': 'th right' }, [ _('En espera') ]),
					E('th', { 'class': 'th right' }, [ _('Descartes') ])
				])
			].concat(q.map(function(x) {
				return E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, [ String(x.queue) ]),
					E('td', { 'class': 'td right' }, [ String(x.packets) ]),
					E('td', { 'class': 'td right' }, [ String(x.waiting) ]),
					E('td', { 'class': 'td right' }, [ String(x.queue_dropped + x.user_dropped) ])
				]);
			})))
		]);

		return [ status, summary, tops, queues ];
	},

	render: function(data) {
		var box = E('div', {}, this.renderContent(data));
		poll.add(L.bind(function() {
			return this.load().then(L.bind(function(d) {
				dom.content(box, this.renderContent(d));
			}, this));
		}, this), 30);
		return E([], [
			E('h2', {}, [ _('Suricata IPS') ]),
			E('div', { 'class': 'cbi-map-descr' }, [ _('Resumen del IPS en línea. Se actualiza cada 30 segundos.') ]),
			box
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
