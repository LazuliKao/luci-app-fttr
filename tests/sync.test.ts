// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceSync } from "../src/view/contracts/provisioning";
import { cwmpChannel, enabledProvisioning, mqttChannel, syncDevice } from "./sync-fixtures";

class TestNode {
	children: Array<TestNode | string>;
	style: Record<string, string> = {};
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
	append(...children: Array<TestNode | string>) {
		this.children.push(...children);
	}
	replaceChildren(...children: TestNode[]) {
		this.children = children;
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
	document: { querySelector: () => null, createDocumentFragment: () => new TestNode("#fragment") },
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

const noop = async () => {};

async function renderDevice(device: DeviceSync, reset = noop): Promise<TestNode> {
	const { showSyncDetailModal } = await import("../src/view/components/sync-detail-modal");
	showSyncDetailModal(device, reset, noop, noop, false, false);
	assert.ok(modal);
	return modal;
}

test("bootstrap remains visible with disabled or MQTT business delivery and transport observations stay separate", async () => {
	for (const enabled of [false, true]) {
		const base = syncDevice();
		const root = await renderDevice(
			syncDevice({
				adapters: { omci: "generic", bootstrap: "manual-acs", provisioning: enabled ? "hl202-mqtt" : "none" },
				channels: [cwmpChannel(), mqttChannel({ roles: enabled ? ["provisioning"] : ["telemetry"] })],
				bootstrap: { state: "pending", reason: "Independent bootstrap observation" },
				provisioning: enabled ? enabledProvisioning() : base.provisioning,
			}),
		);
		const sections = root.all("section");
		assert.match(root.textContent, /ACS bootstrap Pending Independent bootstrap observation/);
		const transport = sections.find((section) => section.attrs["aria-label"] === "Transport observations");
		assert.ok(transport);
		assert.match(transport.textContent, /CWMP:.*Waiting Inform.*MQTT:.*Online/);
		const sync = root.all("button").find((b) => b.textContent === "Sync now");
		assert.ok(sync);
		assert.equal(Boolean(sync.attrs.disabled), !enabled);
		assert.equal(root.textContent.includes("Configuration Items"), enabled);
		assert.doesNotMatch(root.textContent, /OMCI ACS association/);
	}
});

test("connection request warnings do not change the CWMP online badge", async () => {
	const online = cwmpChannel({ state: "online", ready: true, last_inform: 100, age_seconds: 5 });
	assert.doesNotMatch((await renderDevice(syncDevice({ channels: [online] }))).textContent, /ACS Connection Request/);
	for (const [acs_wake, tone, message, settings] of [
		[{ state: "missing_credentials" }, "warning", /Enter this device's Connection Request/, true],
		[{ state: "address_unresolved" }, "warning", /resolve an IP address.*MAC/, true],
		[{ state: "authentication_rejected", http_status: 401 }, "warning", /401 after Digest/, true],
		[{ state: "waiting_callback", http_status: 200 }, "info", /waiting for Event 6 Inform.*HTTP 200/, false],
		[{ state: "callback_not_observed", http_status: 200 }, "warning", /no Event 6 Inform.*HTTP 200/, false],
	] as const) {
		const root = await renderDevice(syncDevice({ channels: [{ ...online, acs_wake }] }));
		assert.match(root.textContent, /CWMP:.*Online/);
		const notice = root.all("p").find((p) => /ACS Connection Request/.test(p.textContent));
		assert.ok(notice);
		assert.equal(notice.attrs.class, `alert-message ${tone}`);
		assert.match(notice.textContent, message);
		assert.equal(
			notice.all("a").some((a) => a.attrs.href === "/admin/network/fttr/config"),
			settings,
		);
	}
});

test("reset synchronization state opens LuCI confirmation modal and triggers reset on confirm", async () => {
	let resetCalled = false;
	const reset = async () => {
		resetCalled = true;
	};
	const root = await renderDevice(syncDevice({ provisioning: enabledProvisioning() }), reset);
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

test("a missing CWMP channel does not manufacture a CWMP state or hide online MQTT", async () => {
	const root = await renderDevice(syncDevice({ channels: [mqttChannel()], provisioning: enabledProvisioning() }));
	const transport = root.all("section").find((section) => section.attrs["aria-label"] === "Transport observations");
	assert.ok(transport);
	assert.match(transport.textContent, /CWMP:\s+—\s+MQTT:\s+Online/);
});

test("bridge-mode MQTT access card distinguishes rule_installed from telemetry_verified", async () => {
	const mqtt = mqttChannel({
		state: "waiting_transport",
		ready: false,
		bridge: {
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
	});
	const root = await renderDevice(syncDevice({ channels: [mqtt], provisioning: enabledProvisioning() }));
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
		[syncDevice({ device: "onu_1", name: "Living Room HL202", optical_sn: "H3CT1234ABCD" })],
	) as unknown as TestNode;

	assert.match(card.textContent, /Active rules\s+1/);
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
		[syncDevice({ device: "onu_1", name: "Living Room ONU", optical_sn: "H3CT1234ABCD" })],
	) as unknown as TestNode;

	assert.match(card.textContent, /Wildcard \(any valid path\)/);
	assert.match(card.textContent, /Management gateway \(Option 3\)\s+Enabled/);
	assert.match(card.textContent, /Living Room ONU\s*\(H3CT1234ABCD\)/);
	assert.match(card.textContent, /fttr0, br-tr069/);
	assert.match(card.textContent, /Wildcard \(\*\)/);
	assert.match(card.textContent, /Exact.*\/tr069/);
	assert.match(card.textContent, /All online FTTR ONUs \(fttrN \/ br-tr069\)/);
	assert.match(card.textContent, /table bridge fttr_acs_redirect.*table ip fttr_acs_redirect/s);
});

test("OpenWrt OMCI bearer status and the last operation error render in the sync modal", async () => {
	const root = await renderDevice(
		syncDevice({
			adapters: { omci: "generic", bootstrap: "none", provisioning: "openwrt-omci" },
			channels: [{ kind: "openwrt_omci", roles: ["provisioning"], state: "online", ready: true }],
			provisioning: enabledProvisioning({
				transport: "omci",
				execution: {
					last: {
						operation_id: 3,
						kind: "apply",
						revision: "revision_a",
						outcome: "interrupted",
						write_performed: true,
						readback_verified: false,
						started_at: 100,
						completed_at: 105,
						error: "OLT bearer verification failed",
					},
				},
				backend: {
					kind: "openwrt_omci",
					managed: true,
					checklist: [],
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
			}),
		}),
	);
	assert.match(root.textContent, /OLT bearer verification failed/);
	assert.match(root.textContent, /OpenWrt OMCI bearers/);
	assert.match(root.textContent, /br-lan.*fttr1/);
});

test("SmartLink transport reports optical O5 from the device link", async () => {
	const base = syncDevice();
	for (const optical_online of [true, false]) {
		const root = await renderDevice(
			syncDevice({
				link: { ...base.link, optical_online },
				channels: [
					{
						kind: "smart_link",
						roles: ["telemetry", "provisioning"],
						state: optical_online ? "online" : "optical_offline",
						ready: optical_online,
						generation: 1,
						heartbeat_age_seconds: 5,
						peer_device_id: "00000102",
					},
				],
			}),
		);
		const header = root
			.all("div")
			.find(
				(node) => node.attrs.class === "fttr-card-header" && node.textContent.startsWith("SmartLink transport"),
			);
		assert.ok(header);
		assert.equal(header.all("span").at(-1)?.textContent, optical_online ? "Optical O5" : "Optical offline");
		assert.match(root.textContent, /00000102/);
	}
});

test("device apply follows readiness and an active operation independently of compliance", async () => {
	const base = enabledProvisioning({
		compliance: { state: "in_sync", stale_revision: false, affected_items: [] },
		domains: [{ domain: "wifi", state: "in_sync", total: 1, verified: 1, drifted: 0, failed: 0 }],
	});
	const blocked = {
		...base.readiness,
		can_apply: false,
		blockers: [{ code: "management_network_not_ready" }],
	} as const;
	for (const [provisioning, disabled] of [
		[base, false],
		[enabledProvisioning({ ...base, readiness: { ...blocked, blockers: [...blocked.blockers] } }), true],
		[
			enabledProvisioning({
				...base,
				execution: {
					active: {
						operation_id: 9,
						kind: "apply",
						stage: "wan_reconciling",
						revision: "revision_a",
						started_at: 100,
					},
				},
			}),
			true,
		],
	] as const) {
		const root = await renderDevice(syncDevice({ provisioning }));
		assert.match(root.textContent, /In sync/);
		const pills = root.all("span").filter((node) => node.attrs.class === "fttr-status-pill");
		assert.ok(pills.some((node) => node.textContent === "Wi-Fi In sync"));
		if (provisioning.execution.active) {
			assert.ok(pills.some((node) => node.textContent === "Synchronization WAN reconciling"));
		}
		const sync = root.all("button").find((b) => b.textContent === "Sync now");
		assert.ok(sync);
		assert.equal(Boolean(sync.attrs.disabled), disabled);
	}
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

test("AlertBanner renders standard alert-message tones, roles, title, message, and actions", async () => {
	const { AlertBanner } = await import("../src/view/components/alert-banner");
	const err = AlertBanner({
		tone: "error",
		title: "Synchronization blocked",
		message: "one or more items unsupported by HWTC SmartLink",
		actions: new TestNode("button", { type: "button" }, "Open"),
	}) as unknown as TestNode;
	assert.match(err.attrs.class, /\balert-message error fttr-alert-banner\b/);
	assert.equal(err.attrs.role, "alert");
	assert.match(err.textContent, /Synchronization blocked/);
	assert.match(err.textContent, /one or more items unsupported by HWTC SmartLink/);
	assert.equal(err.all("button").length, 1);

	const info = AlertBanner({ tone: "info", message: "No changes required" }) as unknown as TestNode;
	assert.match(info.attrs.class, /\balert-message info fttr-alert-banner\b/);
	assert.equal(info.attrs.role, "status");
	assert.equal(info.textContent.trim(), "No changes required");
});

test("sync detail modal renders blocked error with unified standard error banner", async () => {
	const root = await renderDevice(
		syncDevice({
			provisioning: enabledProvisioning({
				compliance: { state: "blocked", stale_revision: false, affected_items: ["wifi_2g"] },
				execution: {
					last: {
						operation_id: 6,
						kind: "plan",
						revision: "a0f3a430e4b26c1d",
						outcome: "blocked",
						write_performed: false,
						readback_verified: false,
						started_at: 100,
						completed_at: 104,
						error: "one or more items unsupported by HWTC SmartLink",
					},
				},
			}),
		}),
	);
	const banner = root
		.all("div")
		.find((div) => typeof div.attrs.class === "string" && div.attrs.class.includes("fttr-alert-banner-error"));
	assert.ok(banner, "error banner must be rendered");
	assert.equal(banner.attrs.role, "alert");
	assert.match(banner.attrs.class, /\balert-message error\b/);
	assert.match(banner.textContent, /Synchronization blocked/);
	assert.match(banner.textContent, /one or more items unsupported by HWTC SmartLink/);
});

test("sync overview exposes blocked reason popover and opens detail modal on click", async () => {
	const { collectSyncIssueSummary, OverviewDevicesTable } = await import("../src/view/sync");
	const blockedDevice = syncDevice({
		device: "fttr_device_1",
		name: "HWTC0000TEST",
		optical_sn: "HWTC0000TEST",
		provisioning: enabledProvisioning({
			compliance: { state: "blocked", stale_revision: false, affected_items: ["wifi_2g"] },
			domains: [{ domain: "wifi", state: "blocked", total: 1, verified: 0, drifted: 0, failed: 1 }],
			execution: {
				last: {
					operation_id: 6,
					kind: "plan",
					revision: "rev1",
					outcome: "blocked",
					write_performed: false,
					readback_verified: false,
					started_at: 100,
					completed_at: 104,
					error: "one or more items unsupported by HWTC SmartLink",
				},
			},
			items: [
				{
					id: "wifi_2g",
					name: "FTTR_2G",
					kind: "ssid",
					service_type: "wifi",
					state: "blocked",
					reason: "HWTC SmartLink requires an explicit WLAN security mode",
				},
			],
		}),
	});
	const activeDevice = syncDevice({
		provisioning: enabledProvisioning({
			compliance: { state: "blocked", stale_revision: false, affected_items: [] },
			execution: {
				active: { operation_id: 7, kind: "plan", stage: "reading", revision: "rev1", started_at: 105 },
				last: {
					operation_id: 6,
					kind: "plan",
					revision: "rev1",
					outcome: "blocked",
					write_performed: false,
					readback_verified: false,
					started_at: 100,
					completed_at: 104,
					error: "stale prior error",
				},
			},
		}),
	});
	const healthyDevice = syncDevice({
		provisioning: enabledProvisioning({
			compliance: { state: "in_sync", stale_revision: false, affected_items: [] },
			domains: [{ domain: "wifi", state: "in_sync", total: 1, verified: 1, drifted: 0, failed: 0 }],
		}),
	});

	const issue = collectSyncIssueSummary(blockedDevice.provisioning);
	assert.ok(issue);
	assert.equal(issue.title, "Synchronization blocked");
	assert.deepEqual(issue.reasons, [
		"one or more items unsupported by HWTC SmartLink",
		"FTTR_2G: HWTC SmartLink requires an explicit WLAN security mode",
	]);
	assert.equal(collectSyncIssueSummary(activeDevice.provisioning), null);
	assert.equal(collectSyncIssueSummary(healthyDevice.provisioning), null);

	let opened: DeviceSync | undefined;
	const table = OverviewDevicesTable(
		[blockedDevice, healthyDevice],
		(dev) => {
			opened = dev;
		},
		noop,
		false,
	) as unknown as TestNode;
	const triggers = table.all("button").filter((btn) => btn.attrs.class === "fttr-sync-state-trigger");
	assert.equal(triggers.length, 1);
	assert.match(triggers[0].textContent, /one or more items unsupported by HWTC SmartLink/);
	assert.match(triggers[0].textContent, /FTTR_2G: HWTC SmartLink requires an explicit WLAN security mode/);
	triggers[0].onclick?.();
	assert.equal(opened?.device, "fttr_device_1");
});
