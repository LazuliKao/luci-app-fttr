// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { OmciAuthStatusSchema } from "../src/api/generated/schemas";
import type { SubGateway } from "../src/view/contracts/status";

class TestNode {
	children: (TestNode | string)[] = [];
	parent: TestNode | null = null;
	connected = false;
	disabled = false;
	style = { display: "", width: "", setProperty: () => {}, removeProperty: () => {} };
	listeners: Record<string, () => unknown> = {};
	constructor(
		public tag: string,
		public attrs: Record<string, unknown> = {},
		children: unknown = [],
	) {
		this.append(...(Array.isArray(children) ? children : [children]));
	}
	append(...children: unknown[]) {
		for (const child of children.flat(Infinity)) {
			if (child == null) continue;
			if (child instanceof TestNode && child.tag === "#fragment") {
				const transferred = child.children.splice(0);
				this.append(...transferred);
			} else if (child instanceof TestNode) {
				child.parent = this;
				this.children.push(child);
			} else this.children.push(String(child));
		}
	}
	get isConnected(): boolean {
		return this.connected || !!this.parent?.isConnected;
	}
	getClientRects() {
		return this.isConnected ? [{}] : [];
	}
	get firstElementChild() {
		return this.children.find((child) => child instanceof TestNode);
	}
	get textContent(): string {
		return this.children.map((child) => (child instanceof TestNode ? child.textContent : child)).join("");
	}
	set textContent(value: string) {
		this.children = [value];
	}
	replaceChildren(...children: unknown[]) {
		this.children = [];
		this.append(...children);
	}
	addEventListener(event: string, handler: () => unknown) {
		this.listeners[event] = handler;
	}
	setAttribute(name: string, value: string) {
		this.attrs[name] = value;
	}
	all(tag: string): TestNode[] {
		return [this, ...this.children.flatMap((child) => (child instanceof TestNode ? child.all(tag) : []))].filter(
			(node) => node.tag === tag,
		);
	}
}

function modalFixture() {
	let modal: TestNode | undefined;
	Object.assign(globalThis, {
		_: (value: string) => value,
		Node: TestNode,
		document: { createDocumentFragment: () => new TestNode("#fragment") },
		E: (tag: string, attrs: Record<string, unknown>, children: unknown) => new TestNode(tag, attrs, children),
		L: {
			rpc: {
				declare: () => async () => {
					throw new Error("backend unavailable");
				},
			},
			ui: {
				showModal: (_title: string, fragment: TestNode) => {
					modal = new TestNode("modal");
					modal.connected = true;
					modal.append(fragment);
				},
			},
		},
	});
	return () => {
		assert.ok(modal);
		return modal;
	};
}

test("mounted fragment reports MIB request failures in the visible modal", async () => {
	const getModal = modalFixture();
	const { showOnuDetails } = await import("../src/view/components/onu-details");
	showOnuDetails(
		{ onu_id: 1, serial_number: "TEST00000000", state: "o5_operation", model: "test" } as SubGateway,
		"mib",
	);
	const modal = getModal();
	const button = modal.all("button").find((node) => node.textContent === "Read MIB");
	assert.ok(button);
	await button.listeners.click();
	await new Promise((resolve) => setTimeout(resolve, 0));
	assert.match(modal.textContent, /backend unavailable/);
	assert.doesNotMatch(modal.textContent, /Reading MIB…/);
	assert.equal(button.disabled, false);
});

test("ONU details distinguish a denied PLOAM response from an absent response and an OMCI password", async () => {
	const getModal = modalFixture();
	const { showOnuDetails } = await import("../src/view/components/onu-details");
	const onu = { onu_id: 1, serial_number: "TEST00000000", state: "o5_operation", model: "test" } as SubGateway;
	const status = {
		mode: "sn_ploam_password",
		source: "global",
		state: "denied",
		backend: "gpon-ploam",
		reported_loid: null,
		reported_password: null,
	};
	const hex = "00a00102030405060708";
	showOnuDetails({ ...onu, omci_auth: OmciAuthStatusSchema.parse({ ...status, reported_ploam_password_hex: hex }) });
	const row = (label: string) =>
		getModal()
			.all("tr")
			.find((node) => node.all("th")[0]?.textContent === label);
	const ploam = () => row("ONU-reported GPON PLOAM password (hex)");
	assert.match(getModal().textContent, /Optical SN and GPON PLOAM password/);
	assert.equal(ploam()?.all("details")[0]?.attrs.open, undefined);
	assert.equal(ploam()?.all("details")[0]?.all("code")[0]?.textContent, hex);
	assert.equal(row("ONU-reported OMCI password")?.all("td")[0]?.textContent, "Not read");
	showOnuDetails({ ...onu, omci_auth: OmciAuthStatusSchema.parse({ ...status, state: "error" }) });
	assert.equal(ploam()?.all("td")[0]?.textContent, "Not received");
});

test("ONU details show localized diagnostic reason and HL202 private backend label", async () => {
	const getModal = modalFixture();
	const { showOnuDetails } = await import("../src/view/components/onu-details");
	const onu = { onu_id: 2, serial_number: "TEST00000002", state: "o5_operation", model: "HL202-DU-C" } as SubGateway;
	showOnuDetails({
		...onu,
		omci_auth: OmciAuthStatusSchema.parse({
			mode: "loid_password",
			source: "global",
			state: "error",
			backend: "hl202-private",
			backend_kind: "hl202_private",
			reason: "loid_read_timeout",
			loid_width: 10,
			password_width: 10,
			reported_loid: null,
			reported_password: null,
		}),
	});
	const modal = getModal();
	assert.match(modal.textContent, /HL202 private authentication \(ME 65530\)/);
	assert.match(modal.textContent, /Timed out while reading the LOID attribute over OMCI/);
	assert.match(modal.textContent, /Next step/);
});
