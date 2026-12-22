'use strict';
'require view';
'require form';
'require uci';
'require fs';

var CONF = 'haproxy-sitios';

function nombresDestinos() {
	return uci.sections(CONF, 'destino')
		.map(function(s) { return s.name; })
		.filter(function(n) { return n != null && n !== ''; });
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load(CONF),
			L.resolveDefault(fs.read('/var/run/haproxy-sitios.status'), '')
		]);
	},

	render: function(data) {
		var status = (data[1] || '').trim();
		var m, s, o;

		m = new form.Map(CONF, _('HAProxy: sitios publicados'),
			_('Publica servicios internos por dominio (SNI) sin descifrar el tráfico: ' +
			  'cada server conserva su propio certificado. Al guardar y aplicar se ' +
			  'regenera /etc/haproxy.cfg; si HAProxy la rechaza, se mantiene la anterior.'));

		/* --- General ------------------------------------------------- */

		s = m.section(form.NamedSection, 'general', 'general', _('General'));

		o = s.option(form.DummyValue, '_status', _('Última aplicación'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			if (!status)
				return '<em>' + _('Todavía no se aplicó ninguna configuración') + '</em>';
			return status.split('\n').map(function(l) {
				var color = /^OK/.test(l) ? 'green' : (/^(ERROR|AVISO)/.test(l) ? '#c00' : 'inherit');
				return '<span style="color:%s">%h</span>'.format(color, l);
			}).join('<br>');
		};

		o = s.option(form.Flag, 'enabled', _('Habilitado'),
			_('Si se deshabilita, HAProxy se detiene y no arranca con el equipo.'));
		o.rmempty = false;

		o = s.option(form.DynamicList, 'bind_ip', _('IP de escucha'),
			_('IPs del equipo donde HAProxy atiende las conexiones (por ejemplo, la IP del túnel). ' +
			  'No uses 0.0.0.0: chocaría con LuCI y otros servicios.'));
		o.datatype = 'ip4addr';
		o.placeholder = '10.10.10.4';

		/* --- Destinos ------------------------------------------------ */

		s = m.section(form.GridSection, 'destino', _('Destinos'),
			_('Los servers internos. Se cargan una vez y después se eligen en las publicaciones. ' +
			  'Guardá y aplicá antes de usar un destino nuevo en una publicación.'));
		s.anonymous = true;
		s.addremove = true;
		s.nodescriptions = true;

		o = s.option(form.Flag, 'enabled', _('Activo'));
		o.default = '1';
		o.rmempty = false;
		o.editable = true;

		o = s.option(form.Value, 'name', _('Nombre'));
		o.rmempty = false;
		o.placeholder = 'jellyfin';
		o.validate = function(section_id, value) {
			if (!value)
				return _('Obligatorio');
			if (!/^[A-Za-z0-9_-]+$/.test(value))
				return _('Solo letras, números, guion y guion bajo');
			var dup = uci.sections(CONF, 'destino').some(function(x) {
				return x['.name'] != section_id && x.name == value;
			});
			return dup ? _('Ya existe un destino con ese nombre') : true;
		};

		o = s.option(form.Value, 'ip', _('IP'));
		o.datatype = 'ip4addr';
		o.rmempty = false;
		o.placeholder = '192.168.100.15';

		o = s.option(form.Value, 'port', _('Puerto TLS'),
			_('Puerto HTTPS del server (con su propio certificado).'));
		o.datatype = 'port';
		o.rmempty = false;
		o.default = '443';

		o = s.option(form.Value, 'http_port', _('Puerto HTTP'),
			_('Opcional. Si se completa, el puerto 80 de entrada se reenvía a este puerto ' +
			  'para los dominios de este destino (necesario para renovar certificados de ' +
			  'Let\'s Encrypt por HTTP).'));
		o.datatype = 'port';
		o.optional = true;
		o.placeholder = _('(sin HTTP)');

		o = s.option(form.Flag, 'check', _('Chequeo'),
			_('HAProxy verifica periódicamente que el server responda.'));
		o.default = '1';
		o.rmempty = false;

		/* --- Publicaciones ------------------------------------------- */

		s = m.section(form.GridSection, 'publicacion', _('Publicaciones'),
			_('Qué entra y adónde va. Si el dominio queda vacío, todo lo que entre por ese ' +
			  'puerto va al destino, sin mirar el nombre (sirve también para protocolos sin TLS, como SSH).'));
		s.anonymous = true;
		s.addremove = true;
		s.sortable = true;
		s.nodescriptions = true;

		o = s.option(form.Flag, 'enabled', _('Activa'));
		o.default = '1';
		o.rmempty = false;
		o.editable = true;

		o = s.option(form.Value, 'port', _('Puerto de entrada'));
		o.datatype = 'port';
		o.default = '443';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			if (value == '80')
				return _('El 80 se maneja con el campo "Puerto HTTP" de cada destino');
			return true;
		};

		o = s.option(form.Value, 'domain', _('Dominio'));
		o.datatype = 'hostname';
		o.optional = true;
		o.placeholder = _('(cualquiera)');
		o.write = function(section_id, value) {
			return form.Value.prototype.write.call(this, section_id, (value || '').toLowerCase());
		};

		o = s.option(form.ListValue, 'destino', _('Destino'));
		o.rmempty = false;
		nombresDestinos().forEach(function(n) { o.value(n); });

		return m.render();
	}
});
