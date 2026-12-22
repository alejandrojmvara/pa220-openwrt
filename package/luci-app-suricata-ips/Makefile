include $(TOPDIR)/rules.mk

PKG_VERSION:=1.0.0
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

LUCI_TITLE:=Suricata IPS en linea (NFQUEUE) con CrowdSec
LUCI_DESCRIPTION:=Interfaz LuCI, backend ucode y scripts para Suricata IPS con colas NFQUEUE e integracion con CrowdSec.
LUCI_DEPENDS:=+luci-base +rpcd +rpcd-mod-ucode +ucode-mod-fs +suricata +crowdsec +crowdsec-firewall-bouncer
LUCI_PKGARCH:=all

define Package/luci-app-suricata-ips/conffiles
/etc/suricata/ips-queues.nft
/etc/crowdsec/acquis.d/suricata.yaml
/etc/crowdsec/scenarios/suricata-reputation.yaml
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
