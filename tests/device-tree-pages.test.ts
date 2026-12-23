import assert from "node:assert/strict";
import test from "node:test";

test("disabled device pages skip business calls and polling", async () => {
	let polls = 0;
	let probes = 0;
	class TestNode {
		children: unknown[];
		constructor(_tag: string, _attrs: unknown, children: unknown) {
			this.children = (Array.isArray(children) ? children : [children]).flat(Infinity);
		}
		append(...children: unknown[]) {
			this.children.push(...children);
		}
		get textContent(): string {
			return this.children
				.map((child) => (child instanceof TestNode ? child.textContent : String(child ?? "")))
				.join(" ");
		}
	}
	Object.assign(globalThis, {
		_: (text: string) => text,
		Node: TestNode,
		document: { createDocumentFragment: () => new TestNode("fragment", {}, []) },
		E: (tag: string, attrs: unknown, children: unknown) => new TestNode(tag, attrs, children),
		L: {
			view: { extend: (value: unknown) => value },
			Poll: {
				add: () => {
					polls++;
				},
				remove: () => {},
			},
			rpc: {
				declare: ({ object }: { object: string }) => {
					return async () => {
						assert.equal(object, "luci.fttr_device");
						probes++;
						return { state: "missing_node" };
					};
				},
			},
			uci: {
				load: () => {
					throw new Error("unexpected UCI load");
				},
			},
			form: {},
		},
	});
	const pages = await Promise.all([
		import("../src/view/index"),
		import("../src/view/config"),
		import("../src/view/hardware"),
		import("../src/view/sync"),
		import("../src/view/npu"),
		import("../src/view/calibration"),
		import("../src/view/subgateway"),
	]);
	for (const module of pages) {
		const page = module.main as { load(): Promise<unknown>; render(data: unknown): TestNode | Promise<TestNode> };
		const data = await page.load();
		const rendered = await page.render(data);
		assert.match(rendered.textContent, /The device tree does not contain the corresponding node/);
	}
	const about = (await import("../src/view/about")).main as { load(): Promise<unknown> };
	assert.equal(await about.load(), null);
	assert.equal(probes, 8);
	assert.equal(polls, 0);
});
