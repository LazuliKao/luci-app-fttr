// SPDX-License-Identifier: Apache-2.0
import type {
	TopologyClient,
	TopologyClientsReply,
	TopologyClientsRequest,
	TopologyNodeReply,
	TopologyNodeRequest,
	TopologyReply,
} from "../../api/generated/types";
import { clientKey, filterClients } from "./model";

export interface TopologyApi {
	getTopology(): Promise<TopologyReply>;
	getTopologyNode(request: TopologyNodeRequest): Promise<TopologyNodeReply>;
	getTopologyClients(request: TopologyClientsRequest): Promise<TopologyClientsReply>;
}
export type ClientResult = Extract<TopologyClientsReply, { status: "ok" }>;
export interface ClientState {
	clients: TopologyClient[];
	loading: boolean;
	error: string | null;
	result: ClientResult | null;
}
export interface DetailState {
	loading: boolean;
	error: string | null;
}
export interface ClientObservation {
	client: TopologyClient;
	snapshotId: string;
	sampledAt: number;
}
interface SearchInventory {
	snapshot: TopologyReply;
	loading: boolean;
	failed: number;
	parents: Map<string, { clients: Map<string, TopologyClient>; result: ClientResult }>;
}
/** Bound per-node client accumulation so repeated "Load more" cannot grow without limit. */
export const MAX_CLIENTS_PER_NODE = 2000;
const CLIENT_PAGE_SIZE = 100;
const MAX_CLIENT_PAGE_SIZE = 256;
const OBSERVATION_RETENTION_SECONDS = 120;
export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class TopologyStore {
	snapshot: TopologyReply | null;
	clients = new Map<string, ClientState>();
	details = new Map<string, DetailState>();
	error: string | null;
	refreshing = false;
	lastSuccess: Date | null;
	searchInventory: SearchInventory | null = null;
	private observations = new Map<string, Map<string, ClientObservation>>();
	private watched: { nodeId: string; key: string; observation: ClientObservation } | null = null;
	private dead = false;
	private epoch = 0;
	private cycle = 0;
	private pending: Promise<void> | null = null;
	private detailTasks = new Map<string, Promise<void>>();

	constructor(
		private api: TopologyApi,
		private changed: () => void,
		initial: TopologyReply | null = null,
		error: string | null = null,
	) {
		this.snapshot = initial;
		this.error = error;
		this.lastSuccess = initial ? new Date() : null;
	}
	private emit() {
		if (!this.dead) this.changed();
	}
	private current(snapshot: TopologyReply, epoch: number) {
		return !this.dead && this.snapshot === snapshot && this.epoch === epoch;
	}

	/** No overlapping polls; a failed refresh retains the entire successful view. */
	refresh(hydrateOnly = false, focusNodeId?: string | null): Promise<void> {
		if (this.dead) return Promise.resolve();
		if (this.pending) return this.pending;
		this.refreshing = true;
		this.emit();
		this.pending = this.runRefresh(hydrateOnly, focusNodeId).finally(() => {
			this.pending = null;
			this.refreshing = false;
			this.emit();
		});
		return this.pending;
	}
	private async runRefresh(hydrateOnly: boolean, focusNodeId?: string | null) {
		try {
			if (!hydrateOnly || !this.snapshot) {
				const snapshot = await this.api.getTopology();
				if (this.dead) return;
				this.snapshot = snapshot;
				this.epoch++;
				// Keep the last object previews visible while the new snapshot's
				// inventories load; only drop nodes that no longer exist.
				const live = new Set(snapshot.nodes.map((node) => node.id));
				for (const id of [...this.clients.keys()]) if (!live.has(id)) this.clients.delete(id);
				for (const [id, observations] of this.observations) {
					if (!live.has(id)) this.observations.delete(id);
					else
						for (const [key, observation] of observations)
							if (snapshot.generated_at - observation.sampledAt > OBSERVATION_RETENTION_SECONDS)
								observations.delete(key);
				}
				this.searchInventory = null;
				if (
					this.watched &&
					(!live.has(this.watched.nodeId) ||
						snapshot.generated_at - this.watched.observation.sampledAt > OBSERVATION_RETENTION_SECONDS)
				)
					this.watched = null;
				for (const state of this.clients.values()) state.loading = false;
				this.details = new Map();
				this.detailTasks.clear();
				this.lastSuccess = new Date();
				this.error = null;
				this.emit();
			}
			const snapshot = this.snapshot;
			if (!snapshot) return;
			const epoch = this.epoch;
			// Client inventories are heavier than the overview. Refresh all of them
			// every third poll and only the selected or not-yet-loaded node in between.
			this.cycle++;
			const refreshAll = this.cycle % 3 === 0;
			const ids = snapshot.nodes
				.map((node) => node.id)
				.filter((id) => refreshAll || id === focusNodeId || !this.clients.get(id)?.result);
			let index = 0;
			const worker = async () => {
				while (index < ids.length && this.current(snapshot, epoch)) {
					const id = ids[index++];
					if (id !== undefined) {
						// Keep expanded results while the user is browsing this gateway.
						const retained = id === focusNodeId ? this.clients.get(id)?.clients.length : undefined;
						await this.loadClients(id, false, retained);
					}
				}
			};
			await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker));
		} catch (error) {
			if (!this.dead) this.error = errorText(error);
		}
	}

	async loadClients(nodeId: string, more = false, retained = 0): Promise<void> {
		const snapshot = this.snapshot;
		if (!snapshot || this.dead || !snapshot.nodes.some((n) => n.id === nodeId)) return;
		const previous = this.clients.get(nodeId);
		if (previous?.loading) return;
		if (more && !previous?.result?.next_cursor) return;
		if (more && (previous?.clients.length ?? 0) >= MAX_CLIENTS_PER_NODE) return;
		if (more && previous?.result?.snapshot_id !== snapshot.snapshot_id) {
			retained = (previous?.clients.length ?? 0) + CLIENT_PAGE_SIZE;
			more = false;
		}
		const epoch = this.epoch;
		const state: ClientState = {
			clients: previous?.clients ?? [],
			result: previous?.result ?? null,
			loading: true,
			error: null,
		};
		this.clients.set(nodeId, state);
		this.emit();
		try {
			const previousCount = more ? state.clients.length : 0;
			const target = Math.min(MAX_CLIENTS_PER_NODE, Math.max(previousCount + CLIENT_PAGE_SIZE, retained));
			const unique = new Map((more ? state.clients : []).map((c) => [`${c.id}\u0000${c.interface}`, c]));
			let cursor = more ? previous?.result?.next_cursor : null;
			let remaining = target - previousCount;
			let reply: ClientResult;
			do {
				const limit = Math.min(MAX_CLIENT_PAGE_SIZE, remaining);
				const page = await this.api.getTopologyClients({
					node_id: nodeId,
					snapshot_id: snapshot.snapshot_id,
					limit,
					...(cursor ? { cursor } : {}),
				});
				if (!this.current(snapshot, epoch)) return;
				if (page.status === "error") throw new Error(page.code);
				if (page.snapshot_id !== snapshot.snapshot_id || page.parent_node_id !== nodeId)
					throw new Error("snapshot_mismatch");
				for (const c of page.clients) unique.set(`${c.id}\u0000${c.interface}`, c);
				cursor = page.next_cursor;
				reply = page;
				remaining -= limit;
			} while (cursor && remaining > 0);
			state.clients = [...unique.values()].slice(0, MAX_CLIENTS_PER_NODE);
			state.result = reply;
			this.remember(nodeId, state.clients, reply, snapshot);
		} catch (error) {
			if (this.current(snapshot, epoch)) state.error = errorText(error);
		} finally {
			if (this.current(snapshot, epoch)) {
				state.loading = false;
				this.emit();
			}
		}
	}

	/** Search cached RPC pages, including entries never opened in the sidebar. */
	async scanClients(): Promise<void> {
		const snapshot = this.snapshot;
		if (!snapshot || this.dead || this.searchInventory?.snapshot === snapshot) return;
		const epoch = this.epoch;
		const inventory: SearchInventory = { snapshot, loading: true, failed: 0, parents: new Map() };
		this.searchInventory = inventory;
		this.emit();
		let index = 0;
		const worker = async () => {
			while (this.current(snapshot, epoch)) {
				const nodeId = snapshot.nodes[index++]?.id;
				if (!nodeId) break;
				let cursor: string | null = null;
				let result: ClientResult | undefined;
				const clients = new Map<string, TopologyClient>();
				const cursors = new Set<string>();
				try {
					for (;;) {
						const page: TopologyClientsReply = await this.api.getTopologyClients({
							node_id: nodeId,
							snapshot_id: snapshot.snapshot_id,
							limit: MAX_CLIENT_PAGE_SIZE,
							...(cursor ? { cursor } : {}),
						});
						if (!this.current(snapshot, epoch)) return;
						if (
							page.status !== "ok" ||
							page.snapshot_id !== snapshot.snapshot_id ||
							page.parent_node_id !== nodeId
						)
							throw new Error("invalid search page");
						result = page;
						for (const client of page.clients) clients.set(clientKey(nodeId, client), client);
						cursor = page.next_cursor;
						if (!cursor) break;
						if (cursors.has(cursor) || !page.clients.length) throw new Error("invalid search cursor");
						cursors.add(cursor);
					}
				} catch {
					inventory.failed++;
				}
				if (result && this.current(snapshot, epoch)) {
					inventory.parents.set(nodeId, { clients, result });
					this.remember(nodeId, clients.values(), result, snapshot);
				}
			}
		};
		await Promise.all(Array.from({ length: Math.min(3, snapshot.nodes.length) }, worker));
		if (this.current(snapshot, epoch)) {
			inventory.loading = false;
			this.emit();
		}
	}

	searchMatches(query: string) {
		const inventory = this.searchInventory;
		if (!query.trim() || !inventory || inventory.snapshot !== this.snapshot) return [];
		return inventory.snapshot.nodes.flatMap((node) =>
			filterClients([...(inventory.parents.get(node.id)?.clients.values() ?? [])], query).map((client) => ({
				node,
				client,
			})),
		);
	}

	private remember(nodeId: string, clients: Iterable<TopologyClient>, result: ClientResult, snapshot: TopologyReply) {
		const memory = this.observations.get(nodeId) ?? new Map<string, ClientObservation>();
		for (const client of clients) {
			const sampledAt =
				result.sources.find((source) => source.id === client.source)?.sampled_at ?? snapshot.generated_at;
			const key = clientKey(nodeId, client);
			memory.delete(key);
			const observation = { client, sampledAt, snapshotId: result.snapshot_id };
			memory.set(key, observation);
			if (this.watched?.nodeId === nodeId && this.watched.key === key) this.watched.observation = observation;
		}
		for (const key of memory.keys()) {
			if (memory.size <= MAX_CLIENTS_PER_NODE) break;
			memory.delete(key);
		}
		this.observations.set(nodeId, memory);
	}

	watchClient(nodeId: string, key: string): void {
		const observation = this.clientObservation(nodeId, key);
		this.watched = observation ? { nodeId, key, observation } : null;
	}

	clientObservation(nodeId: string, key: string): ClientObservation | undefined {
		const search = this.searchInventory?.parents.get(nodeId);
		const hit = search?.clients.get(key);
		if (search && hit && this.snapshot) {
			const sampledAt =
				search.result.sources.find((source) => source.id === hit.source)?.sampled_at ??
				this.snapshot.generated_at;
			return { client: hit, snapshotId: search.result.snapshot_id, sampledAt };
		}
		const memory = this.observations.get(nodeId)?.get(key);
		if (memory) return memory;
		const state = this.clients.get(nodeId);
		const regular = state?.clients.find((client) => clientKey(nodeId, client) === key);
		const result = state?.result;
		if (regular && result && this.snapshot && result.snapshot_id === this.snapshot.snapshot_id)
			return {
				client: regular,
				snapshotId: this.snapshot.snapshot_id,
				sampledAt:
					result.sources.find((s) => s.id === regular.source)?.sampled_at ?? this.snapshot.generated_at,
			};
		if (this.watched?.nodeId === nodeId && this.watched.key === key) return this.watched.observation;
	}

	observationStatus(nodeId: string, observation: ClientObservation): "current" | "missing" | "previous" {
		const snapshotId = this.snapshot?.snapshot_id;
		if (observation.snapshotId === snapshotId) return "current";
		const search = this.searchInventory?.parents.get(nodeId)?.result;
		const result = search && !search.next_cursor ? search : this.clients.get(nodeId)?.result;
		if (!result || result.snapshot_id !== snapshotId || result.next_cursor) return "previous";
		const count =
			observation.client.relation === "associated_with"
				? result.associated_client_count
				: result.learned_host_count;
		return count == null ? "previous" : "missing";
	}

	recentMissing(nodeId: string): ClientObservation[] {
		return [...(this.observations.get(nodeId)?.values() ?? [])]
			.filter((entry) => this.observationStatus(nodeId, entry) === "missing")
			.sort((a, b) => b.sampledAt - a.sampledAt);
	}

	loadNode(nodeId: string): Promise<void> {
		const snapshot = this.snapshot;
		if (!snapshot || this.dead || !snapshot.nodes.some((n) => n.id === nodeId)) return Promise.resolve();
		const key = JSON.stringify([snapshot.snapshot_id, nodeId]);
		const running = this.detailTasks.get(key);
		if (running) return running;
		const epoch = this.epoch;
		const state = { loading: true, error: null as string | null };
		this.details.set(nodeId, state);
		this.emit();
		const task = (async () => {
			try {
				const reply = await this.api.getTopologyNode({ node_id: nodeId, snapshot_id: snapshot.snapshot_id });
				if (!this.current(snapshot, epoch)) return;
				if (reply.status === "error") throw new Error(reply.code);
				if (reply.snapshot_id !== snapshot.snapshot_id || reply.node.id !== nodeId)
					throw new Error("snapshot_mismatch");
				const index = snapshot.nodes.findIndex((n) => n.id === nodeId);
				if (index >= 0) snapshot.nodes[index] = reply.node;
			} catch (error) {
				if (this.current(snapshot, epoch)) state.error = errorText(error);
			} finally {
				this.detailTasks.delete(key);
				if (this.current(snapshot, epoch)) {
					state.loading = false;
					this.emit();
				}
			}
		})();
		this.detailTasks.set(key, task);
		return task;
	}
	destroy() {
		this.dead = true;
		this.epoch++;
		this.detailTasks.clear();
	}
}
