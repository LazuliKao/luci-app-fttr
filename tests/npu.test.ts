// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	directionMaskText,
	exactCounter,
	maskText,
	PPE_COUNTERS_DISABLED_ERROR,
	resolveEnginePath,
	splitNpuNotices,
} from "../src/view/npu-data";

test("u64 counters remain exact; unknowns and L2B placeholders never become measured zero", () => {
	assert.equal(exactCounter("9007199254740993", true), BigInt("9007199254740993").toLocaleString());
	assert.equal(exactCounter("18446744073709551615", true), BigInt("18446744073709551615").toLocaleString());
	assert.equal(exactCounter("0", true), "0");
	for (const value of [undefined, "", "oops", "1.5", "-1"]) assert.equal(exactCounter(value, true), "—");
	assert.equal(exactCounter("0", false), "—");
	assert.equal(exactCounter("42", undefined), "—");
	assert.equal(maskText(14, true), "0x000e (14)");
	assert.equal(maskText(0, false), "—");
	assert.equal(directionMaskText(0, true), "0x0 (none)");
	assert.equal(directionMaskText(3, true), "0x3 (ONU → external + external → ONU)");
	assert.equal(directionMaskText(7, true), "0x7 (ONU → external + external → ONU + ONU → ONU)");
	assert.equal(directionMaskText(3, false), "—");
	assert.equal(directionMaskText(8, true), "—");

	assert.equal(resolveEnginePath(true, true, "cpu_direct"), "cpu_direct");
	assert.equal(resolveEnginePath(true, true, "npu_attached"), "npu_attached");
	assert.equal(resolveEnginePath(true, true, undefined), "npu_attached");
	assert.equal(resolveEnginePath(true, false, "cpu_direct"), undefined);
	assert.equal(resolveEnginePath(false, true, "npu_attached"), undefined);

	assert.deepEqual(
		splitNpuNotices({ engine_path: "cpu_direct", counters_valid: false, errors: [PPE_COUNTERS_DISABLED_ERROR] }),
		{ warnings: [], cpuDirectCountersDisabled: true },
	);
	assert.deepEqual(
		splitNpuNotices({
			engine_path: "cpu_direct",
			counters_valid: false,
			errors: [PPE_COUNTERS_DISABLED_ERROR, "PPE bind: read or parse failed"],
		}),
		{ warnings: ["PPE bind: read or parse failed"], cpuDirectCountersDisabled: true },
	);
	assert.deepEqual(
		splitNpuNotices({ engine_path: "npu_attached", counters_valid: false, errors: [PPE_COUNTERS_DISABLED_ERROR] }),
		{ warnings: [PPE_COUNTERS_DISABLED_ERROR], cpuDirectCountersDisabled: false },
	);
});

class TestNode {
	children: Array<TestNode | string>;
	listeners: Record<string, () => void> = {};
	disabled: boolean;
	checked = false;
	value = "";
	isConnected = true;
	onclick?: () => Promise<void> | void;
	constructor(public tag: string, public attrs: Record<string, any> = {}, children: any = []) {
		this.children = (Array.isArray(children) ? children : [children]).filter(v => v != null);
		this.disabled = Boolean(attrs.disabled);
	}
	addEventListener(name: string, handler: () => void) { this.listeners[name] = handler; }
	append(...children: unknown[]) { this.children.push(...children.filter((v) => v != null)); }
	replaceChildren(...nodes: TestNode[]) { this.children = nodes; }
	set textContent(value: string) { this.children = [value]; }
	get textContent(): string { return this.children.map(v => v instanceof TestNode ? v.textContent : v).join(" "); }
	all(tag: string): TestNode[] { return [this, ...this.children.flatMap(v => v instanceof TestNode ? v.all(tag) : [])].filter(v => v.tag === tag); }
}

test("NPU page preserves edits, invalidates pre-save polls, rejects failed operations and hides stale status", async () => {
	const snapshot = {
		supported: true, admission_model: "port_mask", direction_mask: 4, direction_mask_valid: true,
		sampled_at_ms: Date.now(), errors: [], config_valid: true, engine_valid: true,
		mask_valid: true, routed_mask_valid: true, debug_valid: true, flows_valid: true, entries_valid: true,
		counters_valid: true, hooks_valid: true, total_packets_exact: "9007199254740993", total_bytes_exact: "1000",
		engine_attached: true, engine_path: "npu_attached", bridge_offload_enabled: true, bridge: "br-lan", bridge_offload_mask: 14,
		wan_upstream: false, wan_downstream: false, onu_bridge: true,
		routed_offload_mask: 0, bridge_offload_debug: false, active_ports: ["fttr2", "fttr3", "fttr4"],
		fw4_hooks_ready: true, total_entries: 3, bound_entries: 0, bound_ipv4_entries: 0, bound_ipv6_entries: 0,
		total_packets: 9007199254740992, total_bytes: 1000, bound_flows: [],
	};
	let get: () => Promise<unknown> = async () => snapshot;
	let set: (...args: any[]) => Promise<unknown> = async () => ({ status: "success", enabled: true });
	let poll: () => Promise<void> = async () => {};
	let writable = true;
	Object.assign(globalThis, {
		_: (value: string) => value, Node: TestNode,
		document: { createDocumentFragment: () => new TestNode("#fragment") },
		E: (tag: string, attrs: any, children: any) => new TestNode(tag, attrs, children),
		L: {
			view: { extend: (value: unknown) => value },
			rpc: { declare: ({ method }: { method: string }) => (...args: any[]) => method === "npu_status" ? get() : set(...args) },
			Poll: { add: (callback: () => Promise<void>) => { poll = callback; } },
			hasViewPermission: () => writable,
		},
	});
	const { main } = await import("../src/view/npu");
	const unsupported = (main as any).render(false) as TestNode;
	assert.match(unsupported.textContent, /unsupported on this target/);
	assert.equal(unsupported.all("input").length, 0);
	const root = (main as any).render(true) as TestNode;
	const tick = () => new Promise(resolve => setImmediate(resolve));
	await tick();
	const [enabled, bridge, wanUpstream, wanDownstream, onuBridge] = root.all("input");
	const [save] = root.all("button");
	assert.equal(bridge.value, "br-lan");
	assert.equal(wanUpstream.checked, false);
	assert.equal(wanDownstream.checked, false);
	assert.equal(onuBridge.checked, true);
	wanUpstream.checked = true; wanUpstream.listeners.change();
	assert.equal(wanUpstream.checked, true);
	assert.equal(onuBridge.checked, true);
	onuBridge.checked = false; onuBridge.listeners.change();
	assert.match(root.textContent, /NPU engine Attached/);
	assert.match(root.textContent, /Engine path NPU attached/);
	assert.match(root.textContent, /9,007,199,254,740,993/);
	bridge.value = "br-fttr";
	bridge.listeners.input();
	await poll();
	assert.equal(bridge.value, "br-fttr");
	assert.equal(wanUpstream.checked, true);
	assert.equal(onuBridge.checked, false);
	let resolveOld!: (value: unknown) => void;
	get = () => new Promise(resolve => { resolveOld = resolve; });
	const oldPoll = poll();
	let resolveSet!: (value: unknown) => void;
	set = async (on, name, upstream, downstream, onu) => {
		assert.equal(on, true); assert.equal(name, "br-fttr");
		assert.equal(upstream, true); assert.equal(downstream, false); assert.equal(onu, false);
		return new Promise(resolve => { resolveSet = resolve; });
	};
	const saving = save.onclick!();
	assert.equal(wanUpstream.disabled, true);
	assert.equal(wanDownstream.disabled, true);
	assert.equal(onuBridge.disabled, true);
	resolveOld({ ...snapshot, bridge: "br-obsolete" });
	await oldPoll;
	assert.equal(bridge.value, "br-fttr");
	get = async () => ({ ...snapshot, bridge: "br-fttr", wan_upstream: true, onu_bridge: false,
		bridge_offload_mask: 0, routed_offload_mask: 9, active_ports: ["fttr1", "fttr4"] });
	resolveSet({ status: "success", enabled: true });
	await saving;
	assert.equal(bridge.value, "br-fttr");
	assert.match(root.textContent, /Configuration saved/);
	assert.match(root.textContent, /Configured mode WAN routed offload/);
	assert.match(root.textContent, /Port admission Admitted/);
	assert.match(root.textContent, /Admitted ports fttr1, fttr4/);
	set = async () => ({ status: "success", enabled: true });
	wanDownstream.checked = true; wanDownstream.listeners.change();
	await save.onclick!();
	assert.match(root.textContent, /configuration readback could not be confirmed/);
	set = async () => ({ status: "error", enabled: false, error: "commit failed" });
	enabled.checked = false; enabled.listeners.change();
	await save.onclick!();
	assert.match(root.textContent, /commit failed/);
	assert.equal(enabled.checked, false); // Preserve the edit; never accept error.enabled as state.
	get = async () => { throw new Error("RPC disconnected"); };
	await poll();
	assert.match(root.textContent, /Previous readings are stale/);
	assert.doesNotMatch(root.textContent, /9,007,199,254,740,993/);
	assert.equal(save.disabled, true);
	assert.equal(wanUpstream.disabled, true);
	assert.equal(wanDownstream.disabled, true);
	assert.equal(onuBridge.disabled, true);
	get = async () => snapshot;
	writable = false;
	await poll();
	assert.equal(save.disabled, true);

	// DirectionOnly (AN4475-G2) renders direction admission and hides HM2004-only port mask rows.
	writable = true;
	get = async () => ({
		supported: true, admission_model: "direction_only", direction_mask: 3, direction_mask_valid: true,
		sampled_at_ms: Date.now(), errors: [], config_valid: true, engine_valid: true,
		mask_valid: false, routed_mask_valid: false, debug_valid: true, flows_valid: true, entries_valid: true,
		counters_valid: true, hooks_valid: true, total_packets_exact: "0", total_bytes_exact: "0",
		engine_attached: true, engine_path: "cpu_direct", bridge_offload_enabled: true, bridge: "br-lan", bridge_offload_mask: 0,
		wan_upstream: true, wan_downstream: true, onu_bridge: false,
		routed_offload_mask: 0, bridge_offload_debug: false, active_ports: ["fttr1", "fttr2", "fttr3"],
		fw4_hooks_ready: true, total_entries: 0, bound_entries: 0, bound_ipv4_entries: 0, bound_ipv6_entries: 0,
		total_packets: 0, total_bytes: 0, bound_flows: [],
	});
	await poll();
	assert.match(root.textContent, /NPU engine Initialized/);
	assert.match(root.textContent, /Engine path CPU direct \(PPE\)/);
	assert.match(root.textContent, /Direction admission Admitted/);
	assert.match(root.textContent, /Direction admission mask 0x3 \(ONU → external \+ external → ONU\)/);
	assert.match(root.textContent, /Enable ONU to external offload/);
	assert.match(root.textContent, /Enable external to ONU offload/);
	assert.match(root.textContent, /including Ethernet on the same bridge/);
	assert.doesNotMatch(root.textContent, /Enable WAN upstream offload/);
	assert.match(root.textContent, /Eligible ports fttr1, fttr2, fttr3/);
	assert.match(root.textContent, /PPE debug logging Disabled/);
	assert.doesNotMatch(root.textContent, /Bridge offload mask/);
	assert.doesNotMatch(root.textContent, /Routed offload mask/);

	// cpu_direct with kernel stats disabled shows an informational notice (not a warning) and keeps bound flows visible.
	get = async () => ({
		supported: true, admission_model: "direction_only", direction_mask: 7, direction_mask_valid: true,
		sampled_at_ms: Date.now(), errors: [PPE_COUNTERS_DISABLED_ERROR], config_valid: true, engine_valid: true,
		mask_valid: false, routed_mask_valid: false, debug_valid: true, flows_valid: true, entries_valid: true,
		counters_valid: false, hooks_valid: true, total_packets_exact: "0", total_bytes_exact: "0",
		engine_attached: true, engine_path: "cpu_direct", bridge_offload_enabled: true, bridge: "br-lan", bridge_offload_mask: 0,
		wan_upstream: true, wan_downstream: true, onu_bridge: true,
		routed_offload_mask: 0, bridge_offload_debug: false, active_ports: ["fttr3", "fttr128"],
		fw4_hooks_ready: true, total_entries: 18, bound_entries: 1, bound_ipv4_entries: 1, bound_ipv6_entries: 0,
		total_packets: 0, total_bytes: 0,
		bound_flows: [{
			index: "01d8c", state: "BND", pkt_type: "IPv4 5T",
			orig_tuple: "192.0.2.5:38632->192.0.2.120:19008",
			new_tuple: "192.0.2.5:38632->192.0.2.120:19008",
			eth: "02:00:00:00:00:01->02:00:00:00:00:02", vlan: "128,0",
			packets: 0, bytes: 0, counters_valid: false, packets_exact: "0", bytes_exact: "0",
		}],
	});
	await poll();
	assert.match(root.textContent, /CPU direct \(PPE\) mode is active/);
	assert.doesNotMatch(root.textContent, /Some data sources are unavailable/);
	assert.match(root.textContent, /Bound hardware flows 1/);
	assert.match(root.textContent, /192\.0\.2\.5:38632->192\.0\.2\.120:19008/);
	assert.match(root.textContent, /01d8c IPv4 5T .* 128,0 — —/);

	// Legacy daemon payload omitting engine_path still resolves to NPU attached for backward compatibility.
	const { engine_path: _omitted, ...legacySnapshot } = snapshot;
	get = async () => legacySnapshot;
	await poll();
	assert.match(root.textContent, /NPU engine Attached/);
	assert.match(root.textContent, /Engine path NPU attached/);

	const { formatOffload } = await import("../src/view/components/formatters");
	assert.match(
		formatOffload({
			enabled: true, routed_enabled: true, bridge_enabled: true,
			engine_attached: true, engine_path: "cpu_direct", forwarding_verified: null,
		}),
		/NPU engine: Initialized · Engine path: CPU direct \(PPE\)/,
	);
	assert.match(
		formatOffload({
			enabled: true, routed_enabled: false, bridge_enabled: true,
			engine_attached: true, forwarding_verified: null,
		}),
		/Engine attached: Yes · Forwarding verified: Unknown/,
	);
});
