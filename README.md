# luci-app-fttr — OpenWrt package

Generated from [043d36e1da2524de460ac4c7a77bbd7926b83fc8](https://github.com/crysister/luci-app-rtl9617c-fttr/commit/043d36e1da2524de460ac4c7a77bbd7926b83fc8).
Version: 2026.12.25.160148.

Copy this directory into an OpenWrt tree as `package/luci-app-fttr`.
Select `luci-app-fttr` and optionally `luci-i18n-fttr-zh-cn`, then compile
with `make package/luci-app-fttr/compile V=s`. The backend `openwrt-fttr`
comes from https://github.com/LazuliKao/openwrt-fttr.
Enable the `LUCI_APP_FTTR_TOP_LEVEL_MENU` package option in menuconfig to
install FTTR as a top-level LuCI menu instead of under Network; both layouts
use the same prebuilt JavaScript.

Develop on the source repository's `main` branch; this branch is generated from built assets.
