// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(globalThis, {
	L: {
		url: (...parts: string[]) => `/${parts.join("/")}`,
	},
});

test("builds sibling FTTR links for the default Network menu layout", async () => {
	const { fttrUrl, isTopLevelFttrMenu } = await import("../src/view/components/navigation");
	for (const pathname of [
		"/cgi-bin/luci/admin/network/fttr/status",
		"/cgi-bin/luci/;stok=abc/admin/network/fttr/config",
		"",
	]) {
		assert.equal(isTopLevelFttrMenu(pathname), false);
		assert.equal(fttrUrl("config", pathname), "/admin/network/fttr/config");
	}
});

test("builds sibling FTTR links for the promoted top-level menu layout", async () => {
	const { fttrUrl, isTopLevelFttrMenu } = await import("../src/view/components/navigation");
	for (const pathname of [
		"/cgi-bin/luci/admin/fttr/status",
		"/cgi-bin/luci/;stok=abc/admin/fttr/config",
		"/cgi-bin/luci/admin/fttr;stok=abc",
		"/admin/fttr",
	]) {
		assert.equal(isTopLevelFttrMenu(pathname), true);
		assert.equal(fttrUrl("hardware", pathname), "/admin/fttr/hardware");
	}
});
