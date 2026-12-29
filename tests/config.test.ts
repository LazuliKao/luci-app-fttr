// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
	type ConfigRow,
	type ConfigSnapshot,
	endpointBinding,
	list,
	snapshot,
	templateRules,
	wifiChoices,
} from "../src/view/config/model";
import {
	bindEndpoint,
	canMoveWifi,
	duplicateTemplate,
	removeGroup,
	removeTemplate,
	removeWifi,
} from "../src/view/config/operations";
import { recoveryEntries } from "../src/view/config/recovery";
import { formatIssues, validateConfig, validateServiceList } from "../src/view/config/validation";

let data: ConfigSnapshot;
let fiberhomeCount: string | undefined;
const row = (id: string, values: Record<string, unknown> = {}): ConfigRow => ({ ".name": id, ...values });
const find = (id: string): ConfigRow | undefined =>
	Object.values(data)
		.flat()
		.find((item) => item[".name"] === id);

Object.defineProperty(String.prototype, "format", {
	value: function (...values: unknown[]) {
		let index = 0;
		return String(this).replace(/%[sd]/g, () => String(values[index++]));
	},
	configurable: true,
});

Object.assign(globalThis, {
	_: (text: string) => text,
	L: {
		uci: {
			sections: (_config: string, kind: keyof ConfigSnapshot) => data[kind],
			get: (_config: string, id: string, field?: string) =>
				id === "fiberhome" && field === "onu_count" ? fiberhomeCount : field ? find(id)?.[field] : find(id),
			add: (_config: string, kind: keyof ConfigSnapshot, id: string) => {
				data[kind].push(row(id));
				return id;
			},
			set: (_config: string, id: string, field: string, value: unknown) => {
				find(id)![field] = value;
			},
			unset: (_config: string, id: string, field: string) => {
				if (find(id)) delete find(id)![field];
			},
			remove: (_config: string, id: string) => {
				for (const kind of Object.keys(data) as Array<keyof ConfigSnapshot>)
					data[kind] = data[kind].filter((item) => item[".name"] !== id);
			},
		},
	},
});

beforeEach(() => {
	fiberhomeCount = undefined;
	data = {
		template: [row("t1", { name: "Home" }), row("t2", { name: "Guest" })],
		wifi: [
			row("w1", { template: "t1", ssid: "Home WiFi", radio: "2g" }),
			row("w2", { template: "t2", ssid: "Guest WiFi", radio: "5g" }),
		],
		network: [
			row("n1", {
				template: "t1",
				name: "Internet",
				vlan: "100",
				priority: "0",
				service_list: ["INTERNET"],
				ssid: ["w1"],
			}),
		],
		group: [row("g1", { template: "t1", name: "Main" })],
		device: [row("d1", { group: "g1" })],
	};
});

test("valid configuration, including wired-only networks and empty SSID collections", () => {
	assert.deepEqual(validateConfig(data), []);
	delete data.network[0].ssid;
	data.wifi = [];
	assert.deepEqual(validateConfig(data), []);
	assert.deepEqual(wifiChoices(data, "t1"), []);
});

test("OpenWrt OMCI permits enabled WLANs without an explicit business network", () => {
	data.device[0].provisioning_adapter = "openwrt-omci";
	delete data.network[0].ssid;
	assert.equal(validateConfig(data).filter((issue) => issue.kind === "wifi" && issue.field === "enabled").length, 0);
});

test("device authentication overrides require complete local credentials and preserve spaces", () => {
	Object.assign(data.device[0], { auth_mode: "loid_password", auth_loid: "test-onu " });
	assert.deepEqual(
		validateConfig(data).map((issue) => issue.field),
		["auth_password"],
	);
	data.device[0].auth_password = "test-pass";
	assert.deepEqual(validateConfig(data), []);
	data.device[0].auth_loid = "non-ascii-中";
	assert.deepEqual(
		validateConfig(data).map((issue) => issue.field),
		["auth_loid"],
	);
	data.device[0].auth_mode = "inherit";
	assert.deepEqual(validateConfig(data), []);
	data.device[0].auth_mode = "disabled";
	assert.deepEqual(validateConfig(data), []);
});

test("device authentication validates only the credentials selected by the mode", () => {
	const device = data.device[0];
	const fields = () => validateConfig(data).map((issue) => issue.field);
	device.auth_mode = "loid";
	assert.deepEqual(fields(), ["auth_loid"]);
	device.auth_loid = "test-onu ";
	assert.deepEqual(fields(), []);

	for (const mode of ["ploam_password", "sn_ploam_password"]) {
		Object.assign(device, { auth_mode: mode, auth_ploam_password: "", auth_ploam_password_hex: "" });
		assert.deepEqual(fields(), ["auth_mode"]);
		device.auth_ploam_password = "0123456789\n";
		assert.deepEqual(fields(), ["auth_ploam_password"]);
		device.auth_ploam_password = "123456789 ";
		assert.deepEqual(fields(), []);
		device.auth_ploam_password_hex = "00aB0102030405060708";
		assert.deepEqual(fields(), ["auth_mode"]);
		device.auth_ploam_password = "";
		assert.deepEqual(fields(), []);
		device.auth_ploam_password_hex += " ";
		assert.deepEqual(fields(), ["auth_ploam_password_hex"]);
	}
	device.auth_mode = "sn";
	assert.deepEqual(fields(), []);
});

test("validation is deterministic and does not mutate its input", () => {
	data.network[0].service_list = [];
	const original = structuredClone(data);
	assert.deepEqual(validateConfig(data), validateConfig(data));
	assert.deepEqual(data, original);
	assert.match(formatIssues(data, validateConfig(data)), /Home \/ Internet \[n1.service_list\]/);
});

test("recovery identifies the device pointing to a deleted group without changing data", () => {
	data.device[0].group = "sg631_probe_group";
	const before = structuredClone(data);
	const entries = recoveryEntries(data);
	assert.equal(entries.length, 1);
	assert.equal(entries[0].kind, "device");
	assert.equal(entries[0].sectionId, "d1");
	assert.equal(entries[0].row.group, "sg631_probe_group");
	assert.equal(entries[0].issues[0].field, "group");
	assert.deepEqual(data, before);
});

test("recovery groups multiple errors into a single actionable configuration item", () => {
	data.network[0].name = "";
	data.network[0].service_list = [];
	data.network[0].ssid = ["missing", "also-missing"];
	const entries = recoveryEntries(data);
	assert.equal(entries.length, 1);
	assert.equal(entries[0].sectionId, "n1");
	assert.deepEqual(
		entries[0].issues.map((issue) => issue.field),
		["name", "service_list", "ssid"],
	);
});

test("legacy scalar and list UCI values are normalized without losing references", () => {
	assert.deepEqual(list(" w1  w2\n"), ["w1", "w2"]);
	assert.deepEqual(list(["w1", "w2"]), ["w1", "w2"]);
	assert.deepEqual(list(undefined), []);
	for (const value of ["INTERNET IPTV", ["INTERNET", "IPTV"]]) assert.equal(validateServiceList(value), true);
	for (const value of [undefined, [], "", "TR069", ["INTERNET", "TR069"]])
		assert.notEqual(validateServiceList(value), true);
});

test("snapshots detach list values from mutable UCI state", () => {
	const copy = snapshot();
	(copy.network[0].ssid as string[]).push("w2");
	assert.deepEqual(data.network[0].ssid, ["w1"]);
});

test("dangling and cross-template SSID bindings are rejected", () => {
	for (const binding of ["w2", "missing"]) {
		data.network[0].ssid = [binding];
		assert.ok(validateConfig(data).some((issue) => issue.sectionId === "n1" && issue.field === "ssid"));
	}
	data.network[0].ssid = ["w1"];
	assert.equal(canMoveWifi("w1", "t2"), false);
	assert.equal(canMoveWifi("w1", "t1"), true);
	assert.equal(canMoveWifi("w2", "t1"), true);
});

test("missing template/group references are reported with concrete section IDs", () => {
	data.wifi[0].template = "missing";
	data.group[0].template = "missing";
	data.device[0].group = "missing";
	const issues = validateConfig(data);
	assert.ok(issues.some((issue) => issue.sectionId === "w1" && issue.field === "template"));
	assert.ok(issues.some((issue) => issue.sectionId === "g1" && issue.field === "template"));
	assert.ok(issues.some((issue) => issue.sectionId === "d1" && issue.field === "group"));
});

test("global validation catches hidden modal fields, numeric bounds, UTF-8 SSID/key length", () => {
	data.network[0].name = "";
	data.network[0].vlan = "4095";
	data.network[0].priority = "-1";
	data.wifi[0].ssid = "中".repeat(11);
	data.wifi[0].security = "wpa2-psk";
	data.wifi[0].key = "short";
	const fields = validateConfig(data).map((issue) => `${issue.sectionId}.${issue.field}`);
	for (const expected of ["n1.name", "n1.vlan", "n1.priority", "w1.ssid", "w1.key"])
		assert.ok(fields.includes(expected));
});

test("SSID choices refresh after edits and remain scoped to their template", () => {
	assert.deepEqual(wifiChoices(snapshot(), "t1"), [["w1", "Home WiFi"]]);
	data.wifi[0].ssid = "Renamed";
	data.wifi.push(row("w3", { template: "t1", ssid: "New" }));
	assert.deepEqual(wifiChoices(snapshot(), "t1"), [
		["w1", "Renamed"],
		["w3", "New"],
	]);
});

test("deleting an SSID cleans scalar and list references in every network", () => {
	data.network.push(row("n2", { ssid: "w1 w2" }));
	removeWifi("w1");
	assert.equal(data.network[0].ssid, undefined);
	assert.deepEqual(data.network[1].ssid, ["w2"]);
	assert.equal(canMoveWifi("w1", "t2"), true);
});

test("referenced template and group deletion is refused before any mutation", () => {
	const original = structuredClone(data);
	assert.throws(() => removeTemplate("t1"), /Template is in use/);
	assert.throws(() => removeGroup("g1"), /Group is used by devices/);
	assert.deepEqual(data, original);
});

test("deleting an unused template removes its owned rows only", () => {
	data.group[0].template = "t2";
	removeTemplate("t1");
	assert.deepEqual(data.network, []);
	assert.deepEqual(
		data.wifi.map((item) => item[".name"]),
		["w2"],
	);
	assert.equal(data.group[0].template, "t2");
});

test("template deletion also cleans already-invalid references from surviving networks", () => {
	data.group[0].template = "t2";
	data.network.push(row("n2", { template: "t2", ssid: ["w1", "w2"] }));
	removeTemplate("t1");
	assert.deepEqual(data.network[0].ssid, ["w2"]);
});

test("an unrelated invalid network does not prevent group removal", () => {
	data.network[0].service_list = [];
	data.device = [];
	removeGroup("g1");
	L.uci.remove("fttr", "g1");
	assert.deepEqual(data.group, []);
	assert.ok(validateConfig(data).some((issue) => issue.sectionId === "n1" && issue.field === "service_list"));
});

test("openwrt_omci_managed and tagged_port validation match backend rules", () => {
	data.device[0].provisioning_adapter = "openwrt-omci";
	data.device[0].openwrt_omci_managed = "1";
	data.network[0].port = ["lan1"];
	data.network[0].tagged_port = ["lan2"];
	assert.deepEqual(validateConfig(data), []);

	data.device[0].openwrt_omci_managed = "invalid";
	data.network[0].tagged_port = ["lan1"];
	const fields = validateConfig(data).map((issue) => `${issue.sectionId}.${issue.field}`);
	assert.ok(fields.includes("d1.openwrt_omci_managed"));
	assert.ok(fields.includes("n1.tagged_port"));
});

test("openwrt-omci template constraints catch priority and vlan", () => {
	data.device[0].provisioning_adapter = "openwrt-omci";
	data.network[0].priority = "1";
	data.wifi.push(row("w3", { template: "t1", ssid: "Unbound2G", radio: "2g" }));
	const issues = validateConfig(data).map((issue) => `${issue.sectionId}.${issue.field}`);
	assert.ok(issues.includes("n1.priority"));
	assert.ok(!issues.includes("w3.enabled"));

	data.network[0].priority = "0";
	assert.deepEqual(validateConfig(data), []);

	data.network[0].vlan = "0";
	assert.ok(validateConfig(data).some((issue) => issue.sectionId === "n1" && issue.field === "vlan"));

	data.network[0].vlan = "100";
	data.network.push(
		row("n2", { template: "t1", name: "Duplicate", vlan: "100", service_list: ["OTHER"], ssid: ["w1"] }),
	);
	const dupFields = validateConfig(data).map((issue) => `${issue.sectionId}.${issue.field}`);
	assert.ok(dupFields.includes("n2.vlan"));
	assert.ok(dupFields.includes("n2.ssid"));
});

test("non-openwrt-omci provisioning rejects tagged_port", () => {
	data.device[0].provisioning_adapter = "hwtc-k155-hw";
	data.network[0].tagged_port = ["lan2"];
	assert.ok(validateConfig(data).some((issue) => issue.sectionId === "n1" && issue.field === "tagged_port"));
});

test("HWTC SmartLink allows WLAN configuration and WAN networks without validation errors", () => {
	data.device[0].provisioning_adapter = "hwtc-smartlink";
	data.wifi[0].security = "wpa3-sae";
	data.wifi[0].key = "12345678";
	data.wifi[0].broadcast = "0";
	assert.deepEqual(validateConfig(data), []);
	data.network = [];
	assert.deepEqual(validateConfig(data), []);
	data.wifi[0].security = "none";
	data.wifi[0].key = "";
	assert.deepEqual(validateConfig(data), []);
});

test("bindEndpoint enforces exclusive LAN port and SSID ownership per template", () => {
	data.network.push(row("n2", { template: "t1", name: "IPTV", vlan: "45", service_list: ["IPTV"] }));
	data.device[0].provisioning_adapter = "openwrt-omci";

	// Bind LAN1 untagged to n1, then switch to tagged on n1, then move to n2.
	bindEndpoint("t1", { kind: "port", id: "lan1" }, "n1", false);
	assert.deepEqual(endpointBinding(data, "t1", { kind: "port", id: "lan1" }), { network: "n1", tagged: false });
	assert.deepEqual(data.network[0].port, ["lan1"]);

	bindEndpoint("t1", { kind: "port", id: "lan1" }, "n1", true);
	assert.deepEqual(endpointBinding(data, "t1", { kind: "port", id: "lan1" }), { network: "n1", tagged: true });
	assert.equal(data.network[0].port, undefined);
	assert.deepEqual(data.network[0].tagged_port, ["lan1"]);

	bindEndpoint("t1", { kind: "port", id: "lan1" }, "n2", false);
	assert.deepEqual(endpointBinding(data, "t1", { kind: "port", id: "lan1" }), { network: "n2", tagged: false });
	assert.equal(data.network[0].tagged_port, undefined);
	assert.deepEqual(data.network[1].port, ["lan1"]);

	// Move SSID w1 from n1 to n2, then unbind to default network.
	bindEndpoint("t1", { kind: "ssid", id: "w1" }, "n2", false);
	assert.equal(data.network[0].ssid, undefined);
	assert.deepEqual(data.network[1].ssid, ["w1"]);
	assert.deepEqual(endpointBinding(data, "t1", { kind: "ssid", id: "w1" }), { network: "n2", tagged: false });

	bindEndpoint("t1", { kind: "ssid", id: "w1" }, "", false);
	assert.equal(data.network[1].ssid, undefined);
	assert.equal(endpointBinding(data, "t1", { kind: "ssid", id: "w1" }), undefined);

	assert.throws(() => bindEndpoint("t1", { kind: "ssid", id: "w2" }, "n1", false), /belonging to this network/);
	assert.throws(() => bindEndpoint("t1", { kind: "ssid", id: "w1" }, "n1", true), /untagged/);
});

test("duplicateTemplate clones SSIDs and networks with remapped references without cloning groups", () => {
	data.network[0].port = ["lan1"];
	const copyId = duplicateTemplate("t1");
	const copy = data.template.find((item) => item[".name"] === copyId);
	assert.ok(copy);
	assert.equal(copy.name, "Home (copy)");
	const copiedWifis = data.wifi.filter((item) => item.template === copyId);
	const copiedNetworks = data.network.filter((item) => item.template === copyId);
	assert.equal(copiedWifis.length, 1);
	assert.equal(copiedNetworks.length, 1);
	assert.deepEqual(copiedNetworks[0].ssid, [copiedWifis[0][".name"]]);
	assert.deepEqual(copiedNetworks[0].port, ["lan1"]);
	assert.equal(data.group.filter((item) => item.template === copyId).length, 0);
	assert.deepEqual(validateConfig(data), []);
});

test("templateRules derives adapter-specific limits", () => {
	assert.equal(templateRules(data, "t2").taggedPorts, true);
	data.device[0].provisioning_adapter = "openwrt-omci";
	const omci = templateRules(data, "t1");
	assert.equal(omci.zeroPriority, true);
	assert.equal(omci.uniqueVlan, true);
	assert.equal(omci.taggedPorts, true);
	assert.equal(omci.wanNetworks, true);

	data.device[0].provisioning_adapter = "hwtc-smartlink";
	const hwtc = templateRules(data, "t1");
	assert.equal(hwtc.taggedPorts, false);
	assert.equal(hwtc.wanNetworks, false);
});
