// SPDX-License-Identifier: Apache-2.0
// UI-only derivations. Backend IDs, relations and binding states are authoritative.
import type { TopologyClient, TopologyLink, TopologyNode, TopologyReply } from "../../api/generated/types";

export const CONTROLLER_ID = "controller";
export type Selection = { kind: "node"; id: string } | { kind: "client"; parent: string; id: string };

export function clientKey(parent: string, client: TopologyClient): string {
	return JSON.stringify(["client", parent, client.id, client.interface]);
}

export function filterClients(clients: readonly TopologyClient[], query: string): readonly TopologyClient[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return clients;
	const mac = needle.replace(/[:-]/g, "");
	return clients.filter(
		(client) =>
			[client.hostname, client.mac, ...client.addresses].some((value) => value?.toLowerCase().includes(needle)) ||
			(/^[\da-f]+$/.test(mac) && client.mac.toLowerCase().replace(/:/g, "").includes(mac)),
	);
}

export function counts(snapshot: TopologyReply) {
	const onus = snapshot.nodes.filter((n) => n.detail.kind === "onu");
	return {
		known: onus.length,
		registered: onus.filter((n) => n.detail.kind === "onu" && n.detail.registration === "o5_operation").length,
		boundOnly: onus.filter((n) => n.detail.kind === "onu" && n.detail.registration === null).length,
	};
}

export function linkFor(snapshot: TopologyReply, nodeId: string): TopologyLink | undefined {
	return snapshot.links.find((link) => link.target === nodeId && link.relation === "pon_logical");
}

export function nodeAddresses(node: TopologyNode): string[] {
	if (node.detail.kind === "controller") return [...new Set(node.detail.interfaces.flatMap((i) => i.addresses))];
	const hl = node.detail.extensions.hl202;
	return [...new Set([hl?.bridge_ip, hl?.ip].filter((ip): ip is string => Boolean(ip)))];
}

export interface AddressSummary {
	primary: string | null;
	others: string[];
}
function usableAddress(address: string): boolean {
	return !/^fe80:/i.test(address) && !/^169\.254\./i.test(address) && address !== "::1";
}
/** Uplink and IPv4 addresses first; link-local values stay in the interface detail. */
export function addressSummary(node: TopologyNode): AddressSummary {
	const preferred =
		node.detail.kind === "controller" ? node.detail.uplinks.flatMap((uplink) => uplink.addresses) : [];
	const ordered = [...new Set([...preferred, ...nodeAddresses(node)])];
	const primary =
		ordered.find((address) => /^\d+\.\d+\.\d+\.\d+$/.test(address)) ?? ordered.find(usableAddress) ?? null;
	return { primary, others: ordered.filter((address) => address !== primary) };
}

export interface Placement {
	id: string;
	x: number;
	y: number;
	width: number;
	height: number;
	parent: string | null;
}
export interface ClientGroup {
	clients: TopologyClient[];
	error?: string | null;
	result?: {
		associated_client_count?: number | null;
		learned_host_count?: number | null;
		next_cursor?: string | null;
	} | null;
}
export const CLIENT_PREVIEW_LIMIT = 4;
export const CLIENT_EXPANDED_LIMIT = 24;
export const NODE_HEIGHT = 124;
export const NODE_OVERFLOW_HEIGHT = 24;
export const CONTROLLER_HEIGHT = 128;
export const CLIENT_HEIGHT = 44;
const CONTROLLER_WIDTH = 264;
const ONU_WIDTH = 268;
const CLIENT_WIDTH = 216;
const CLIENT_STEP = 50;
const ROW_GAP = 16;

export function clientDisplayLimit(nodeId: string, expanded?: ReadonlySet<string>): number {
	return expanded?.has(nodeId) ? CLIENT_EXPANDED_LIMIT : CLIENT_PREVIEW_LIMIT;
}

export function isNodeExpandable(group: ClientGroup | undefined): boolean {
	if (!group || group.error) return false;
	return (
		observedCount(group) > CLIENT_PREVIEW_LIMIT ||
		group.clients.length > CLIENT_PREVIEW_LIMIT ||
		Boolean(group.result?.next_cursor)
	);
}

export function hasNodeOverflowFooter(group: ClientGroup | undefined, expanded = false): boolean {
	if (!group) return false;
	if (group.error) return true;
	if (expanded && group.clients.length > CLIENT_PREVIEW_LIMIT) return true;
	return observedCount(group) > 0 && isNodeExpandable(group);
}

export function observedCount(group: ClientGroup | undefined): number {
	if (!group) return 0;
	const associated = group.result?.associated_client_count;
	const learned = group.result?.learned_host_count;
	if (associated != null || learned != null) return (associated ?? 0) + (learned ?? 0);
	return group.clients.length;
}

/** Three explicit columns; no invented splitter or inferred physical port. */
export function layout(
	snapshot: TopologyReply,
	clients: ReadonlyMap<string, ClientGroup>,
	expanded?: ReadonlySet<string>,
) {
	const positions: Placement[] = [];
	const controller = snapshot.nodes.find((n) => n.detail.kind === "controller");
	const onus = snapshot.nodes
		.filter((n) => n.detail.kind === "onu")
		.sort((a, b) => {
			const aId = a.detail.kind === "onu" ? a.detail.onu_id : null;
			const bId = b.detail.kind === "onu" ? b.detail.onu_id : null;
			return (aId ?? 256) - (bId ?? 256) || a.id.localeCompare(b.id);
		});
	let top = 28;
	for (const node of onus) {
		const group = clients.get(node.id);
		const isExpanded = Boolean(expanded?.has(node.id));
		const children = group?.clients.slice(0, clientDisplayLimit(node.id, expanded)) ?? [];
		const nodeHeight = NODE_HEIGHT + (hasNodeOverflowFooter(group, isExpanded) ? NODE_OVERFLOW_HEIGHT : 0);
		const childHeight = children.length ? (children.length - 1) * CLIENT_STEP + CLIENT_HEIGHT : 0;
		const contentHeight = Math.max(nodeHeight, childHeight);
		positions.push({
			id: node.id,
			x: 364,
			y: top + (contentHeight - nodeHeight) / 2,
			width: ONU_WIDTH,
			height: nodeHeight,
			parent: linkFor(snapshot, node.id)?.source ?? null,
		});
		children.forEach((client, index) => {
			positions.push({
				id: clientKey(node.id, client),
				x: 696,
				y: top + (contentHeight - childHeight) / 2 + index * CLIENT_STEP,
				width: CLIENT_WIDTH,
				height: CLIENT_HEIGHT,
				parent: node.id,
			});
		});
		top += contentHeight + ROW_GAP;
	}
	const controllerGroup = controller ? clients.get(controller.id) : undefined;
	const controllerExpanded = Boolean(controller && expanded?.has(controller.id));
	const localClients = controller
		? (controllerGroup?.clients.slice(0, clientDisplayLimit(controller.id, expanded)) ?? [])
		: [];
	const controllerHeight =
		CONTROLLER_HEIGHT + (hasNodeOverflowFooter(controllerGroup, controllerExpanded) ? NODE_OVERFLOW_HEIGHT : 0);
	const localClientsHeight = localClients.length ? 24 + (localClients.length - 1) * CLIENT_STEP + CLIENT_HEIGHT : 0;
	const controllerY = Math.max(28, (top - ROW_GAP - (controllerHeight + localClientsHeight)) / 2);
	if (controller) {
		positions.unshift({
			id: controller.id,
			x: 24,
			y: controllerY,
			width: CONTROLLER_WIDTH,
			height: controllerHeight,
			parent: null,
		});
		// Local AP associations are siblings of ONUs, not clients of an arbitrary ONU.
		localClients.forEach((client, index) => {
			positions.push({
				id: clientKey(controller.id, client),
				x: 24,
				y: controllerY + controllerHeight + 24 + index * CLIENT_STEP,
				width: CONTROLLER_WIDTH,
				height: CLIENT_HEIGHT,
				parent: controller.id,
			});
		});
	}
	return {
		positions,
		width: Math.max(760, ...positions.map((p) => p.x + p.width + 28)),
		height: Math.max(360, ...positions.map((p) => p.y + p.height + 28)),
	};
}

/**
 * Evidence ages are referenced to fttr.status, not the later aggregation time.
 * When receivedAtMs is supplied, elapsed time is anchored to local receipt time
 * plus the router-side (generated_at - sampled_at) delta so router/browser clock
 * skew never inflates displayed ages.
 */
export function measurementAge(
	snapshot: TopologyReply,
	age: number | null | undefined,
	now = Date.now() / 1000,
	receivedAtMs?: number | null,
): number | null {
	if (age == null) return null;
	const sampled = snapshot.sources.find((s) => s.id === "fttr.status")?.sampled_at ?? snapshot.generated_at;
	if (receivedAtMs != null && Number.isFinite(receivedAtMs)) {
		const routerOffset = Math.max(0, snapshot.generated_at - sampled);
		const clientElapsed = Math.max(0, now - receivedAtMs / 1000);
		return age + routerOffset + clientElapsed;
	}
	return age + Math.max(0, now - sampled);
}
