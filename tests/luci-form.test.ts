// SPDX-License-Identifier: Apache-2.0
// Contract tests against real, pinned LuCI classes. DOM and ubus I/O are
// faked; no native form or UCI lifecycle method is copied.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const revision = "5599f42b0eb861cd0414391fb412b0947b1e4e13";
const base = `https://raw.githubusercontent.com/openwrt/luci/${revision}/modules/luci-base/htdocs/luci-static/resources`;
async function source(name: string): Promise<string> {
	const response = await fetch(`${base}/${name}.js`);
	if (!response.ok) throw new Error(`Cannot load LuCI ${name}: ${response.status}`);
	return response.text();
}
const [coreSource, formSource, uiSource, uciSource] = await Promise.all([
	source("luci"),
	source("form"),
	source("ui"),
	source("uci"),
]);
Object.defineProperty(String.prototype, "format", {
	value: function (...values: unknown[]) {
		let index = 0;
		return String(this).replace(/%[sd]/g, () => String(values[index++]));
	},
	configurable: true,
});
const classSource = coreSource.slice(coreSource.indexOf("const superContext ="), coreSource.indexOf("const Headers ="));
const baseclass = new Function("toCamelCase", "LuCI", `${classSource}; return Class;`)((value: string) => value, {
	prototype: { isArguments: (value: unknown) => Object.prototype.toString.call(value) === "[object Arguments]" },
});

type Row = Record<string, any>;
let rows = new Map<string, Row>();
let serial = 0;
let transports = 0;
const notifications: unknown[] = [];
const uci = {
	loadPackage: async () => {},
	load: async () => {},
	save: async () => {
		transports++;
	},
	get: (_config: string, id: string, key?: string) => (key ? rows.get(id)?.[key] : rows.get(id)),
	set: (_config: string, id: string, key: string, value: unknown) => {
		rows.get(id)![key] = value;
	},
	unset: (_config: string, id: string, key: string) => {
		if (rows.has(id)) delete rows.get(id)![key];
	},
	sections: (_config: string, kind?: string) => [...rows.values()].filter((row) => !kind || row[".type"] === kind),
	unload: () => {},
	add: (_config: string, kind: string, name?: string) => {
		const id = name || `new${++serial}`;
		rows.set(id, { ".name": id, ".type": kind, ".anonymous": !name });
		return id;
	},
	remove: (_config: string, id: string) => rows.delete(id),
};

class TestNode {
	children: Array<TestNode | string>;
	handlers: Record<string, Function> = {};
	disabled: boolean;
	constructor(
		public tag = "",
		public attributes: Row = {},
		children: any = [],
	) {
		this.children = (Array.isArray(children) ? children : [children]).filter((child) => child != null);
		this.disabled = Boolean(attributes.disabled);
	}
	addEventListener(type: string, listener: Function) {
		this.handlers[type] = listener;
	}
	append(...children: Array<TestNode | string>) {
		this.children.push(...children);
	}
	get text(): string {
		return this.children.map((child) => (child instanceof TestNode ? child.text : child)).join("");
	}
}
class Dropdown {
	constructor(
		public value: unknown,
		public choices: Record<string, string>,
		public options: Row,
	) {}
	render() {
		Object.keys(this.choices);
		return this;
	}
	clearChoices(reset: boolean) {
		assert.equal(reset, true);
		this.value = [];
		this.choices = {};
	}
	addChoices(_keys: string[], labels: Record<string, string>) {
		Object.assign(this.choices, labels);
	}
}
class Checkbox {
	constructor(
		public value: unknown,
		public options: Row,
	) {}
	render() {
		const node = new TestNode("checkbox");
		node.attributes.value = this.value;
		return node;
	}
}
const element = (tag?: string, attributes?: Row, children?: any) => new TestNode(tag, attributes, children);
const ui = {
	AbstractElement: Dropdown,
	Dropdown,
	Combobox: Dropdown,
	Select: Dropdown,
	Checkbox,
	hideModal: () => {},
	showModal: (...args: unknown[]) => notifications.push(args),
	addNotification: (...args: unknown[]) => notifications.push(args),
};
const dom = { elem: () => false, findClassInstance: (node: any) => node?.instance };
const L: any = {
	uci,
	ui,
	rpc: {
		declare: () => async () => ({
			schema_version: 1,
			version: "0.1.0",
			features: {},
			functions: {},
			pages: {},
			adapters: { omci: [], bootstrap: [], provisioning: [] },
		}),
	},
	hasViewPermission: () => true,
	naturalCompare: (left: string, right: string) => left.localeCompare(right),
	bind: (fn: Function, self: unknown, ...args: unknown[]) => fn.bind(self, ...args),
	toArray: (value: unknown) => (value == null ? [] : Array.isArray(value) ? value : [value]),
	isObject: (value: unknown) => value != null && typeof value === "object" && !Array.isArray(value),
	error: (_type: string, message: string) => {
		throw new Error(message);
	},
};
Object.assign(globalThis, {
	L,
	_: (text: string) => text,
	E: element,
	Node: TestNode,
	document: { createDocumentFragment: () => new TestNode(), dispatchEvent: () => {} },
});
const Form = new Function("baseclass", "L", "ui", "uci", "rpc", "dom", "_", "E", formSource)(
	baseclass,
	L,
	ui,
	uci,
	{ declare: () => async () => true },
	dom,
	(text: string) => text,
	element,
);
L.form = new Form();
const NativeElement = new Function(
	"baseclass",
	`${uiSource.slice(uiSource.indexOf("const UIElement ="), uiSource.indexOf("const UITextfield ="))}; return UIElement;`,
)(baseclass);
const { addAuth } = await import("../src/view/config/auth");
const { addBasic } = await import("../src/view/config/basic");
const { addServices } = await import("../src/view/config/services");
const { addDevices } = await import("../src/view/config/devices");
const { saveConfiguration } = await import("../src/view/config/save");
const { createDraft, configData, isolatedUci } = await import("../src/view/config/draft");
const { openRecovery } = await import("../src/view/config/recovery");
const { reference } = await import("../src/view/config/form");
const { settingsSection } = await import("../src/view/config/settings");
const { uciDefaults, uciPresets } = await import("../src/api/generated/uci-defaults");

test("management DNS exposes the auto switch and validates exact domain rules", async () => {
	const map = new L.form.Map("fttr");
	const root = map.section(L.form.NamedSection, "acs", "acs");
	addBasic(root, "Basic", { platform_id: "h3c", onus: [] } as any);
	const dns = root.getOption("_dns_redirect").subsection;
	const mode = dns.getOption("enabled");
	assert.equal(mode.default, "auto");
	assert.deepEqual(mode.keylist, ["auto", "1", "0"]);
	rows.set("management_dns", { ".name": "management_dns", ".type": "dns_redirect" });
	mode.isActive = () => true;
	mode.isValid = () => true;
	mode.formvalue = () => "0";
	await mode.parse("management_dns");
	assert.equal(rows.get("management_dns")?.enabled, "0");
	mode.formvalue = () => "auto";
	await mode.parse("management_dns");
	assert.equal(rows.get("management_dns")?.enabled, undefined);
	const rules = root.getOption("_dns_redirect_rule").subsection;
	const domain = rules.getOption("domain");
	for (const name of ["rms.example.invalid", "RMS.Example.invalid.", "a-b.example"])
		assert.equal(domain.validate("x", name), true);
	for (const name of ["", "*.example", "-a.example", "a..example", "example..", `${"a".repeat(64)}.example`])
		assert.notEqual(domain.validate("x", name), true);
});

beforeEach(() => {
	rows = new Map();
	transports = 0;
	notifications.length = 0;
	L.hasViewPermission = () => true;
	for (const [id, kind, values] of [
		["acs", "acs", {}],
		["t1", "template", { name: "Home" }],
		["t2", "template", { name: "Guest" }],
		["w1", "wifi", { template: "t1", ssid: "Home WiFi", radio: "2g" }],
		["w2", "wifi", { template: "t2", ssid: "Guest WiFi", radio: "5g" }],
		["n1", "network", { template: "t1", name: "Internet", vlan: "100", service_list: ["INTERNET"], ssid: ["w1"] }],
	] as const)
		rows.set(id, { ".name": id, ".type": kind, ...values });
});

function editor(check: (candidate: string) => Promise<void> = async () => {}) {
	const draft = createDraft(false, L.uci, check);
	const map = draft.map;
	const root = map.section(L.form.NamedSection, draft.root, "_fttr_workspace");
	addServices(root);
	const grids = root.children.flatMap((option: any) => (option.subsection ? [option.subsection] : []));
	return { draft, map, root, grids, data: configData(map) };
}
function modal(grid: any, id: string) {
	const map = grid.map instanceof L.form.JSONMap ? new L.form.JSONMap({}) : new L.form.Map("fttr");
	map.data = grid.map.data;
	map.findElement = () => null;
	const section = map.section(L.form.NamedSection, id, grid.sectiontype);
	grid.cloneOptions(grid, section);
	grid.addModalOptions(section, id);
	return section;
}
function headlessSave(map: any) {
	map.checkDepends = () => {};
	map.parse = async () => {};
	map.load = async () => {};
	map.renderContents = async () => {};
}

test("all service grids are siblings; their item modals have no nested sections", () => {
	const { grids } = editor();
	assert.deepEqual(
		grids.map((grid: any) => grid.sectiontype),
		["template", "wifi", "network"],
	);
	for (const grid of grids) {
		assert.ok(grid instanceof L.form.GridSection);
		assert.ok(grid.children.every((option: any) => !option.subsection));
	}
});

test("the template workspace switches templates and toggles ports without staging", async () => {
	const { map, root, draft, data } = editor();
	map.save = () => {
		throw new Error("workspace interactions must not trigger map.save()");
	};
	const widget = root.getOption("_template_workspace").renderWidget(draft.root, 0, null) as TestNode;
	assert.match(widget.text, /Home WiFi/);
	assert.doesNotMatch(widget.text, /Guest WiFi/);

	const lan1 = buttons(widget).find((item) => item.attributes["data-port"] === "lan1")!;
	assert.ok(lan1);
	await lan1.handlers.click();
	assert.deepEqual(data.get("fttr", "n1", "port"), ["lan1"]);
	assert.equal(transports, 0);

	const t2Button = buttons(widget).find((item) => item.attributes["data-template-id"] === "t2")!;
	assert.ok(t2Button);
	await t2Button.handlers.click();
	assert.match(widget.text, /Guest WiFi/);
	assert.doesNotMatch(widget.text, /Home WiFi/);
	assert.equal(transports, 0);
});

test("the devices workspace switches groups and moves devices without staging", async () => {
	const { map, root, draft, data } = editor();
	data.add("fttr", "group", "g1");
	data.set("fttr", "g1", "name", "Home");
	data.set("fttr", "g1", "template", "t1");
	data.add("fttr", "group", "g2");
	data.set("fttr", "g2", "name", "Office");
	data.set("fttr", "g2", "template", "t2");
	data.add("fttr", "device", "d1");
	data.set("fttr", "d1", "optical_sn", "H3CT1234ABCD");
	data.set("fttr", "d1", "group", "g1");
	addDevices(root, [], { onus: [], operations: { onu_pinning: false } } as Parameters<typeof addDevices>[2]);
	map.save = () => {
		throw new Error("workspace interactions must not trigger map.save()");
	};
	const widget = root.getOption("_devices_workspace").renderWidget(draft.root, 0, null) as TestNode;
	assert.match(widget.text, /H3CT1234ABCD/);

	const g2Button = buttons(widget).find((item) => item.attributes["data-group-id"] === "g2")!;
	assert.ok(g2Button);
	await g2Button.handlers.click();
	assert.doesNotMatch(widget.text, /H3CT1234ABCD/);

	const allButton = buttons(widget).find((item) => item.attributes["data-group-id"] === "__all__")!;
	assert.ok(allButton);
	await allButton.handlers.click();
	assert.match(widget.text, /H3CT1234ABCD/);
	assert.equal(transports, 0);
});

test("missing settings stay absent until explicitly added to the draft", async () => {
	const { map, root, draft, data } = editor();
	headlessSave(map);
	const { id, section } = settingsSection(root, "templates", "provisioning", "Provisioning");
	section.parse = () => {
		throw new Error("must not parse a missing section");
	};
	const option = root.getOption("_provisioning");
	await option.parse(draft.root);
	assert.equal(data.get("fttr", id), undefined);
	const widget = option.renderWidget(draft.root, 0, null) as TestNode;
	await widget.handlers.click();
	assert.equal(data.sections("fttr", "provisioning").length, 1);
	assert.equal(rows.has(id), false);
	assert.equal(transports, 0);
});

function nativeUciFixture() {
	const packages: Record<string, Record<string, Row>> = {
		fttr: Object.fromEntries(
			[...rows].map(([id, row], index) => [id, { ".anonymous": false, ".index": index, ...row }]),
		),
		network: { lan: { ".anonymous": false, ".index": 0, ".name": "lan", ".type": "interface", proto: "static" } },
	};
	const writes: string[] = [];
	let rejectSection = "";
	const rpc = {
		declare:
			({ method }: { method: string }) =>
			async (pkg: string, id: string, values: Row) => {
				if (method === "get") return structuredClone(packages[pkg]);
				writes.push(`${method}:${pkg}:${id}`);
				if (id === rejectSection) throw new Error("simulated ubus failure");
				if (method === "set") Object.assign(packages[pkg]![id]!, structuredClone(values));
				else throw new Error(`Unexpected RPC ${method}`);
			},
	};
	const Uci = new Function("baseclass", "rpc", "L", uciSource)(baseclass, rpc, L);
	const globalUci = new Uci();
	const old = L.uci;
	L.uci = globalUci;
	let transport: ReturnType<typeof isolatedUci>;
	try {
		transport = isolatedUci();
	} finally {
		L.uci = old;
	}
	return {
		packages,
		writes,
		transport,
		globalUci,
		reject: (id: string) => {
			rejectSection = id;
		},
	};
}

test("native UCI saves the checked order, list and scalar data without flushing other local caches", async () => {
	const { writes, transport, globalUci, packages } = nativeUciFixture();
	await globalUci.load("network");
	globalUci.set("network", "lan", "proto", "dhcp");
	await transport.load("fttr");
	let candidate: any[] = [];
	const draft = createDraft(false, transport, async (text) => {
		candidate = JSON.parse(text);
	});
	const data = configData(draft.map);
	data.set("fttr", "n1", "service_list", ["OTHER", "INTERNET"]);
	data.set("fttr", "n1", "priority", "0");
	await draft.check();
	assert.deepEqual(
		candidate.map((row) => row.name),
		["acs", "t1", "t2", "w1", "w2", "n1"],
	);
	assert.deepEqual(candidate.at(-1)?.options.service_list, ["OTHER", "INTERNET"]);
	assert.equal(candidate.at(-1)?.options.priority, "0");
	assert.deepEqual(writes, []);
	await draft.stage();
	assert.deepEqual(writes, ["set:fttr:n1"]);
	assert.equal(packages.network.lan.proto, "static");
});

test("native transport writes nothing on rejection or a stale baseline; partial RPC failure blocks retry", async () => {
	const { writes, transport, packages, reject } = nativeUciFixture();
	await transport.load("fttr");
	let valid = false;
	const draft = createDraft(false, transport, async () => {
		if (!valid) throw new Error("candidate rejected");
	});
	const data = configData(draft.map);
	data.set("fttr", "n1", "vlan", "101");
	data.set("fttr", "w1", "ssid", "Updated");
	await assert.rejects(draft.stage(), /candidate rejected/);
	valid = true;
	packages.fttr.t2.name = "Other editor";
	await assert.rejects(draft.stage(), /changed since/);
	assert.deepEqual(writes, []);
	packages.fttr.t2.name = "Guest";
	reject("n1");
	await assert.rejects(draft.stage(), /could not confirm/);
	assert.equal(packages.fttr.w1.ssid, "Updated");
	assert.equal(packages.fttr.n1.vlan, "100");
	const attempted = writes.length;
	await assert.rejects(draft.stage(), /cannot be saved/);
	assert.equal(writes.length, attempted);
});

test("required references offer real choices only and reject missing targets", () => {
	const map = new L.form.Map("fttr");
	const section = map.section(L.form.NamedSection, "n1", "network");
	const required = reference(section, "template", "Template", "template");
	const widget = required.renderWidget("n1", 0, null);
	assert.deepEqual(widget.choices, { t1: "Home", t2: "Guest" });
	assert.equal(widget.options.optional, false);
	assert.equal(required.rmempty, false);
	assert.equal(required.validate("n1", "t1"), true);
	assert.notEqual(required.validate("n1", ""), true);
	assert.notEqual(required.validate("n1", "deleted-template"), true);
	rows.delete("t1");
	rows.delete("t2");
	assert.deepEqual(required.renderWidget("n1", 0, null).choices, {});
	const optional = reference(section, "optional_template", "Template", "template", true);
	assert.deepEqual(optional.renderWidget("n1", 0, null).choices, { "": "None" });
	assert.equal(optional.validate("n1", ""), true);
});

test("native add/cancel isolates new items and initializes their workspace owner", async () => {
	const { map, grids, data } = editor();
	const globalBefore = structuredClone([...rows]);
	for (const grid of grids) {
		const original = structuredClone(data.sections("fttr"));
		grid.getPreviousModalMap = () => null;
		grid.renderMoreOptionsModal = async (id: string) => {
			modal(grid, id);
		};
		await grid.handleAdd(null);
		const id = map.addedSection;
		assert.ok(data.get("fttr", id));
		if (grid.sectiontype !== "template") assert.equal(data.get("fttr", id, "template"), "t1");
		assert.match(id, new RegExp(`^fttr_${grid.sectiontype}_[0-9]+$`));
		await grid.handleModalCancel(null, null, false);
		assert.deepEqual(data.sections("fttr"), original);
		assert.equal(map.addedSection, undefined);
		await grid.handleModalCancel(null, null, false);
		assert.deepEqual(data.sections("fttr"), original);
	}
	assert.deepEqual([...rows], globalBefore);
	assert.equal(transports, 0);
});

test("cloned modal options use their own template value, with safe empty choices", () => {
	const { grids, data } = editor();
	const grid = grids.find((item: any) => item.sectiontype === "network");
	const section = modal(grid, "n1");
	const ssids = section.getOption("ssid");
	section.getOption("template").formvalue = () => "t2";
	const widget = ssids.renderWidget("n1", 0, []);
	assert.deepEqual(widget.choices, { w2: "Guest WiFi" });
	assert.notEqual(ssids.validate("n1", ["w1"]), true);
	assert.equal(ssids.validate("n1", ["w2"]), true);
	data.remove("fttr", "w2");
	assert.deepEqual(ssids.renderWidget("n1", 0, []).choices, {});
	assert.equal(ssids.validate("n1", []), true);
});

test("changing a template clears the widget without mutating UCI before confirmation", () => {
	const { grids } = editor();
	const section = modal(
		grids.find((item: any) => item.sectiontype === "network"),
		"n1",
	);
	const ssids = section.getOption("ssid");
	const widget = ssids.renderWidget("n1", 0, ["w1"]);
	ssids.getUIElement = () => widget;
	section.getOption("template").onchange(null, "n1", "t2");
	assert.deepEqual(widget.value, []);
	assert.deepEqual(widget.choices, { w2: "Guest WiFi" });
	assert.deepEqual(rows.get("n1")!.ssid, ["w1"]);
	assert.equal(rows.get("n1")!.template, "t1");
});

test("field validation blocks moving a bound SSID and invalid service labels", () => {
	const { grids } = editor();
	const wifi = modal(
		grids.find((item: any) => item.sectiontype === "wifi"),
		"w1",
	);
	assert.notEqual(wifi.getOption("template").validate("w1", "t2"), true);
	assert.equal(wifi.getOption("template").validate("w1", "t1"), true);
	const network = modal(
		grids.find((item: any) => item.sectiontype === "network"),
		"n1",
	);
	assert.notEqual(network.getOption("service_list").validate("n1", ["TR069"]), true);
	assert.notEqual(network.getOption("template").validate("n1", ""), true);
});

test("native Wi-Fi checkboxes preserve untouched empty flags and aliases, and write explicit changes", async () => {
	const { grids, data } = editor();
	data.set("fttr", "w1", "enabled", "");
	data.set("fttr", "w1", "broadcast", "false");
	data.set("fttr", "w1", "key", "test-only-key");
	const wifi = modal(grids[1], "w1");
	const enabled = wifi.getOption("enabled");
	const broadcast = wifi.getOption("broadcast");
	const key = wifi.getOption("key");
	for (const option of [enabled, broadcast]) {
		await option.load("w1");
		option.isActive = () => true;
		option.isValid = () => true;
	}
	const enabledWidget = enabled.renderWidget("w1", 0, "");
	const broadcastWidget = broadcast.renderWidget("w1", 0, "false");
	assert.ok(enabled instanceof L.form.Flag);
	assert.ok(broadcast instanceof L.form.Flag);
	assert.equal(enabledWidget.attributes.value, "");
	assert.equal(broadcastWidget.attributes.value, "0");
	enabled.formvalue = () => "0";
	broadcast.formvalue = () => "0";
	key.isActive = () => false;
	await enabled.parse("w1");
	await broadcast.parse("w1");
	await key.parse("w1");
	assert.equal(data.get("fttr", "w1", "enabled"), "");
	assert.equal(data.get("fttr", "w1", "broadcast"), "false");
	assert.equal(data.get("fttr", "w1", "key"), "test-only-key");
	enabledWidget.handlers.change();
	enabled.formvalue = () => "1";
	await enabled.parse("w1");
	assert.equal(data.get("fttr", "w1", "enabled"), "1");
	broadcastWidget.handlers.change();
	broadcast.formvalue = () => "1";
	await broadcast.parse("w1");
	assert.equal(data.get("fttr", "w1", "broadcast"), "1");
	assert.equal(transports, 0);
});

test("Wi-Fi checkboxes preserve missing and true values until changed, including after reopening", async () => {
	const { grids, data } = editor();
	data.set("fttr", "w1", "broadcast", "true");
	const wifi = modal(grids[1], "w1");
	const enabled = wifi.getOption("enabled");
	const broadcast = wifi.getOption("broadcast");
	for (const option of [enabled, broadcast]) {
		await option.load("w1");
		option.isActive = () => true;
		option.isValid = () => true;
		option.formvalue = () => "1";
	}
	const enabledWidget = enabled.renderWidget("w1", 0, null);
	const broadcastWidget = broadcast.renderWidget("w1", 0, "true");
	assert.equal(enabledWidget.attributes.value, "1");
	assert.equal(broadcastWidget.attributes.value, "1");
	await enabled.parse("w1");
	await broadcast.parse("w1");
	assert.equal(data.get("fttr", "w1", "enabled"), null);
	assert.equal(data.get("fttr", "w1", "broadcast"), "true");
	// Closing without parsing and reopening must discard the previous interaction.
	broadcastWidget.handlers.change();
	broadcast.renderWidget("w1", 0, "true");
	await broadcast.parse("w1");
	assert.equal(data.get("fttr", "w1", "broadcast"), "true");
	enabledWidget.handlers.change();
	enabled.formvalue = () => "0";
	await enabled.parse("w1");
	assert.equal(data.get("fttr", "w1", "enabled"), "0");
});

test("native row removal stays in the draft; only page Save validates and transports it", async () => {
	let accepted = false;
	const { draft, map, grids, data } = editor(async (candidate) => {
		const network = JSON.parse(candidate).find((row: Row) => row.name === "n1");
		if (!accepted) throw new Error("n1.service_list is invalid");
		assert.equal(network.options.name, "Edited");
	});
	headlessSave(map);
	const nativeSave = map.save;
	await assert.rejects(saveConfiguration(map, draft.stage), /n1.service_list/);
	assert.equal(transports, 0);
	assert.equal(map.save, nativeSave);
	assert.equal(notifications.length, 1);
	data.add("fttr", "network", "n2");
	await grids.find((item: any) => item.sectiontype === "network").handleRemove("n2", null);
	assert.equal(data.get("fttr", "n2"), undefined);
	assert.equal(transports, 0);
	map.parse = async () => {
		data.set("fttr", "n1", "name", "Edited");
	};
	accepted = true;
	await saveConfiguration(map, draft.stage);
	assert.equal(transports, 1);
	assert.equal(rows.get("n1")?.name, "Edited");
});

test("invalid modal confirmation cannot partially write other fields before cancellation", async () => {
	const { grids, data } = editor();
	const grid = grids.find((item: any) => item.sectiontype === "network");
	const section = modal(grid, "n1");
	const values: Row = { ...rows.get("n1"), name: "Edited", service_list: [] };
	const invalid: string[] = [];
	for (const option of section.children) {
		option.isActive = () => true;
		const widget = new NativeElement();
		widget.getValue = () => values[option.option] ?? option.default;
		widget.vfunc = () => {
			widget.validState = option.getValidator("n1")(widget.getValue()) === true;
		};
		widget.setInvalid = () => invalid.push(option.option);
		option.getUIElement = () => widget;
	}
	section.map.checkDepends = () => {};
	section.map.load = async () => {};
	section.map.renderContents = async () => {};
	const before = structuredClone([...rows]);
	const beforeDraft = structuredClone(data.sections("fttr"));
	await assert.rejects(section.map.save(null, true), /Correct the invalid fields/);
	assert.deepEqual([...rows], before);
	assert.deepEqual(data.sections("fttr"), beforeDraft);
	assert.deepEqual(invalid, ["service_list"]);
	assert.equal(transports, 0);
	grid.getPreviousModalMap = () => null;
	await grid.handleModalCancel(null, null, false);
	assert.deepEqual([...rows], before);
	values.service_list = ["INTERNET"];
	await section.map.save(null, true);
	assert.equal(data.get("fttr", "n1", "name"), "Edited");
	assert.deepEqual([...rows], before);
	assert.equal(transports, 0);
	// Native triggerValidation returns false for an unchanged, valid field.
	assert.equal(section.getOption("name").triggerValidation("n1"), false);
	assert.equal(section.getOption("name").isValid("n1"), true);
	await section.map.save(null, true);
	assert.equal(transports, 0);
});

function buttons(node: TestNode): TestNode[] {
	return [
		...(node.tag === "button" ? [node] : []),
		...node.children.flatMap((child) => (child instanceof TestNode ? buttons(child) : [])),
	];
}
function currentDialog(): TestNode {
	return (notifications.at(-1) as any[])[1];
}
async function click(text: string): Promise<void> {
	const button = buttons(currentDialog()).find((item) => item.text === text)!;
	assert.ok(button, `Missing button: ${text}`);
	await button.handlers.click({ currentTarget: button });
}

test("recovery routes the broken group reference to the exact device editor", async () => {
	rows.set("d1", { ".name": "d1", ".type": "device", optical_sn: "TEST-ONU", group: "sg631_probe_group" });
	const { map, root } = editor();
	root.tab("devices", "Devices");
	const device = root.taboption("devices", L.form.SectionValue, "_devices", L.form.GridSection, "device").subsection;
	let edited: string | undefined;
	device.renderMoreOptionsModal = async (id: string) => {
		edited = id;
	};
	const before = structuredClone([...rows]);
	openRecovery(root, "unknown group: sg631_probe_group");
	assert.match(currentDialog().text, /sg631_probe_group/);
	await click("Edit to repair");
	assert.equal(edited, "d1");
	assert.deepEqual([...rows], before);
	assert.equal(map.addedSection, undefined);
});

test("recovery cleanup confirms the target then uses native removal for that row only", async () => {
	rows.get("n1")!.service_list = [];
	const { map, root, data } = editor();
	headlessSave(map);
	const others = structuredClone(data.sections("fttr").filter((row) => row[".name"] !== "n1"));
	openRecovery(root);
	await click("Delete this configuration");
	assert.ok(rows.has("n1"));
	await click("Delete this configuration");
	assert.equal(data.get("fttr", "n1"), undefined);
	assert.ok(rows.has("n1"));
	assert.deepEqual(data.sections("fttr"), others);
	assert.equal(transports, 0);
	assert.match(currentDialog().text, /No repair suggestions were found/);
});

test("read-only users can inspect recovery but cannot edit or delete", async () => {
	rows.get("n1")!.service_list = [];
	const { root } = editor();
	L.hasViewPermission = () => false;
	const before = structuredClone([...rows]);
	openRecovery(root);
	const actions = buttons(currentDialog()).filter((button) =>
		["Edit to repair", "Delete this configuration"].includes(button.text),
	);
	assert.equal(actions.length, 2);
	assert.ok(actions.every((button) => button.disabled));
	await click("Edit to repair");
	assert.deepEqual([...rows], before);
	assert.equal(transports, 0);
});

test("device editor modal configures general, cwmp, advanced, and auth tabs", () => {
	const map = new L.form.Map("fttr");
	const root = map.section(L.form.NamedSection, "main", "main");
	rows.set("g1", { ".name": "g1", ".type": "group", name: "Household", template: "t1" });
	addDevices(root, [], { onus: [] } as any);
	const deviceGrid = root.children.find((opt: any) => opt.subsection?.sectiontype === "device").subsection;
	assert.ok(deviceGrid instanceof L.form.GridSection);
	assert.deepEqual(
		deviceGrid.tabs.map((t: any) => t.name),
		["general", "cwmp", "advanced", "auth"],
	);

	const general = deviceGrid.children.filter((opt: any) => opt.tab === "general").map((opt: any) => opt.option);
	const cwmp = deviceGrid.children.filter((opt: any) => opt.tab === "cwmp").map((opt: any) => opt.option);
	const advanced = deviceGrid.children.filter((opt: any) => opt.tab === "advanced").map((opt: any) => opt.option);

	assert.ok(general.includes("optical_sn"));
	assert.ok(general.includes("omci_adapter"));
	assert.ok(general.includes("bootstrap_adapter"));
	assert.ok(general.includes("provisioning_adapter"));
	const adapterOptions = deviceGrid.children.filter((opt: any) =>
		["omci_adapter", "bootstrap_adapter", "provisioning_adapter"].includes(opt.option),
	);
	assert.deepEqual(
		adapterOptions.map((option: any) => option.title),
		["OMCI adapter", "ACS bootstrap", "Business provisioning"],
	);
	assert.ok(adapterOptions.every((option: any) => !/^[ABC] ·/.test(option.title)));
	assert.ok(general.includes("group"));
	assert.equal(deviceGrid.getOption("group").renderWidget("d1", 0, "g1").choices.g1, "Household · Home");
	assert.ok(general.includes("onu_id"));
	assert.ok(general.includes("_pin_current"));

	assert.ok(cwmp.includes("connection_request"));
	assert.ok(!cwmp.includes("connection_request_defaults"));
	assert.ok(cwmp.includes("connection_request_username"));
	assert.ok(cwmp.includes("connection_request_password"));
	assert.ok(cwmp.includes("connection_request_port"));
	assert.ok(cwmp.includes("connection_request_mac"));

	assert.ok(advanced.includes("wifi_cleanup"));
});

test("device editor updates connection_request_mac choices when optical_sn changes", () => {
	const map = new L.form.Map("fttr");
	const root = map.section(L.form.NamedSection, "main", "main");
	rows.set("d1", { ".name": "d1", ".type": "device", optical_sn: "ZTEGD969E937" });
	const hostHints = {
		hosts: {
			"78:26:a6:64:96:f2": { ipaddrs: ["192.168.46.128"] },
			"74:ad:cb:3b:a2:1d": { name: "HL202-DU-C.lan", ipaddrs: ["192.168.46.120"] },
		},
	};
	const macHintsBySn = new Map([
		["ZTEGD969E937", [{ mac: "78:26:a6:64:96:f2", hostname: "" }]],
		["CIOT29D267A8", [{ mac: "74:ad:cb:3b:a2:1d", hostname: "" }]],
	]);
	addDevices(root, [], { onus: [] } as any, undefined, undefined, hostHints, macHintsBySn);
	const deviceGrid = root.children.find((opt: any) => opt.subsection?.sectiontype === "device").subsection;
	const local = modal(deviceGrid, "d1");

	const macOption = local.getOption("connection_request_mac");
	const macWidget = macOption.renderWidget("d1", 0, "");
	macOption.getUIElement = () => macWidget;
	assert.equal(macWidget.choices[""], "Automatic");
	assert.equal(macWidget.choices["78:26:a6:64:96:f2"], "78:26:a6:64:96:f2 (192.168.46.128)");

	local.getOption("optical_sn").onchange({}, "d1", "CIOT29D267A8");
	assert.deepEqual(macWidget.value, []);
	assert.equal(macWidget.choices[""], "Automatic");
	assert.equal(macWidget.choices["74:ad:cb:3b:a2:1d"], "74:ad:cb:3b:a2:1d (HL202-DU-C · 192.168.46.120)");
	assert.equal(macWidget.choices["78:26:a6:64:96:f2"], undefined);
});

test("global form and cloned device auth modal validate and save one PLOAM representation", async () => {
	const map = new L.form.Map("fttr");
	const root = map.section(L.form.NamedSection, "acs", "acs");
	addDevices(root, [], { onus: [] } as Parameters<typeof addDevices>[2]);
	addAuth(root);
	const global = root.children.find((option: Row) => option.option === "_omci_auth").subsection;
	const devices = root.children.find((option: Row) => option.subsection?.sectiontype === "device").subsection;
	const local = modal(devices, "d1");
	assert.equal(global.getOption("auth_mode").default, "disabled");
	assert.equal(local.getOption("auth_mode").default, "inherit");

	for (const [id, section, mode] of [
		["omci_auth_global", global, "ploam_password"],
		["d1", local, "sn_ploam_password"],
	] as const) {
		rows.set(id, { ".name": id, ".type": section.sectiontype, auth_ploam_password: "test " });
		section.map.findElement = () => null;
		const selected = section.getOption("auth_mode");
		assert.ok(selected.keylist.includes(mode));
		const values: Row = { auth_mode: mode, auth_ploam_password: "test ", auth_ploam_password_hex: "" };
		for (const option of section.children) {
			option.isActive = () => option.option in values;
			const widget = new NativeElement();
			widget.getValue = () => values[option.option];
			widget.vfunc = () => {
				widget.validState = option.getValidator(id)(widget.getValue()) === true;
			};
			widget.setInvalid = () => {};
			option.getUIElement = () => widget;
		}
		const validate = () => {
			selected.triggerValidation(id);
			return selected.isValid(id);
		};
		assert.ok(validate());
		values.auth_ploam_password_hex = "a0000102030405060708";
		assert.equal(validate(), false);
		values.auth_ploam_password = "";
		assert.ok(validate());
		for (const key of Object.keys(values)) await section.getOption(key).parse(id);
		assert.equal(rows.get(id)?.auth_mode, mode);
		assert.equal(rows.get(id)?.auth_ploam_password_hex, values.auth_ploam_password_hex);
		assert.equal(rows.get(id)?.auth_ploam_password, undefined);
	}
	assert.equal(rows.get("omci_auth_global")?.schema_version, "1");
});

test("device editor presents adapter functions and recommends selections from capabilities", () => {
	const map = new L.form.Map("fttr");
	map.findElement = () => null;
	const root = map.section(L.form.NamedSection, "main", "main");
	const capabilities: any = {
		schema_version: 1,
		version: "0.1.0",
		features: { acs: true, mqtt: true, "device-hl202": true, "device-hwtc": true },
		functions: { optical: true, omci_mib: true, mqtt_telemetry: true, hl202_management: true, cwmp: true },
		pages: {
			status: true,
			config: true,
			sync: true,
			hl202: true,
			hardware: true,
			npu: true,
			calibration: true,
			about: true,
		},
		adapters: {
			omci: [
				{ id: "auto", name: "Auto" },
				{ id: "hl202", name: "H3C HL202" },
				{ id: "hwtc", name: "Huawei HWTC" },
				{ id: "star", name: "STAR SG631" },
				{ id: "generic", name: "Generic G.988 Bridge" },
			],
			bootstrap: [
				{ id: "none", name: "None" },
				{ id: "manual-acs", name: "Manual ACS" },
			],
			provisioning: [
				{ id: "none", name: "None" },
				{ id: "hl202-mqtt", name: "HL202 MQTT" },
				{ id: "hwtc-hw", name: "HWTC ACS" },
			],
		},
	};
	const connected = [
		{ serial_number: "H3CT12345678", model: "HL202-DU-C", vendor: "H3CT", state: "o5_operation", onu_id: 0 },
		{ serial_number: "STAR12345678", model: "SG631Z-C", vendor: "STAR", state: "o5_operation", onu_id: 1 },
		{ serial_number: "HWTC12345678", model: "K155", vendor: "HWTC", state: "o5_operation", onu_id: 2 },
	];
	addDevices(root, connected, { onus: [] } as any, undefined, capabilities);
	const deviceGrid = root.children.find((opt: any) => opt.subsection?.sectiontype === "device").subsection;
	assert.ok(
		["omci_adapter", "bootstrap_adapter", "provisioning_adapter"].every((name) =>
			deviceGrid.children.some((option: any) => option.option === name),
		),
	);
	const choices = (name: string): string[] =>
		deviceGrid.children.find((option: any) => option.option === name).keylist;
	assert.deepEqual(choices("omci_adapter"), ["auto", "hl202", "hwtc", "star", "generic"]);
	assert.deepEqual(choices("bootstrap_adapter"), ["none", "manual-acs"]);
	assert.deepEqual(choices("provisioning_adapter"), ["none", "hl202-mqtt", "hwtc-hw"]);

	const existing = {
		".name": "dev1",
		".type": "device",
		omci_adapter: "generic",
		bootstrap_adapter: "manual-acs",
		provisioning_adapter: "none",
	};
	rows.set("dev1", { ...existing });
	const local = modal(deviceGrid, "dev1");
	const serialOpt = local.getOption("optical_sn");
	serialOpt.write("dev1", "H3CT12345678");
	assert.deepEqual(rows.get("dev1"), { ...existing, optical_sn: "H3CT12345678" });
	const recommendation = local.getOption("_recommend_adapters");
	for (const [sn, expected] of [
		["H3CT12345678", ["auto", "none", "hl202-mqtt"]],
		["STAR12345678", ["auto", "none", "none"]],
		["HWTC12345678", ["auto", "manual-acs", "hwtc-hw"]],
	] as const) {
		serialOpt.formvalue = () => sn;
		const applied: string[] = [];
		for (const key of ["omci_adapter", "bootstrap_adapter", "provisioning_adapter"])
			local.getOption(key).getUIElement = () => ({ setValue: (value: string) => applied.push(value) });
		recommendation.onclick.call(recommendation, null, "dev1");
		assert.deepEqual(applied, expected);
		assert.deepEqual(rows.get("dev1"), { ...existing, optical_sn: "H3CT12345678" });
	}

	// Bootstrap and business transport are independently configurable.
	const bootstrap = deviceGrid.children.find((opt: any) => opt.option === "bootstrap_adapter");
	for (const bootstrapId of choices("bootstrap_adapter")) {
		for (const provisioningId of choices("provisioning_adapter")) {
			rows.get("dev1")!.bootstrap_adapter = bootstrapId;
			rows.get("dev1")!.provisioning_adapter = provisioningId;
			assert.equal(bootstrap.validate("dev1"), true, `${bootstrapId} + ${provisioningId}`);
		}
	}
});

test("device adapter validation uses modal selections, not persisted UCI values", async () => {
	const capabilities: any = {
		schema_version: 1,
		version: "0.1.0",
		features: {},
		functions: {},
		pages: { config: true },
		adapters: {
			omci: [
				{ id: "generic", name: "Generic G.988 Bridge" },
				{ id: "hl202", name: "H3C HL202" },
			],
			bootstrap: [
				{ id: "none", name: "No ACS bootstrap" },
				{ id: "manual-acs", name: "Manual ACS" },
			],
			provisioning: [
				{ id: "none", name: "No business provisioning" },
				{ id: "hl202-mqtt", name: "HL202 MQTT" },
			],
		},
	};
	const map = new L.form.Map("fttr");
	map.findElement = () => null;
	const root = map.section(L.form.NamedSection, "main", "main");
	addDevices(root, [], { onus: [] } as any, undefined, capabilities);
	const grid = root.children.find((opt: any) => opt.subsection?.sectiontype === "device").subsection;

	// A device configured before these options existed has no adapter values in UCI.
	rows.set("dev1", { ".name": "dev1", ".type": "device", optical_sn: "H3CT12345678" });
	const section = modal(grid, "dev1");
	const names = ["omci_adapter", "bootstrap_adapter", "provisioning_adapter"];
	const picks: Row = {
		omci_adapter: "hl202",
		bootstrap_adapter: "manual-acs",
		provisioning_adapter: "hl202-mqtt",
	};
	for (const option of section.children) {
		const active = names.includes(option.option);
		option.isActive = () => active;
		if (!active) continue;
		const widget = new NativeElement();
		widget.getValue = () => picks[option.option];
		widget.vfunc = () => {
			widget.validState = option.getValidator("dev1")(widget.getValue()) === true;
		};
		option.getUIElement = () => widget;
	}
	section.map.checkDepends = () => {};
	section.map.load = async () => {};
	section.map.renderContents = async () => {};

	// Valid modal picks must save even though UCI has no adapter values at all.
	await assert.doesNotReject(section.map.save(null, true));
	assert.equal(transports, 1);

	const [omci, bootstrap, provisioning] = names.map((name) => section.getOption(name));
	assert.equal(omci.getValidator("dev1")("retired"), "Selected OMCI adapter is unavailable in this build.");
	assert.equal(bootstrap.getValidator("dev1")("retired"), "Selected ACS bootstrap is unavailable in this build.");
	assert.equal(
		provisioning.getValidator("dev1")("retired"),
		"Selected business provisioning option is unavailable in this build.",
	);
	assert.equal(bootstrap.validate("dev1"), true);

	// An unavailable adapter blocks only its own field, never leaking the OMCI message.
	picks.provisioning_adapter = "retired";
	for (const option of [omci, bootstrap, provisioning]) option.triggerValidation("dev1");
	assert.equal(omci.isValid("dev1"), true);
	assert.equal(bootstrap.isValid("dev1"), true);
	assert.equal(provisioning.isValid("dev1"), false);
});

test("GSPON symmetric discovery is capability-gated and saves a startup UCI override", async () => {
	const key = "gspon_symmetric_discovery_enabled";
	const basic = (platform_id: string, gspon_symmetric_discovery?: boolean) => {
		const map = new L.form.Map("fttr");
		const root = map.section(L.form.NamedSection, "acs", "acs");
		addBasic(root, "Basic", { platform_id, onus: [], operations: { gspon_symmetric_discovery } } as Parameters<
			typeof addBasic
		>[2]);
		return root;
	};
	assert.ok(!basic("h3c-hm2004-du").getOption(key));
	assert.ok(!basic("tianyi-tyfza1", false).getOption(key));
	assert.ok(!basic("fiberhome-an4475-g2").getOption(key));
	const flag = basic("fiberhome-an4475-g2", true).getOption(key);
	assert.equal(flag.cfgvalue("acs"), "1");
	flag.isActive = () => true;
	flag.isValid = () => true;
	flag.formvalue = () => "0";
	await flag.parse("acs");
	assert.equal(rows.get("pon_discovery")?.[key], "0");
	assert.equal(flag.cfgvalue("acs"), "0");
	flag.formvalue = () => "1";
	await flag.parse("acs");
	assert.equal(rows.get("pon_discovery")?.[key], undefined);
	assert.equal(flag.cfgvalue("acs"), "1");
});

test("basic settings omit runtime defaults and retain overrides", async () => {
	const map = new L.form.Map("fttr");
	const root = map.section(L.form.NamedSection, "acs", "acs");
	addBasic(root, "Basic", {
		platform_id: "h3c-hm2004-du",
		onus: [],
	} as Parameters<typeof addBasic>[2]);
	const acs = root.getOption("_acs").subsection;
	const policy = root.getOption("_provisioning").subsection;
	rows.set("provisioning", { ".name": "provisioning", ".type": "provisioning" });
	rows.set("downstream", { ".name": "downstream", ".type": "downstream", bridge: "br-custom", bridge_ports: "8" });

	const parse = async (option: LuCI.form.AbstractValue, id: string, value: string | string[], active = true) => {
		option.isActive = () => active;
		option.isValid = () => true;
		option.formvalue = () => value;
		await option.parse(id);
	};
	const port = acs.getOption("port");
	await parse(port, "acs", uciDefaults.acs.port);
	assert.equal(rows.get("acs")?.port, undefined);
	await parse(port, "acs", "8754");
	assert.equal(rows.get("acs")?.port, "8754");
	await parse(port, "acs", uciDefaults.acs.port);
	assert.equal(rows.get("acs")?.port, undefined);
	await parse(acs.getOption("enabled"), "acs", "0");
	assert.equal(rows.get("acs")?.enabled, "0");
	await parse(acs.getOption("enabled"), "acs", uciDefaults.acs.enabled);
	assert.equal(rows.get("acs")?.enabled, undefined);

	await parse(root.getOption("_downstream_bridge"), "acs", uciDefaults.downstream.bridge);
	assert.equal(rows.get("downstream")?.bridge, undefined);
	assert.equal(rows.get("downstream")?.bridge_ports, "8");

	const trigger = policy.getOption("trigger");
	await parse(trigger, "provisioning", ["cwmp_boot"]);
	assert.deepEqual(rows.get("provisioning")?.trigger, ["cwmp_boot"]);
	await parse(trigger, "provisioning", [...uciDefaults.provisioning.trigger], false);
	assert.deepEqual(rows.get("provisioning")?.trigger, ["cwmp_boot"]);
	await parse(trigger, "provisioning", [...uciDefaults.provisioning.trigger].reverse());
	assert.equal(rows.get("provisioning")?.trigger, undefined);
	await parse(policy.getOption("interval_minutes"), "provisioning", uciPresets.provisioning.interval_minutes);
	assert.equal(rows.get("provisioning")?.interval_minutes, uciPresets.provisioning.interval_minutes);
});

test("network modal omits zero priority but stores the required VLAN preset", async () => {
	const { grids, data } = editor();
	const section = modal(grids[2], "n1");
	data.set("fttr", "n1", "priority", "4");
	for (const [name, value] of [
		["priority", uciDefaults.network.priority],
		["vlan", uciPresets.network.vlan],
	]) {
		const option = section.getOption(name);
		option.isActive = () => true;
		option.isValid = () => true;
		option.formvalue = () => value;
		await option.parse("n1");
	}
	assert.equal(data.get("fttr", "n1", "priority"), null);
	assert.equal(data.get("fttr", "n1", "vlan"), uciPresets.network.vlan);
});

test("acs_bridge config exposes wildcard vs exact CWMP path validation and FTTR-only device scope", () => {
	rows.set("provisioning", { ".name": "provisioning", ".type": "provisioning" });
	rows.set("acs_bridge", { ".name": "acs_bridge", ".type": "acs_bridge", enabled: "1", management_gateway: "0" });
	rows.set("dev_onu", { ".name": "dev_onu", ".type": "device", name: "Hallway ONU", optical_sn: "H3CT00000001" });
	rows.set("r_wild", {
		".name": "r_wild",
		".type": "acs_redirect",
		enabled: "1",
		scope: "both",
		target_ip: "10.20.30.0/24",
		target_port: "7547",
		path: "*",
		device: "dev_onu",
	});
	rows.set("r_exact", {
		".name": "r_exact",
		".type": "acs_redirect",
		enabled: "1",
		scope: "lan",
		target_ip: "198.51.100.1",
		target_port: "8080",
		path: "/tr069",
	});

	const map = new L.form.Map("fttr");
	map.findElement = () => null;
	const root = map.section(L.form.NamedSection, "acs", "acs");
	addBasic(
		root,
		"Basic",
		{ platform_id: "h3c", onus: [] } as any,
		{
			schema_version: 1,
			version: "test",
			features: { acs: true, "acs-bridge": true, mqtt: true, "mqtt-bridge": true },
		} as any,
	);

	const acsBridge = root.children.find((opt: any) => opt.option === "_acs_bridge")?.subsection;
	assert.ok(acsBridge);
	assert.ok(acsBridge.children.some((opt: any) => opt.option === "enabled"));
	assert.ok(acsBridge.children.some((opt: any) => opt.option === "management_gateway"));

	const grid = root.children.find((opt: any) => opt.option === "_acs_redirect")?.subsection;
	assert.ok(grid);
	const pathModePreview = grid.children.find((opt: any) => opt.option === "_path_mode_preview");
	assert.match(String(pathModePreview.textvalue("r_wild")), /Explicit wildcard/);
	assert.equal(pathModePreview.textvalue("r_exact"), "Exact path: /tr069");

	const devicePreview = grid.children.find((opt: any) => opt.option === "_device_preview");
	assert.equal(devicePreview.textvalue("r_wild"), "Hallway ONU (H3CT00000001)");
	assert.equal(devicePreview.textvalue("r_exact"), "All online FTTR ONUs (scope-filtered)");

	const targetOpt = grid.children.find((opt: any) => opt.option === "target_ip");
	assert.equal(targetOpt.validate("r_wild", "10.20.30.0/24"), true);
	assert.equal(targetOpt.validate("r_wild", "10.20.30.1"), true);
	assert.notEqual(targetOpt.validate("r_wild", "10.20.30.1/24"), true);

	const pathOpt = grid.children.find((opt: any) => opt.option === "path");
	assert.notEqual(pathOpt.validate("r_wild", ""), true);
	assert.equal(pathOpt.validate("r_wild", "*"), true);
	assert.equal(pathOpt.validate("r_wild", "/cwmp/custom"), true);
	assert.notEqual(pathOpt.validate("r_wild", "no-slash"), true);
	assert.notEqual(pathOpt.validate("r_wild", "/bad?query=1"), true);
	assert.notEqual(pathOpt.validate("r_wild", "/bad/../path"), true);
});

test("device add and configure flows preserve native LuCI modal save/cancel semantics", async () => {
	const draft = createDraft(false, L.uci, async () => {});
	const map = draft.map;
	const root = map.section(L.form.NamedSection, draft.root, "_fttr_workspace");
	const data = map.data as any;
	data.add("fttr", "group", "g1");
	data.set("fttr", "g1", "name", "Home");
	data.set("fttr", "g1", "template", "t1");

	const workspace = addDevices(
		root,
		[
			{
				serial_number: "H3CT00000001",
				model: "HL202-DU-C",
				vendor: "H3CT",
				state: "o5_operation",
				onu_id: 0,
			},
		],
		{ onus: [], operations: { onu_pinning: false } } as any,
	);

	const deviceGrid = root.children.find((opt: any) => opt.subsection?.sectiontype === "device").subsection;
	assert.ok(deviceGrid instanceof L.form.GridSection);
	deviceGrid.getPreviousModalMap = () => null;

	let addedId = "";
	const origRenderModal = deviceGrid.renderMoreOptionsModal;
	deviceGrid.renderMoreOptionsModal = async (id: string) => {
		addedId = id;
		deviceGrid.addModalOptions({ children: [], map: { parse: async () => {} } } as any, id);
	};

	// 1. Add device -> Save must keep the new section (isSaving === true must not be dropped).
	await deviceGrid.handleAdd(null);
	assert.ok(addedId);
	assert.ok(data.get("fttr", addedId));
	data.set("fttr", addedId, "optical_sn", "H3CT00000001");
	await deviceGrid.handleModalCancel(null, { type: "click" }, true);
	assert.ok(data.get("fttr", addedId), "saved device must not be deleted by wrapped handleModalCancel");
	assert.equal(map.addedSection, undefined);

	// 2. Add device -> Cancel must remove the new section natively.
	const firstSaved = addedId;
	addedId = "";
	await deviceGrid.handleAdd(null);
	assert.ok(addedId && addedId !== firstSaved);
	assert.ok(data.get("fttr", addedId));
	await deviceGrid.handleModalCancel(null, { type: "click" }, false);
	assert.equal(data.get("fttr", addedId), undefined, "cancelled device must be removed by native handleModalCancel");
	assert.equal(map.addedSection, undefined);

	// 3. Configure discovered device -> pre-fills SN and group, Save keeps it, Cancel deletes it.
	data.remove("fttr", firstSaved);
	addedId = "";
	workspace.openDevice("H3CT00000001");
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.ok(addedId);
	assert.equal(data.get("fttr", addedId, "optical_sn"), "H3CT00000001");
	assert.equal(data.get("fttr", addedId, "group"), "g1");
	await deviceGrid.handleModalCancel(null, { type: "click" }, false);
	assert.equal(data.get("fttr", addedId), undefined, "cancelled discovered device must be removed");

	deviceGrid.renderMoreOptionsModal = origRenderModal;
});

test("devices workspace supports dragging devices and discovered ONUs into groups via drag handles", async () => {
	const draft = createDraft(false, L.uci, async () => {});
	const map = draft.map;
	const root = map.section(L.form.NamedSection, draft.root, "_fttr_workspace");
	const data = map.data as any;
	data.add("fttr", "group", "g1");
	data.set("fttr", "g1", "name", "Home");
	data.set("fttr", "g1", "template", "t1");
	data.add("fttr", "group", "g2");
	data.set("fttr", "g2", "name", "Office");
	data.set("fttr", "g2", "template", "t1");
	data.add("fttr", "device", "d1");
	data.set("fttr", "d1", "optical_sn", "H3CT11111111");
	data.set("fttr", "d1", "group", "g1");

	addDevices(
		root,
		[
			{
				serial_number: "H3CT22222222",
				model: "HL202-DU-C",
				vendor: "H3CT",
				state: "o5_operation",
				onu_id: 1,
			},
		],
		{ onus: [], operations: { onu_pinning: false } } as any,
	);
	map.save = () => {
		throw new Error("drag-and-drop must not trigger map.save()");
	};

	const deviceGrid = root.children.find((opt: any) => opt.subsection?.sectiontype === "device").subsection;
	deviceGrid.getPreviousModalMap = () => null;
	let openedId = "";
	const origRenderModal = deviceGrid.renderMoreOptionsModal;
	deviceGrid.renderMoreOptionsModal = async (id: string) => {
		openedId = id;
		deviceGrid.addModalOptions({ children: [], map: { parse: async () => {} } } as any, id);
	};

	const findNodes = (node: TestNode, predicate: (item: TestNode) => boolean): TestNode[] => {
		const out: TestNode[] = [];
		const walk = (current: TestNode) => {
			if (predicate(current)) out.push(current);
			for (const child of current.children) {
				if (child instanceof TestNode) walk(child);
			}
		};
		walk(node);
		return out;
	};

	const widget = root.getOption("_devices_workspace").renderWidget(draft.root, 0, null) as TestNode;

	// 1. Drag configured device d1 from Home (g1) into Office (g2).
	const deviceCard = findNodes(widget, (n) => n.attributes["data-device-sn"] === "H3CT11111111")[0]!;
	const deviceHandle = findNodes(deviceCard, (n) =>
		String(n.attributes.class ?? "").includes("fttr-drag-handle"),
	)[0]!;
	const g1Btn = buttons(widget).find((b) => b.attributes["data-group-id"] === "g1")!;
	const g2Btn = buttons(widget).find((b) => b.attributes["data-group-id"] === "g2")!;

	const dragEvent = () => {
		let prevented = false;
		return {
			preventDefault: () => {
				prevented = true;
			},
			get defaultPrevented() {
				return prevented;
			},
			dataTransfer: { effectAllowed: "", dropEffect: "", setData: () => {} },
		};
	};

	// Dropping onto same group g1 is a no-op (not prevented).
	deviceHandle.handlers.dragstart(dragEvent());
	const sameOver = dragEvent();
	g1Btn.handlers.dragover(sameOver);
	assert.equal(sameOver.defaultPrevented, false);

	// Dropping onto g2 moves d1 to g2.
	const g2Over = dragEvent();
	g2Btn.handlers.dragover(g2Over);
	assert.equal(g2Over.defaultPrevented, true);
	g2Btn.handlers.drop(dragEvent());
	assert.equal(data.get("fttr", "d1", "group"), "g2");

	// 2. Drag discovered unconfigured ONU into Office (g2) -> opens modal pre-filled with SN & g2.
	const discoveredCard = findNodes(widget, (n) => n.attributes["data-discovered-sn"] === "H3CT22222222")[0]!;
	const discoveredHandle = findNodes(discoveredCard, (n) =>
		String(n.attributes.class ?? "").includes("fttr-drag-handle"),
	)[0]!;
	const g2BtnAfter = buttons(widget).find((b) => b.attributes["data-group-id"] === "g2")!;
	discoveredHandle.handlers.dragstart(dragEvent());
	const dropDiscovered = dragEvent();
	g2BtnAfter.handlers.drop(dropDiscovered);
	assert.equal(dropDiscovered.defaultPrevented, true);
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.ok(openedId);
	assert.equal(data.get("fttr", openedId, "optical_sn"), "H3CT22222222");
	assert.equal(data.get("fttr", openedId, "group"), "g2");
	await deviceGrid.handleModalCancel(null, { type: "click" }, false);

	// 3. Drag discovered unconfigured ONU into active group's Devices drop zone.
	openedId = "";
	const discoveredCard2 = findNodes(widget, (n) => n.attributes["data-discovered-sn"] === "H3CT22222222")[0]!;
	const discoveredHandle2 = findNodes(discoveredCard2, (n) =>
		String(n.attributes.class ?? "").includes("fttr-drag-handle"),
	)[0]!;
	const dropZone = findNodes(widget, (n) => String(n.attributes.class ?? "").includes("fttr-dev-drop-zone"))[0]!;
	discoveredHandle2.handlers.dragstart(dragEvent());
	const dropZoneEvent = dragEvent();
	dropZone.handlers.drop(dropZoneEvent);
	assert.equal(dropZoneEvent.defaultPrevented, true);
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.ok(openedId);
	assert.equal(data.get("fttr", openedId, "optical_sn"), "H3CT22222222");
	assert.equal(data.get("fttr", openedId, "group"), "g2");
	await deviceGrid.handleModalCancel(null, { type: "click" }, false);

	deviceGrid.renderMoreOptionsModal = origRenderModal;
});

test("template workspace supports dragging Wi-Fi SSIDs between networks and default Wi-Fi", () => {
	const { root, map, data } = editor();
	data.add("fttr", "network", "n2");
	data.set("fttr", "n2", "template", "t1");
	data.set("fttr", "n2", "name", "Guest");
	data.set("fttr", "n2", "vlan", "20");
	data.add("fttr", "wifi", "w3");
	data.set("fttr", "w3", "template", "t1");
	data.set("fttr", "w3", "ssid", "FTTR_Guest");
	data.set("fttr", "w3", "radio", "5g");
	map.save = () => {
		throw new Error("template Wi-Fi drag-and-drop must not trigger map.save()");
	};

	const findNodes = (node: TestNode, predicate: (item: TestNode) => boolean): TestNode[] => {
		const out: TestNode[] = [];
		const walk = (current: TestNode) => {
			if (predicate(current)) out.push(current);
			for (const child of current.children) {
				if (child instanceof TestNode) walk(child);
			}
		};
		walk(node);
		return out;
	};

	const dragEvent = () => {
		let prevented = false;
		return {
			preventDefault: () => {
				prevented = true;
			},
			get defaultPrevented() {
				return prevented;
			},
			dataTransfer: { effectAllowed: "", dropEffect: "", setData: () => {} },
		};
	};

	const widget = root.getOption("_template_workspace").renderWidget("acs", 0, null) as TestNode;
	// Re-render workspace after adding n2 and w3 to the draft.
	buttons(widget)
		.find((b) => b.attributes["data-template-id"] === "t1")!
		.handlers.click();

	// 1. Drag unbound Wi-Fi w3 from default list onto network n1.
	const defaultCard = findNodes(
		widget,
		(n) => String(n.attributes.class ?? "").includes("fttr-tpl-wifi-card") && n.attributes["data-wifi-id"] === "w3",
	)[0]!;
	const defaultHandle = findNodes(defaultCard, (n) =>
		String(n.attributes.class ?? "").includes("fttr-drag-handle"),
	)[0]!;
	const net1Card = findNodes(widget, (n) => n.attributes["data-network-id"] === "n1")[0]!;
	const defaultDropZone = findNodes(widget, (n) => n.attributes["data-drop-zone"] === "default-wifi")[0]!;

	defaultHandle.handlers.dragstart(dragEvent());
	const selfDefaultOver = dragEvent();
	defaultDropZone.handlers.dragover(selfDefaultOver);
	assert.equal(selfDefaultOver.defaultPrevented, false);

	const net1Over = dragEvent();
	net1Card.handlers.dragover(net1Over);
	assert.equal(net1Over.defaultPrevented, true);
	net1Card.handlers.drop(dragEvent());
	assert.ok((data.get("fttr", "n1", "ssid") as string[]).includes("w3"));

	// 2. Drag bound SSID chip w3 from n1 onto n2 (cross-network move).
	const boundChip = findNodes(
		widget,
		(n) => String(n.attributes.class ?? "").includes("fttr-tpl-ssid-chip") && n.attributes["data-wifi-id"] === "w3",
	)[0]!;
	const chipHandle = findNodes(boundChip, (n) => String(n.attributes.class ?? "").includes("fttr-drag-handle"))[0]!;
	const net1After = findNodes(widget, (n) => n.attributes["data-network-id"] === "n1")[0]!;
	const net2After = findNodes(widget, (n) => n.attributes["data-network-id"] === "n2")[0]!;

	chipHandle.handlers.dragstart(dragEvent());
	const sameNetOver = dragEvent();
	net1After.handlers.dragover(sameNetOver);
	assert.equal(sameNetOver.defaultPrevented, false);

	net2After.handlers.drop(dragEvent());
	assert.ok(!(data.get("fttr", "n1", "ssid") as string[]).includes("w3"));
	assert.deepEqual(data.get("fttr", "n2", "ssid"), ["w3"]);

	// 3. Drag bound SSID chip w3 from n2 back to default Wi-Fi drop zone.
	const boundChip2 = findNodes(
		widget,
		(n) => String(n.attributes.class ?? "").includes("fttr-tpl-ssid-chip") && n.attributes["data-wifi-id"] === "w3",
	)[0]!;
	const chipHandle2 = findNodes(boundChip2, (n) => String(n.attributes.class ?? "").includes("fttr-drag-handle"))[0]!;
	const defaultDropZone2 = findNodes(widget, (n) => n.attributes["data-drop-zone"] === "default-wifi")[0]!;

	chipHandle2.handlers.dragstart(dragEvent());
	const dropBack = dragEvent();
	defaultDropZone2.handlers.drop(dropBack);
	assert.equal(dropBack.defaultPrevented, true);
	assert.equal(data.get("fttr", "n2", "ssid"), null);
});
