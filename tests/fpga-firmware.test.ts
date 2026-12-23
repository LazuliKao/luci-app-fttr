import assert from "node:assert/strict";
import test from "node:test";
import { createFpgaFirmwarePanel } from "../src/view/components/fpga-firmware";
import type { FpgaFirmwareInfo, FpgaFirmwareReply } from "../src/api/generated/types";

class NodeStub {
	children: unknown[];
	value = "";
	textContent = "";
	className = "";
	disabled = false;
	onclick?: () => unknown;
	onchange?: () => void;
	constructor(
		public tag: string,
		public attrs: Record<string, unknown>,
		children: unknown,
	) {
		this.children = (Array.isArray(children) ? children : [children]).flat(Infinity).filter((child) => child != null);
		if (typeof attrs.onclick === "function") this.onclick = attrs.onclick as () => unknown;
		if (typeof attrs.onchange === "function") this.onchange = attrs.onchange as () => void;
		if (typeof attrs.value === "string") this.value = attrs.value;
	}
	appendChild(child: unknown) { this.children.push(child); }
	addEventListener(type: string, handler: () => unknown) { if (type === "click") this.onclick = handler; }
	replaceChildren(...children: unknown[]) { this.children = children; }
	all(tag: string): NodeStub[] {
		return [this, ...this.children.flatMap((child) => child instanceof NodeStub ? child.all(tag) : [])]
			.filter((node) => node.tag === tag);
	}
	get text(): string {
		return `${this.textContent} ${this.children.map((child) => child instanceof NodeStub ? child.text : String(child)).join(" ")}`;
	}
}

const initial: FpgaFirmwareInfo = {
	configured_source: "auto",
	selected_source: "factory",
	selected_path: "/dev/mtd-test",
	active_sha256: "1111111111111111111111111111111111111111111111111111111111111111",
	candidate_sha256: "1111111111111111111111111111111111111111111111111111111111111111",
	factory_available: true,
	file_available: true,
	fpga_status: "configured",
	error: null,
};
const ok = (info: FpgaFirmwareInfo): FpgaFirmwareReply => ({ status: "info", info });

function setup(info: FpgaFirmwareInfo = initial) {
	let modal: NodeStub | null = null;
	Object.assign(globalThis, {
		_: (text: string) => text,
		Node: NodeStub,
		L: {
			hasViewPermission: () => true,
			ui: {
				showModal: (_title: string, body: NodeStub) => { modal = body; },
				hideModal: () => {},
			},
		},
		E: (tag: string, attrs: Record<string, unknown>, children: unknown) => new NodeStub(tag, attrs, children),
	});
	const calls: string[] = [];
	const panel = createFpgaFirmwarePanel(ok(info), {
		get: async () => { calls.push("get"); return ok(info); },
		select: async (source) => {
			calls.push(`select:${source}`);
			return ok({ ...initial, configured_source: source });
		},
		apply: async () => { calls.push("apply"); },
	});
	return { panel: panel as unknown as NodeStub, calls, modal: () => modal };
}

test("FPGA source panel displays real selected source, path, availability, and backend error", () => {
	const { panel } = setup();
	assert.deepEqual(panel.all("option").map((option) => option.value), ["auto", "factory", "file"]);
	assert.match(panel.text, /Configured source/);
	assert.match(panel.text, /Active source/);
	assert.match(panel.text, /Active firmware path/);
	assert.match(panel.text, /\/dev\/mtd-test/);
	assert.match(panel.text, /Available/);
	assert.match(panel.text, /1111111111111111/);
	const mismatch = setup({
		...initial,
		candidate_sha256: "2222222222222222222222222222222222222222222222222222222222222222",
	}).panel;
	assert.match(mismatch.text, /differs from the selected candidate/);
	const errorInfo = { ...initial, selected_source: undefined, selected_path: undefined, error: "Factory image checksum mismatch" };
	assert.match(setup(errorInfo).panel.text, /Factory image checksum mismatch/);
	const errored = createFpgaFirmwarePanel({ status: "error", error: { error: "Firmware status RPC failed" } }, {
		get: async () => ({ status: "error", error: { error: "Firmware status RPC failed" } }),
		select: async () => ({ status: "error", error: { error: "Firmware status RPC failed" } }),
		apply: async () => {},
	});
	assert.match(errored.text, /Firmware status RPC failed/);
});

test("FPGA source saves without applying; apply requires explicit disruptive confirmation", async () => {
	const { panel, calls, modal } = setup();
	const select = panel.all("select")[0];
	select.value = "file";
	select.onchange?.();
	const apply = panel.all("button").find((button) => button.text.includes("Apply FPGA firmware"));
	assert.equal(apply?.disabled, true, "unsaved source changes cannot apply the previously configured source");
	await panel.all("button").find((button) => button.text.includes("Save source selection"))?.onclick?.();
	assert.deepEqual(calls, ["select:file"]);
	assert.equal(apply?.disabled, false);

	assert.ok(apply?.onclick);
	await apply.onclick();
	assert.deepEqual(calls, ["select:file"]);
	assert.match(modal()?.text ?? "", /may interrupt optical transmission and ONU service/);
	const confirm = modal()?.all("button").find((button) => button.text.includes("Apply firmware now"));
	assert.ok(confirm?.onclick);
	await confirm.onclick();
	assert.deepEqual(calls, ["select:file", "apply", "get"]);
});

test("FPGA firmware apply failure still refreshes status and surfaces backend error", async () => {
	const failedInfo: FpgaFirmwareInfo = {
		...initial,
		selected_source: undefined,
		selected_path: undefined,
		fpga_status: "failed",
		error: "FPGA programming failed",
	};
	const calls: string[] = [];
	let modal: NodeStub | null = null;
	Object.assign(globalThis, {
		_: (text: string) => text,
		Node: NodeStub,
		L: {
			hasViewPermission: () => true,
			ui: {
				showModal: (_title: string, body: NodeStub) => { modal = body; },
				hideModal: () => {},
			},
		},
		E: (tag: string, attrs: Record<string, unknown>, children: unknown) => new NodeStub(tag, attrs, children),
	});
	const panel = createFpgaFirmwarePanel(ok(initial), {
		get: async () => { calls.push("get"); return ok(failedInfo); },
		select: async (source) => ok({ ...initial, configured_source: source }),
		apply: async () => {
			calls.push("apply");
			return { success: false, status: "failed", error: "FPGA programming failed" };
		},
	}) as unknown as NodeStub;

	const apply = panel.all("button").find((button) => button.text.includes("Apply FPGA firmware"));
	await apply?.onclick?.();
	const confirm = modal?.all("button").find((button) => button.text.includes("Apply firmware now"));
	await confirm?.onclick?.();
	assert.deepEqual(calls, ["apply", "get"]);
	assert.match(panel.text, /FPGA programming failed/);
	assert.match(panel.text, /failed/);
});
