include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-fttr
PKG_VERSION:=2026.12.18.112035
PKG_RELEASE:=1
PKG_LICENSE:=Apache-2.0
PKG_PO_VERSION:=$(PKG_VERSION)-r$(PKG_RELEASE)

LUCI_TITLE:=FTTR management interface
LUCI_DEPENDS:=+luci-base +rpcd +openwrt-fttr
LUCI_DESCRIPTION:=LuCI overview for the FTTR controller and downstream ONUs.
LUCI_MAINTAINER:=LazuliKao
# Rsbuild already minifies modern JS that the legacy jsmin cannot parse.
LUCI_MINIFY_JS:=0

PKG_CONFIG_DEPENDS:=CONFIG_LUCI_APP_FTTR_TOP_LEVEL_MENU

define Package/luci-app-fttr/config
	config LUCI_APP_FTTR_TOP_LEVEL_MENU
		bool "Promote FTTR to a top-level LuCI menu"
		default n
		help
		  Install FTTR pages under /admin/fttr instead of Network -> FTTR.
endef

define Build/Prepare/luci-app-fttr
	chmod 0755 $(PKG_BUILD_DIR)/root/usr/libexec/rpcd/luci.fttr_device
ifeq ($(CONFIG_LUCI_APP_FTTR_TOP_LEVEL_MENU),y)
	$(SED) 's,"admin/network/fttr","admin/fttr",' $(PKG_BUILD_DIR)/root/usr/share/luci/menu.d/luci-app-fttr.json
	$(SED) 's,"admin/network/fttr/,"admin/fttr/",g' $(PKG_BUILD_DIR)/root/usr/share/luci/menu.d/luci-app-fttr.json
endif
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
