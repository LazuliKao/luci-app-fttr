# luci-app-fttr — OpenWrt package

Generated from [b4637c565e126f9d2527babe9a3d116255c85c05](https://github.com/crysister/luci-app-rtl9617c-fttr/commit/b4637c565e126f9d2527babe9a3d116255c85c05).
Version: 2027.01.02.181217.

Copy this directory into an OpenWrt tree as `package/luci-app-fttr`.
Select `luci-app-fttr` and optionally `luci-i18n-fttr-zh-cn`, then compile
with `make package/luci-app-fttr/compile V=s`. The backend `openwrt-fttr`
comes from https://github.com/LazuliKao/openwrt-fttr.
Enable the `LUCI_APP_FTTR_TOP_LEVEL_MENU` package option in menuconfig to
install FTTR as a top-level LuCI menu instead of under Network; both layouts
use the same prebuilt JavaScript.

Develop on the source repository's `main` branch; this branch is generated from built assets.
