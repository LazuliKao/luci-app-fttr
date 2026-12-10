#!/bin/sh
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sed "s|/sys/firmware/devicetree/base|$work/tree|" package/luci-app-fttr/root/usr/libexec/rpcd/luci.fttr_device > "$work/rpc"
test "$(sh "$work/rpc" list)" = '{"status":{}}'
test "$(sh "$work/rpc" call status)" = '{"state":"unknown"}'
mkdir "$work/tree"
printf 'other,device\0' > "$work/tree/compatible"
test "$(sh "$work/rpc" call status)" = '{"state":"unknown"}'
printf 'h3c,hm2004-du\0airoha,an7581\0' > "$work/tree/compatible"
test "$(sh "$work/rpc" call status)" = '{"state":"missing_node"}'
mkdir "$work/tree/fmcs"
test "$(sh "$work/rpc" call status)" = '{"state":"present"}'
if sh "$work/rpc" call other; then exit 1; fi
