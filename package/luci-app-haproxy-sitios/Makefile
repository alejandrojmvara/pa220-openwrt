# luci-app-haproxy-sitios
# Publicación de servicios por dominio (SNI passthrough) con HAProxy.

include $(TOPDIR)/rules.mk

LUCI_TITLE:=LuCI: HAProxy sitios publicados (SNI passthrough)
LUCI_DEPENDS:=+haproxy +ucode +ucode-mod-uci +ucode-mod-fs
LUCI_PKGARCH:=all

PKG_VERSION:=0.1.0
PKG_RELEASE:=1
PKG_LICENSE:=MIT

define Package/luci-app-haproxy-sitios/conffiles
/etc/config/haproxy-sitios
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
