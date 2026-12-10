// SPDX-License-Identifier: Apache-2.0
import { PageHeader } from "./page-header";

export const MISSING_NODE = Symbol("missing FTTR device-tree node");
export type Guarded<T> = T | typeof MISSING_NODE;

let statusRpc: (() => Promise<unknown>) | undefined;

export async function loadWithDeviceTree<T>(load: () => Promise<T>): Promise<Guarded<T>> {
	try {
		statusRpc ??= L.rpc.declare<unknown>({ object: "luci.fttr_device", method: "status", reject: true });
		const reply = await statusRpc();
		if (reply && typeof reply === "object" && "state" in reply && reply.state === "missing_node")
			return MISSING_NODE;
	} catch {
		// Preserve normal service errors if the independent probe is unavailable.
	}
	return load();
}

export function missingNodePage(title: string): HTMLElement {
	return (
		<div class="cbi-map fttr-view">
			<PageHeader title={title} />
			<div class="cbi-section" role="status">
				{_("The device tree does not contain the corresponding node.")}
			</div>
		</div>
	);
}
