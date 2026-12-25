// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceSync } from "../src/view/contracts/provisioning";

class TestNode {
	children: Array<TestNode | string>;
	onclick?: () => unknown;
	constructor(
		public tag: string,
		public attrs: Record<string, any> = {},
		children: any = [],
	) {
		this.onclick = attrs?.onclick;
		this.children = (Array.isArray(children) ? children : [children])
			.flat(Infinity)
			.filter((v) => v != null && typeof v !== "boolean");
	}
	get textContent(): string {
		return this.children.map((v) => (v instanceof TestNode ? v.textContent : String(v))).join(" ");
	}
	addEventListener(type: string, fn: any) {
		(this as any)["on" + type] = fn;
	}
	setAttribute(name: string, value: string) {
		this.attrs[name] = value;
	}
	all(tag: string): TestNode[] {
		return [this, ...this.children.flatMap((v) => (v instanceof TestNode ? v.all(tag) : []))].filter(
			(v) => v.tag === tag,
		);
	}
}

let modal: TestNode | undefined;

if (!("format" in String.prototype)) {
	Object.defineProperty(String.prototype, "format", {
		value: function (...values: unknown[]) {
			let index = 0;
			return String(this).replace(/%[sd]/g, () => String(values[index++]));
		},
		configurable: true,
	});
}

Object.assign(globalThis, {
	_: (value: string) => value,
	Node: TestNode,
	E: (tag: string, attrs: any, children: any) => new TestNode(tag, attrs, children),
	L: {
		view: { extend: (value: unknown) => value },
		rpc: { declare: () => async () => ({}) },
		url: (...parts: string[]) => `/${parts.join("/")}`,
		hasViewPermission: () => true,
		ui: {
			showModal: (_title: string, node: TestNode) => {
				modal = node;
			},
			hideModal: () => {
				modal = undefined;
			},
		},
	},
});

test("bootstrap remains visible with disabled or MQTT business delivery and transport observations stay separate", async () => {
	const { deviceCard } = await import("../src/view/sync");
	for (const adapter of ["none", "hl202-mqtt", "hl202-cu"]) {
		const device = {
			device: "onu_a",
			optical_sn: "H3CT1234ABCD",
			omci_adapter: "generic",
			bootstrap_adapter: "manual-acs",
			provisioning_adapter: adapter,
			management: { state: "waiting_inform" },
			mqtt: { state: "online" },
			acs_bootstrap: { state: "pending", reason: "Independent bootstrap observation" },
			provisioning: {
				state: adapter === "none" ? "disabled" : "not_started",
				items: [],
				backend: { effective: adapter === "hl202-mqtt" ? "command" : "acs" },
			},
			wifi_sync: adapter === "none" ? "disabled" : "pending",
		} as unknown as DeviceSync;
		const noop = async () => {};
		const root = deviceCard(device, false, noop, noop, noop, noop, false, true, false) as unknown as TestNode;
		const sections = root.all("section");
		assert.equal(sections[0].attrs["aria-label"], "Transport observations");
		assert.equal(sections[1].attrs["aria-label"], "ACS bootstrap");
		assert.match(sections[1].textContent, /Independent bootstrap observation/);
		assert.equal(sections[2].attrs["aria-label"], "Business provisioning");
		assert.match(root.textContent, /CWMP:.*Waiting Inform.*MQTT:.*Online/);
		const sync = root.all("button").find((b) => b.textContent === "Sync now");
		assert.equal(Boolean(sync?.attrs.disabled), adapter === "none");
		assert.doesNotMatch(root.textContent, /OMCI ACS association/);
	}
});

test("connection request warnings do not change the CWMP online badge", async () => {
	const { deviceCard } = await import("../src/view/sync");
	const noop = async () => {};
	const device = {
		device: "onu_test",
		provisioning_adapter: "none",
		management: { state: "online" },
		provisioning: { state: "disabled", items: [] },
	} as unknown as DeviceSync;
	const render = () => deviceCard(device, false, noop, noop, noop, noop, false, true, false) as unknown as TestNode;
	assert.doesNotMatch(render().textContent, /ACS Connection Request/);
	for (const [acs_wake, tone, message, settings] of [
		[{ state: "missing_credentials" }, "warning", /Enter this device's Connection Request/, true],
		[{ state: "address_unresolved" }, "warning", /resolve an IP address.*MAC/, true],
		[{ state: "authentication_rejected", http_status: 401 }, "warning", /401 after Digest/, true],
		[{ state: "waiting_callback", http_status: 200 }, "info", /waiting for Event 6 Inform.*HTTP 200/, false],
		[{ state: "callback_not_observed", http_status: 200 }, "warning", /no Event 6 Inform.*HTTP 200/, false],
	] as const) {
		device.management = { ...device.management!, acs_wake };
		const root = render();
		assert.match(root.textContent, /CWMP:.*Online/);
		const notice = root.all("p").find((p) => /ACS Connection Request/.test(p.textContent));
		assert.ok(notice);
		assert.equal(notice.attrs.class, `alert-message ${tone}`);
		assert.match(notice.textContent, message);
		assert.equal(notice.all("a").some((a) => a.attrs.href === "/admin/network/fttr/config"), settings);
	}
});

test("reset synchronization state opens LuCI confirmation modal and triggers reset on confirm", async () => {
	const { deviceCard } = await import("../src/view/sync");
	const device = {
		device: "onu_a",
		optical_sn: "H3CT1234ABCD",
		omci_adapter: "generic",
		bootstrap_adapter: "manual-acs",
		provisioning_adapter: "hl202-mqtt",
		management: { state: "waiting_inform" },
		provisioning: { state: "completed", items: [] },
	} as unknown as DeviceSync;
	let resetCalled = false;
	const noop = async () => {};
	const reset = async () => {
		resetCalled = true;
	};
	const root = deviceCard(device, false, reset, noop, noop, noop, false, true, false) as unknown as TestNode;
	const resetBtn = root.all("button").find((b) => b.textContent === "Reset synchronization state");
	assert.ok(resetBtn, "Reset synchronization state button must exist");

	// Trigger reset button -> should open modal
	resetBtn.onclick?.();
	assert.ok(modal, "modal must be displayed");
	assert.match(modal.textContent, /Are you sure you want to reset the synchronization state/);

	// Test Cancel
	const cancelBtn = modal.all("button").find((b) => b.textContent === "Cancel");
	assert.ok(cancelBtn, "Cancel button must exist in modal");
	cancelBtn.onclick?.();
	assert.equal(modal, undefined, "Cancel must hide the modal");
	assert.equal(resetCalled, false, "Cancel must not call reset");

	// Trigger reset again -> confirm
	resetBtn.onclick?.();
	assert.ok(modal, "modal must be displayed again");
	const confirmBtn = modal.all("button").find((b) => b.textContent === "Confirm");
	assert.ok(confirmBtn, "Confirm button must exist in modal");
	await confirmBtn.onclick?.();
	assert.equal(modal, undefined, "Confirm must hide the modal");
	assert.equal(resetCalled, true, "Confirm must trigger reset");
});

test("getCwmpBadgeSpec and sync card render disabled badge when CWMP is disabled", async () => {
	const { getCwmpBadgeSpec } = await import("../src/view/components/badge");
	const spec = getCwmpBadgeSpec({
		state: "disabled",
		cwmp_id: "test",
		optical_online: true,
		last_inform: null,
		age_seconds: null,
	});
	assert.equal(spec.tone, "neutral");
	assert.equal(spec.label, "Disabled");
	assert.equal(spec.title, undefined);

	const { deviceCard } = await import("../src/view/sync");
	const device = {
		device: "onu_disabled",
		optical_sn: "H3CT1234ABCD",
		omci_adapter: "hl202",
		bootstrap_adapter: "none",
		provisioning_adapter: "hl202-mqtt",
		management: { state: "disabled" },
		mqtt: { state: "online" },
		provisioning: { state: "completed", items: [] },
	} as unknown as DeviceSync;
	const noop = async () => {};
	const root = deviceCard(device, false, noop, noop, noop, noop, false, true, false) as unknown as TestNode;
	assert.match(root.textContent, /CWMP:.*Disabled.*MQTT:.*Online/);
});

test("bridge-mode MQTT access card distinguishes rule_installed from telemetry_verified", async () => {
	const { deviceCard } = await import("../src/view/sync");
	const device = {
		device: "onu_bridge",
		optical_sn: "H3CT1234ABCD",
		omci_adapter: "hl202",
		bootstrap_adapter: "none",
		provisioning_adapter: "hl202-mqtt",
		management: { state: "disabled" },
		mqtt: { state: "waiting_transport" },
		mqtt_bridge: {
			state: "redirected",
			address_origin: "upstream",
			mode: "redirected",
			rule_installed: true,
			telemetry_verified: false,
			interface: "fttr127",
			client_mac: "1c:94:68:5d:f9:98",
			client_ip: "192.0.2.244",
			target_broker: "192.0.2.1:1883 -> 192.0.2.44:1883",
			binding_source: "verified_report",
			evidence_source: "dhcp_ack",
			reason: "Redirect rule installed; waiting for HL202 MQTT reconnect",
		},
		acs_bootstrap: { state: "not_required", reason: "disabled" },
		provisioning: { state: "not_started", items: [] },
	} as unknown as DeviceSync;
	const noop = async () => {};
	const root = deviceCard(device, false, noop, noop, noop, noop, false, true, false) as unknown as TestNode;
	assert.match(root.textContent, /Bridge-mode MQTT access.*Redirect installed.*Rule installed.*Telemetry unverified/);
	assert.match(root.textContent, /Upstream DHCP \(Bridge\).*fttr127.*1c:94:68:5d:f9:98/);
});

test("global bridge-mode MQTT panel renders active redirect rules and nftables expressions", async () => {
	const { mqttBridgeGlobalCard } = await import("../src/view/sync");
	const card = mqttBridgeGlobalCard(
		{
			enabled: true,
			state: "active",
			lan_origin: "upstream",
			broker_listen: "192.0.2.44:1883",
			upstream_gateway: "192.0.2.1",
			active_rules: 1,
			rules: [
				{
					interface: "fttr127",
					client_mac: "1c:94:68:5d:f9:98",
					client_ip: "192.0.2.244",
					target_gw: "192.0.2.1",
					broker_ip: "192.0.2.44",
					bridge_mac: "d4:a0:29:03:20:94",
					device: "onu_1",
					optical_sn: "H3CT1234ABCD",
					state: "verified",
					binding_source: "verified_report",
					evidence_source: "dhcp_ack",
					bridge_rule:
						'iifname "fttr127" ether saddr 1c:94:68:5d:f9:98 ip saddr 192.0.2.244 ip daddr 192.0.2.1 tcp dport 1883 meta pkttype set host ether daddr set d4:a0:29:03:20:94 counter',
					ip_rule: "ip saddr 192.0.2.244 ip daddr 192.0.2.1 tcp dport 1883 counter dnat to 192.0.2.44:1883",
				},
			],
		},
		[
			{
				device: "onu_1",
				name: "Living Room HL202",
				optical_sn: "H3CT1234ABCD",
			} as DeviceSync,
		],
	) as unknown as TestNode;

	assert.match(card.textContent, /Active rules\s*:.*1/);
	assert.match(card.textContent, /Living Room HL202.*H3CT1234ABCD.*fttr127/);
	assert.match(card.textContent, /192\.0\.2\.244.*1c:94:68:5d:f9:98/);
	assert.match(card.textContent, /192\.0\.2\.1:1883 -> 192\.0\.2\.44:1883.*d4:a0:29:03:20:94/);
	assert.match(card.textContent, /table bridge fttr_mqtt_redirect.*table ip fttr_mqtt_redirect/s);
});

test("global ACS bridge panel shows wildcard vs exact CWMP path matching and FTTR-only interfaces", async () => {
	const { acsBridgeGlobalCard } = await import("../src/view/sync");
	const card = acsBridgeGlobalCard(
		{
			enabled: true,
			management_gateway: true,
			state: "active",
			lan_origin: "upstream",
			lan_listen: "192.0.2.44:7547",
			management_listen: "192.0.2.1:7547",
			path_mode: "wildcard",
			accepted_paths: ["*", "/cwmp", "/tr069"],
			active_rules: 2,
			rules: [
				{
					id: "rule_wild",
					name: "Any Operator ACS",
					scope: "both",
					target_ip: "10.20.30.0/24",
					target_port: 7547,
					path: null,
					path_mode: "wildcard",
					device: "onu_1",
					optical_sn: "H3CT1234ABCD",
					interfaces: ["fttr0", "br-tr069"],
					acs_target: "192.0.2.44:7547, 192.0.2.1:7547",
					bridge_rules: [
						'iifname "fttr0" ip daddr 10.20.30.0/24 tcp dport 7547 meta pkttype set host ether daddr set 02:00:00:00:00:aa meta mark set 0x00ac5001 counter',
					],
					ip_rules: [
						'iifname "br-lan" meta mark 0x00ac5001 ip daddr 10.20.30.0/24 tcp dport 7547 counter dnat to 192.0.2.44:7547',
					],
					state: "active",
					reason: null,
				},
				{
					id: "rule_exact",
					name: "Exact Only",
					scope: "lan",
					target_ip: "198.51.100.5",
					target_port: 8080,
					path: "/tr069",
					path_mode: "exact",
					device: null,
					optical_sn: null,
					interfaces: ["fttr0", "fttr1"],
					acs_target: "192.0.2.44:7547",
					bridge_rules: [],
					ip_rules: [],
					state: "active",
					reason: null,
				},
			],
		},
		[
			{
				device: "onu_1",
				name: "Living Room ONU",
				optical_sn: "H3CT1234ABCD",
			} as DeviceSync,
		],
	) as unknown as TestNode;

	assert.match(card.textContent, /Wildcard \(any valid path\)/);
	assert.match(card.textContent, /Management gateway \(Option 3\)\s*:.*Enabled/);
	assert.match(card.textContent, /Living Room ONU\s*\(H3CT1234ABCD\)/);
	assert.match(card.textContent, /fttr0, br-tr069/);
	assert.match(card.textContent, /Wildcard \(\*\)/);
	assert.match(card.textContent, /Exact.*\/tr069/);
	assert.match(card.textContent, /All online FTTR ONUs \(fttrN \/ br-tr069\)/);
	assert.match(card.textContent, /table bridge fttr_acs_redirect.*table ip fttr_acs_redirect/s);
});

test("openwrt-omci bearer status and operation errors render inside deviceCard", async () => {
	const { deviceCard } = await import("../src/view/sync");
	const noop = async () => {};
	const device = {
		device: "onu_openwrt",
		optical_sn: "TEST12345678",
		omci_adapter: "generic",
		bootstrap_adapter: "none",
		provisioning_adapter: "openwrt-omci",
		management: { state: "disabled" },
		acs_bootstrap: { state: "disabled" },
		provisioning: {
			state: "interrupted",
			items: [],
			operation_error: "OLT bearer verification failed",
			effect_uncertain: true,
			pending_cleanup: true,
			bearers: {
				status: "active",
				verified: true,
				pending_cleanup: false,
				released: [],
				bearers: [
					{
						service_id: "net1",
						vid: 100,
						scope: "wan",
						bridge: "br-lan",
						vport: "fttr1",
						gem_id: 256,
						ownership: "exclusive",
						bridge_self_created: false,
						verified: true,
					},
				],
			},
		},
		wifi_sync: "pending",
	} as unknown as DeviceSync;
	const root = deviceCard(device, false, noop, noop, noop, noop, false, true, false) as unknown as TestNode;
	assert.match(root.textContent, /OLT bearer verification failed/);
	assert.match(root.textContent, /OpenWrt OMCI bearers/);
	assert.match(root.textContent, /br-lan.*fttr1/);
});

test("deviceCard renders SmartLink transport status when present", async () => {
	const { deviceCard } = await import("../src/view/sync");
	const noop = async () => {};
	const device = {
		device: "onu_k155",
		optical_sn: "HWTC0000CAFE",
		omci_adapter: "hwtc",
		bootstrap_adapter: "none",
		provisioning_adapter: "hwtc-smartlink",
		management: { state: "disabled" },
		acs_bootstrap: { state: "disabled" },
		smartlink: {
			state: "online",
			optical_online: true,
			generation: 1,
			heartbeat_age_seconds: 5,
			peer_device_id: "00000102",
		},
		provisioning: { state: "verified", items: [] },
		wifi_sync: "verified",
	} as unknown as DeviceSync;
	const root = deviceCard(device, false, noop, noop, noop, noop, false, true, false) as unknown as TestNode;
	assert.match(root.textContent, /SmartLink transport/);
	assert.match(root.textContent, /Optical O5/);
	assert.match(root.textContent, /00000102/);
});

test("actionResult preserves structured SyncErrorReply as SyncRpcError and keeps legacy error fallback", async () => {
	const { actionResult } = await import("../src/api/validators");
	const { RpcError, SyncRpcError } = await import("../src/api/common");
	assert.throws(
		() =>
			actionResult.parse({
				error: "omci_auth_not_authorized",
				code: "omci_auth_not_authorized",
				blocked_devices: [
					{
						device: "hl202_room",
						name: "Living room HL202",
						optical_sn: "TEST00000001",
						omci_auth: {
							mode: "loid_password",
							source: "global",
							state: "denied",
							backend: "hl202-private",
							backend_kind: "hl202_private",
							reason: "loid_exceeds_backend_width",
							loid_width: 10,
							password_width: 10,
							reported_loid: null,
							reported_password: null,
						},
					},
				],
			}),
		(err: unknown) => {
			assert.ok(err instanceof SyncRpcError);
			assert.equal(err.syncCode, "omci_auth_not_authorized");
			assert.equal(err.blockedDevices?.length, 1);
			assert.equal(err.blockedDevices?.[0].omci_auth.reason, "loid_exceeds_backend_width");
			return true;
		},
	);
	assert.throws(
		() => actionResult.parse({ error: "legacy error string" }),
		(err: unknown) => {
			assert.ok(err instanceof RpcError);
			assert.ok(!(err instanceof SyncRpcError));
			assert.equal(err.message, "legacy error string");
			return true;
		},
	);
});

test("renderSyncError explains HL202 width limits, disabled+pending, and omits RpcError prefix", async () => {
	const { SyncRpcError, RpcError } = await import("../src/api/common");
	const { renderSyncError } = await import("../src/view/components/omci-auth-diagnostic");
	const hl202Node = renderSyncError(
		new SyncRpcError("omci_auth_not_authorized", "raw backend message", [
			{
				device: "hl202_a",
				name: "Living room HL202",
				optical_sn: "TEST00000001",
				omci_auth: {
					mode: "loid_password",
					source: "global",
					state: "denied",
					backend: "hl202-private",
					backend_kind: "hl202_private",
					reason: "loid_exceeds_backend_width",
					loid_width: 10,
					password_width: 10,
					reported_loid: null,
					reported_password: null,
				},
			},
			{
				device: "hl202_b",
				optical_sn: "TEST00000002",
				omci_auth: {
					mode: "disabled",
					source: "device",
					state: "pending",
					backend: null,
					reason: "not_started",
					reported_loid: null,
					reported_password: null,
				},
			},
		]),
	) as unknown as TestNode;
	assert.match(hl202Node.textContent, /Living room HL202/);
	assert.match(hl202Node.textContent, /maximum 10 bytes/);
	assert.match(hl202Node.textContent, /HL202 private authentication \(ME 65530\)/);
	assert.match(hl202Node.textContent, /Authentication check is disabled/);
	assert.doesNotMatch(hl202Node.textContent, /RpcError:/);
	assert.doesNotMatch(hl202Node.textContent, /raw backend message/);

	const legacyNode = renderSyncError(new RpcError("rpc", "older daemon message")) as unknown as TestNode;
	assert.equal(legacyNode.textContent, "older daemon message");
	assert.doesNotMatch(legacyNode.textContent, /RpcError:/);
});
