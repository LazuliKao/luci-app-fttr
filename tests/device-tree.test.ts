import assert from "node:assert/strict";
import test from "node:test";
import { loadWithDeviceTree, MISSING_NODE } from "../src/view/components/device-tree";

test("only a confirmed missing node prevents business loading", async () => {
	let reply: unknown = { state: "missing_node" };
	let calls = 0;
	let declaration: unknown;
	Object.assign(globalThis, {
		L: {
			rpc: {
				declare: (options: unknown) => {
					declaration = options;
					return async () => {
						if (reply instanceof Error) throw reply;
						return reply;
					};
				},
			},
		},
	});
	const load = async () => {
		calls++;
		return "business data";
	};
	assert.equal(await loadWithDeviceTree(load), MISSING_NODE);
	assert.equal(calls, 0);
	assert.deepEqual(declaration, { object: "luci.fttr_device", method: "status", reject: true });
	for (reply of [{ state: "present" }, { state: "unknown" }, {}, null, new Error("RPC unavailable")]) {
		assert.equal(await loadWithDeviceTree(load), "business data");
	}
	assert.equal(calls, 5);
	await assert.rejects(
		loadWithDeviceTree(async () => {
			throw new Error("backend failure");
		}),
		/backend failure/,
	);
});
