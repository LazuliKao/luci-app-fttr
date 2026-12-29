// SPDX-License-Identifier: Apache-2.0
// G6-backed FTTR topology canvas: renders clean HTML device cards inside an
// interactive AntV G6 viewport with theme-synchronized CSS variable palettes,
// subtle hover highlighting, and optional minimap navigation.

import { HoverActivate } from "@antv/g6/esm/behaviors/hover-activate";
import { ZoomCanvas } from "@antv/g6/esm/behaviors/zoom-canvas";
import { CanvasEvent, EdgeEvent, GraphEvent } from "@antv/g6/esm/constants";
import { CubicHorizontal } from "@antv/g6/esm/elements/edges/cubic-horizontal";
import { CubicVertical } from "@antv/g6/esm/elements/edges/cubic-vertical";
import { Polyline } from "@antv/g6/esm/elements/edges/polyline";
import { HTML as G6HtmlNode } from "@antv/g6/esm/elements/nodes/html";
import { Minimap } from "@antv/g6/esm/plugins/minimap";
import { register } from "@antv/g6/esm/registry/register";
import { Graph as G6Graph } from "@antv/g6/esm/runtime/graph";
import type { EdgeData, NodeData } from "@antv/g6/esm/spec";
import { dark, light } from "@antv/g6/esm/themes";
import { ArrangeDrawOrder } from "@antv/g6/esm/transforms/arrange-draw-order";
import { CollapseExpandCombo } from "@antv/g6/esm/transforms/collapse-expand-combo";
import { CollapseExpandNode } from "@antv/g6/esm/transforms/collapse-expand-node";
import { GetEdgeActualEnds } from "@antv/g6/esm/transforms/get-edge-actual-ends";
import { UpdateRelatedEdge } from "@antv/g6/esm/transforms/update-related-edge";
import type { ElementType, IElementEvent } from "@antv/g6/esm/types";
import type { TopologyClient, TopologyNode, TopologyReply } from "../../api/generated/types";
import { TOPOLOGY_ICONS } from "./icons";
import {
	clientDisplayLimit,
	clientKey,
	hasNodeOverflowFooter,
	layout,
	linkFor,
	nodeAddresses,
	observedCount,
	type Selection,
} from "./model";
import { clientCard, nodeCard, nodeTone, type Tone } from "./presentation";
import type { ClientState } from "./store";

// Register only the minimal G6 ESM extensions required by the FTTR topology view.
let registered = false;
function ensureRegistered() {
	if (registered) return;
	registered = true;
	register("node", "html", G6HtmlNode);
	register("edge", "cubic-horizontal", CubicHorizontal);
	register("edge", "cubic-vertical", CubicVertical);
	register("edge", "polyline", Polyline);
	register("behavior", "zoom-canvas", ZoomCanvas);
	register("behavior", "hover-activate", HoverActivate);
	register("plugin", "minimap", Minimap);
	register("transform", "update-related-edges", UpdateRelatedEdge);
	register("transform", "collapse-expand-node", CollapseExpandNode);
	register("transform", "collapse-expand-combo", CollapseExpandCombo);
	register("transform", "get-edge-actual-ends", GetEdgeActualEnds);
	register("transform", "arrange-draw-order", ArrangeDrawOrder);
	register("theme", "light", light);
	register("theme", "dark", dark);
}

export interface TopologyPalette {
	dark: boolean;
	backdrop: string;
	nodeFill: string;
	nodeStroke: string;
	text: string;
	muted: string;
	edge: string;
	selected: string;
	labelBackground: string;
	success: string;
	warning: string;
	danger: string;
	info: string;
	neutral: string;
	mono: string;
}

export function parseColor(value: string): [number, number, number, number] | null {
	const match = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/i);
	if (!match) return null;
	let alpha = match[4] === undefined ? 1 : Number.parseFloat(match[4]);
	if (match[4]?.endsWith("%")) alpha /= 100;
	return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
}

function withAlpha(color: string, alpha: number): string {
	const parsed = parseColor(color);
	if (!parsed) return color;
	return `rgba(${parsed[0]}, ${parsed[1]}, ${parsed[2]}, ${alpha})`;
}

export function luminance([r, g, b]: [number, number, number, number]): number {
	const channel = (value: number) => {
		const c = value / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function effectiveBackground(element: Element): [number, number, number, number] | null {
	let current: Element | null = element;
	while (current) {
		const color = parseColor(getComputedStyle(current).backgroundColor);
		if (color && color[3] > 0.5) return color;
		current = current.parentElement;
	}
	return null;
}

function normalizeCanvasColor(computed: string, fallback: string): string {
	if (!computed || computed === "transparent") return fallback;
	const parsed = parseColor(computed);
	if (parsed) return parsed[3] <= 0.01 ? fallback : computed;
	if (typeof document === "undefined") return computed;
	const canvas = document.createElement("canvas");
	canvas.width = 1;
	canvas.height = 1;
	const ctx = canvas.getContext("2d");
	if (!ctx) return computed;
	ctx.clearRect(0, 0, 1, 1);
	ctx.fillStyle = computed;
	ctx.fillRect(0, 0, 1, 1);
	const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
	return a === 0 ? fallback : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
}

function resolveCssColor(
	host: Element,
	expression: string,
	property: "color" | "backgroundColor",
	fallback: string,
): string {
	const probe = (<span style="display:none" />) as HTMLElement;
	probe.style[property] = expression;
	host.appendChild(probe);
	const computed = getComputedStyle(probe)[property];
	probe.remove();
	return normalizeCanvasColor(computed, fallback);
}

export function readPalette(element: Element): TopologyPalette {
	const root = document.documentElement;
	const background = effectiveBackground(element);
	const hinted =
		root.getAttribute("data-darkmode") === "true" ||
		root.getAttribute("data-argon-mode") === "dark" ||
		root.getAttribute("data-theme") === "dark" ||
		document.body?.getAttribute("data-darkmode") === "true" ||
		document.body?.getAttribute("data-theme") === "dark" ||
		document.body?.classList.contains("dark-mode") === true;
	const rawTextColor = getComputedStyle(element).color;
	const textColor =
		rawTextColor && rawTextColor !== "currentColor"
			? rawTextColor
			: hinted
				? "rgba(255, 255, 255, 0.85)"
				: "rgba(0, 0, 0, 0.85)";
	const backdropFallback = background
		? `rgba(${background[0]}, ${background[1]}, ${background[2]}, ${background[3]})`
		: textColor;
	const backdrop = resolveCssColor(element, "var(--fttr-inset)", "backgroundColor", backdropFallback);
	const backdropParsed = parseColor(backdrop) ?? background;
	const isDark = backdropParsed ? luminance(backdropParsed) < 0.35 : hinted;
	const nodeFill = resolveCssColor(element, "var(--fttr-surface)", "backgroundColor", backdrop);
	const text = resolveCssColor(element, "var(--fttr-text)", "color", textColor);
	const baseBorder = resolveCssColor(element, "var(--fttr-border)", "color", withAlpha(text, 0.2));
	const nodeStroke = resolveCssColor(element, "var(--fttr-border-2)", "color", baseBorder);
	const muted = resolveCssColor(element, "var(--fttr-muted)", "color", withAlpha(text, 0.65));
	const selected = resolveCssColor(element, "var(--fttr-accent)", "color", text);
	const edge = withAlpha(selected, isDark ? 0.85 : 0.72);
	const success = resolveCssColor(element, "var(--fttr-good)", "color", text);
	const warning = resolveCssColor(element, "var(--fttr-warn)", "color", text);
	const danger = resolveCssColor(element, "var(--fttr-danger)", "color", text);
	const mono = getComputedStyle(element).getPropertyValue("--fttr-mono").trim() || "ui-monospace, monospace";
	return {
		dark: isDark,
		backdrop,
		nodeFill,
		nodeStroke,
		text,
		muted,
		edge,
		selected,
		labelBackground: withAlpha(nodeFill, 0.94),
		success,
		warning,
		danger,
		info: muted,
		neutral: muted,
		mono,
	};
}

export function samePalette(a: TopologyPalette, b: TopologyPalette): boolean {
	return (Object.keys(a) as (keyof TopologyPalette)[]).every((key) => a[key] === b[key]);
}

export type StatusFilter = "all" | "online" | "attention" | "offline";

export interface GraphFilter {
	query: string;
	status: StatusFilter;
}

function matchesStatus(node: TopologyNode, snapshot: TopologyReply, status: StatusFilter): boolean {
	if (status === "all") return true;
	const tone = nodeTone(node, snapshot);
	if (status === "online") return tone === "success" || tone === "info";
	if (status === "attention") return tone === "warning" || tone === "danger";
	return tone === "neutral";
}

function matchesQuery(text: string, values: Array<string | null | undefined>): boolean {
	if (!text) return true;
	return values.some((value) => value?.toLowerCase().includes(text));
}

function nodeMatchesFilter(node: TopologyNode, snapshot: TopologyReply, filter: GraphFilter): boolean {
	if (!matchesStatus(node, snapshot, filter.status)) return false;
	const query = filter.query.trim().toLowerCase();
	if (!query) return true;
	const detail = node.detail;
	return matchesQuery(query, [
		node.id,
		node.label,
		detail.model,
		...nodeAddresses(node),
		...(detail.kind === "onu" ? [detail.serial_number, detail.vendor, detail.extensions.hl202?.mac] : []),
	]);
}

export function countFilteredNodes(snapshot: TopologyReply, filter: GraphFilter): { matched: number; total: number } {
	const total = snapshot.nodes.length;
	const hasFilter = Boolean(filter.query.trim()) || filter.status !== "all";
	if (!hasFilter) return { matched: total, total };
	let matched = 0;
	for (const node of snapshot.nodes) {
		if (nodeMatchesFilter(node, snapshot, filter)) matched++;
	}
	return { matched, total };
}

function clientMatchesFilter(client: TopologyClient, filter: GraphFilter): boolean {
	if (filter.status !== "all" && filter.status !== "online") return false;
	const query = filter.query.trim().toLowerCase();
	if (!query) return true;
	return matchesQuery(query, [client.hostname, client.mac, client.interface, ...client.addresses]);
}

function buildNodeElement(
	id: string,
	node: TopologyNode | undefined,
	client: { parent: string; client: TopologyClient } | undefined,
	snapshot: TopologyReply,
	clientState: ClientState | undefined,
	selected: boolean,
	dimmed: boolean,
	expanded: boolean,
): HTMLElement {
	const tone: Tone = node ? nodeTone(node, snapshot) : "neutral";
	const kindClass = node?.detail.kind === "controller" ? "is-controller" : client ? "is-client" : "is-onu";
	const overflowFooter = (() => {
		if (!node || !hasNodeOverflowFooter(clientState, expanded)) return null;
		if (clientState?.error) {
			return <div class="topo-card-overflow is-warn">{_("Objects unavailable")}</div>;
		}
		const total = observedCount(clientState);
		const limit = clientDisplayLimit(node.id, expanded ? new Set([node.id]) : undefined);
		const shown = Math.min(clientState?.clients.length ?? 0, limit);
		const chevron = <span class="topo-overflow-chevron" aria-hidden="true" />;
		chevron.innerHTML = TOPOLOGY_ICONS.chevronRight;
		return (
			<button
				type="button"
				class={`topo-card-overflow is-interactive ${expanded ? "is-expanded" : ""}`}
				data-topo-expand={node.id}
				aria-expanded={String(expanded)}
				title={expanded ? _("Show fewer clients on canvas") : _("Show more clients on canvas")}
			>
				<span class="topo-card-overflow-label">
					{chevron}
					<span>{expanded ? _("Collapse clients") : _("Expand clients")}</span>
				</span>
				<span class="topo-card-overflow-count">
					{`${shown}/${total}${clientState?.result?.next_cursor ? "+" : ""}`}
				</span>
			</button>
		);
	})();
	return (
		<div
			class={`topo-graph-card topo-${tone} ${kindClass} ${selected ? "is-selected" : ""} ${dimmed ? "is-dimmed" : ""}`}
			data-topo-id={id}
			style="width:100%;height:100%"
		>
			{node ? nodeCard(node, snapshot, overflowFooter) : client ? clientCard(client.client) : null}
		</div>
	);
}

export interface TopologyGraph {
	update(
		snapshot: TopologyReply,
		clients: ReadonlyMap<string, ClientState>,
		selected: Selection,
		filter?: GraphFilter,
		expanded?: ReadonlySet<string>,
	): void;
	setPalette(palette: TopologyPalette): void;
	setMinimap(enabled: boolean): void;
	fit(): void;
	zoom(factor: number): void;
	reset(): void;
	focusNode(id: string): boolean;
	setPanning(enabled: boolean): void;
	destroy(): void;
}

export function createTopologyGraph(
	container: HTMLElement,
	onSelect: (selection: Selection) => void,
	onScale?: (scale: number) => void,
	initialPalette?: TopologyPalette,
	onToggleExpand?: (nodeId: string) => void,
): TopologyGraph {
	ensureRegistered();

	let palette = initialPalette ?? readPalette(container);
	let dead = false;
	let rendered = false;
	let fitting = false;
	let userAdjusted = false;
	let panEnabled = false;
	let minimapEnabled = false;
	let lastWidth = 0;
	let lastHeight = 0;
	let lastSignature = "";
	let lastSnapshot: TopologyReply | null = null;
	let lastClients: ReadonlyMap<string, ClientState> = new Map();
	let lastSelected: Selection = { kind: "node", id: "" };
	let lastFilter: GraphFilter = { query: "", status: "all" };
	let lastExpanded: ReadonlySet<string> = new Set();
	let selectionLookup = new Map<string, Selection>();
	let toneLookup = new Map<string, Tone>();
	let queue: Promise<void> = Promise.resolve();

	const width = Math.max(container.clientWidth || 800, 320);
	const height = Math.max(container.clientHeight || 500, 320);

	const minimapPlugin = () => ({
		type: "minimap",
		key: "minimap",
		className: "topo-minimap",
		size: [144, 88] as [number, number],
		padding: 8,
		position: "right-bottom" as const,
		containerStyle: {
			left: "auto",
			top: "auto",
			right: "10px",
			bottom: "10px",
			background: withAlpha(palette.nodeFill, 0.9),
			backdropFilter: "blur(8px)",
			border: `1px solid ${palette.nodeStroke}`,
			borderRadius: "6px",
			boxShadow: `0 2px 10px ${withAlpha(palette.text, palette.dark ? 0.28 : 0.08)}`,
			overflow: "hidden",
		},
		maskStyle: {
			border: `1px solid ${palette.selected}`,
			background: withAlpha(palette.selected, 0.12),
		},
		shape: (
			id: string,
			elementType: ElementType,
			element: { getShape: (name: string) => { cloneNode: () => unknown } },
		) => {
			if (elementType === "edge") return element.getShape("key").cloneNode();
			const rect = element.getShape("key-container").cloneNode() as {
				style: Record<string, unknown>;
			};
			const tone = toneLookup.get(id) ?? "neutral";
			rect.style.opacity = 0.9;
			rect.style.fill = palette[tone];
			rect.style.fillOpacity = 0.22;
			rect.style.stroke = palette[tone];
			rect.style.lineWidth = 1;
			rect.style.radius = 4;
			return rect;
		},
	});

	const edgeStateOptions = () => ({
		state: {
			active: {
				stroke: palette.selected,
				strokeOpacity: 1,
				lineWidth: 2.5,
				zIndex: 4,
			},
			inactive: {
				stroke: palette.edge,
				strokeOpacity: palette.dark ? 0.5 : 0.4,
				labelOpacity: 0.65,
				opacity: 1,
			},
		},
	});

	const nodeStateOptions = () => ({
		state: {
			active: { zIndex: 3 },
			inactive: { opacity: palette.dark ? 0.7 : 0.6 },
		},
	});

	const graph = new G6Graph({
		container,
		width,
		height,
		theme: palette.dark ? "dark" : "light",
		animation: false,
		padding: 24,
		zoomRange: [0.15, 2.5],
		edge: edgeStateOptions(),
		node: nodeStateOptions(),
		behaviors: [
			{
				type: "zoom-canvas",
				key: "wheel-zoom",
				preventDefault: true,
				sensitivity: 0.45,
			},
			{
				type: "hover-activate",
				key: "hover",
				degree: 1,
				state: "active",
				inactiveState: "inactive",
				animation: false,
				enable: (event: { pointerType?: string }) =>
					event.pointerType !== "touch" &&
					(typeof window === "undefined" || window.matchMedia("(hover: hover)").matches),
			},
		],
		plugins: minimapEnabled ? [minimapPlugin()] : [],
	});

	const onWheel = (event: WheelEvent) => {
		event.preventDefault();
		// G6's HTML node overlay sits above the canvas and doesn't forward wheel events.
		if (!(event.target instanceof HTMLCanvasElement)) {
			const box = container.getBoundingClientRect();
			const clamped = Math.max(-120, Math.min(120, event.deltaY));
			const ratio = Math.exp(-clamped * 0.0006);
			const origin: [number, number] = [event.clientX - box.left, event.clientY - box.top];
			void enqueue(async () => {
				userAdjusted = true;
				await graph.zoomBy(ratio, false, origin);
				emitScale();
			});
		}
	};
	const activePointers = new Map<number, { x: number; y: number }>();
	let movedDistance = 0;
	let dragging = false;
	let suppressClick = false;

	const onPointerDown = (event: PointerEvent) => {
		if (event.pointerType === "touch") return;
		if (event.pointerType === "mouse" && event.button !== 0) return;
		if ((event.target as Element | null)?.closest(".topo-minimap")) return;
		activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (activePointers.size === 1) {
			movedDistance = 0;
			dragging = false;
			suppressClick = false;
		} else {
			dragging = false;
			container.classList.remove("is-panning");
		}
	};
	const onPointerMove = (event: PointerEvent) => {
		if (event.pointerType === "touch") return;
		if (!activePointers.has(event.pointerId)) return;
		const prev = activePointers.get(event.pointerId);
		if (!prev) return;
		const dx = event.clientX - prev.x;
		const dy = event.clientY - prev.y;
		activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (activePointers.size !== 1) return;
		movedDistance += Math.hypot(dx, dy);
		if (!dragging && movedDistance > 7) {
			dragging = true;
			container.classList.add("is-panning");
			try {
				container.setPointerCapture(event.pointerId);
			} catch {
				// Pointer may already be released.
			}
		}
		if (dragging && (dx !== 0 || dy !== 0)) {
			userAdjusted = true;
			void graph.translateBy([dx, dy], false);
		}
	};
	const endPan = (event: PointerEvent) => {
		if (event.pointerType === "touch") return;
		if (!activePointers.delete(event.pointerId)) return;
		if (activePointers.size === 0 && dragging) {
			suppressClick = true;
			dragging = false;
			container.classList.remove("is-panning");
			try {
				if (container.hasPointerCapture(event.pointerId)) container.releasePointerCapture(event.pointerId);
			} catch {
				// Ignore if already released.
			}
		}
	};

	let activeTouchId: number | null = null;
	let lastTouchX = 0;
	let lastTouchY = 0;
	let touchMoved = 0;
	let touchDragging = false;
	let lastPinchDist: number | null = null;
	let pinchRafId = 0;
	let pendingPinchRatio = 1;
	let pendingPinchOrigin: [number, number] | null = null;
	const cancelPinchRaf = () => {
		if (pinchRafId) {
			cancelAnimationFrame(pinchRafId);
			pinchRafId = 0;
		}
		pendingPinchRatio = 1;
		pendingPinchOrigin = null;
	};
	const resetTouchPan = () => {
		activeTouchId = null;
		touchMoved = 0;
		touchDragging = false;
		lastPinchDist = null;
		cancelPinchRaf();
		container.classList.remove("is-panning");
	};
	const findTouch = (touches: TouchList, id: number): Touch | undefined => {
		for (let i = 0; i < touches.length; i++) {
			const t = touches[i];
			if (t && t.identifier === id) return t;
		}
		return undefined;
	};
	const pinchDistance = (t0: Touch, t1: Touch) => Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
	const flushPinchZoom = () => {
		pinchRafId = 0;
		if (dead || !pendingPinchOrigin || Math.abs(pendingPinchRatio - 1) <= 0.002) {
			pendingPinchRatio = 1;
			pendingPinchOrigin = null;
			return;
		}
		const ratio = Math.max(0.85, Math.min(1.18, pendingPinchRatio));
		const origin = pendingPinchOrigin;
		pendingPinchRatio = 1;
		pendingPinchOrigin = null;
		userAdjusted = true;
		void graph.zoomBy(ratio, false, origin).then(() => {
			emitScale();
		});
	};
	const onTouchStart = (event: TouchEvent) => {
		if (!panEnabled) return;
		const target = event.target as Element | null;
		if (target?.closest(".topo-minimap") || target?.closest(".topo-pan-toggle")) return;
		if (event.touches.length === 2) {
			const t0 = event.touches[0];
			const t1 = event.touches[1];
			activeTouchId = null;
			touchDragging = false;
			cancelPinchRaf();
			container.classList.remove("is-panning");
			lastPinchDist = t0 && t1 ? pinchDistance(t0, t1) : null;
			return;
		}
		if (event.touches.length !== 1) {
			resetTouchPan();
			return;
		}
		const touch = event.touches[0];
		if (!touch) return;
		lastPinchDist = null;
		cancelPinchRaf();
		activeTouchId = touch.identifier;
		lastTouchX = touch.clientX;
		lastTouchY = touch.clientY;
		touchMoved = 0;
		touchDragging = false;
		suppressClick = false;
	};
	const onTouchMove = (event: TouchEvent) => {
		if (!panEnabled) return;
		if (event.touches.length === 2) {
			const t0 = event.touches[0];
			const t1 = event.touches[1];
			if (!t0 || !t1) return;
			event.preventDefault();
			const dist = pinchDistance(t0, t1);
			if (lastPinchDist && lastPinchDist > 20 && dist > 20) {
				const rawRatio = dist / lastPinchDist;
				if (Math.abs(rawRatio - 1) > 0.006) {
					lastPinchDist = dist;
					const damped = Math.max(0.92, Math.min(1.08, 1 + (rawRatio - 1) * 0.65));
					const box = container.getBoundingClientRect();
					const ox = Math.max(0, Math.min(box.width, (t0.clientX + t1.clientX) / 2 - box.left));
					const oy = Math.max(0, Math.min(box.height, (t0.clientY + t1.clientY) / 2 - box.top));
					pendingPinchRatio *= damped;
					pendingPinchOrigin = [ox, oy];
					if (!pinchRafId) pinchRafId = requestAnimationFrame(flushPinchZoom);
				}
			} else {
				lastPinchDist = dist;
			}
			return;
		}
		if (activeTouchId === null || event.touches.length !== 1) return;
		const touch = findTouch(event.touches, activeTouchId);
		if (!touch) return;
		event.preventDefault();
		const dx = touch.clientX - lastTouchX;
		const dy = touch.clientY - lastTouchY;
		lastTouchX = touch.clientX;
		lastTouchY = touch.clientY;
		touchMoved += Math.hypot(dx, dy);
		if (!touchDragging && touchMoved > 7) {
			touchDragging = true;
			container.classList.add("is-panning");
		}
		if (touchDragging && (dx !== 0 || dy !== 0)) {
			userAdjusted = true;
			void graph.translateBy([dx, dy], false);
		}
	};
	const onTouchEnd = (event: TouchEvent) => {
		if (event.touches.length < 2) {
			lastPinchDist = null;
			cancelPinchRaf();
		}
		if (activeTouchId === null) return;
		if (event.touches.length > 0 && findTouch(event.touches, activeTouchId)) return;
		if (touchDragging) suppressClick = true;
		resetTouchPan();
	};
	const onClickCapture = (event: MouseEvent) => {
		if (!suppressClick) return;
		suppressClick = false;
		event.preventDefault();
		event.stopPropagation();
	};
	const onCardClick = (event: MouseEvent) => {
		const expandBtn = (event.target as Element | null)?.closest<HTMLElement>("[data-topo-expand]");
		if (expandBtn?.dataset.topoExpand) {
			event.stopPropagation();
			onToggleExpand?.(expandBtn.dataset.topoExpand);
			return;
		}
		const card = (event.target as Element | null)?.closest<HTMLElement>("[data-topo-id]");
		if (!card?.dataset.topoId) return;
		const target = selectionLookup.get(card.dataset.topoId);
		if (target) onSelect(target);
	};
	const onCardDblClick = (event: MouseEvent) => {
		if ((event.target as Element | null)?.closest("[data-topo-expand]")) return;
		const card = (event.target as Element | null)?.closest<HTMLElement>("[data-topo-id]");
		const id = card?.dataset.topoId;
		if (!id || !selectionLookup.has(id)) return;
		void enqueue(async () => {
			userAdjusted = true;
			await graph.focusElement(id, { duration: 220 });
		});
	};

	container.addEventListener("pointerdown", onPointerDown);
	container.addEventListener("pointermove", onPointerMove);
	container.addEventListener("pointerup", endPan);
	container.addEventListener("pointercancel", endPan);
	container.addEventListener("lostpointercapture", endPan);
	container.addEventListener("touchstart", onTouchStart, { passive: true });
	container.addEventListener("touchmove", onTouchMove, { passive: false });
	container.addEventListener("touchend", onTouchEnd);
	container.addEventListener("touchcancel", onTouchEnd);
	container.addEventListener("click", onClickCapture, true);
	container.addEventListener("click", onCardClick);
	container.addEventListener("dblclick", onCardDblClick);
	container.addEventListener("wheel", onWheel, { passive: false });

	const emitScale = () => {
		if (!dead) onScale?.(graph.getZoom());
	};

	graph.on(GraphEvent.AFTER_TRANSFORM, () => {
		if (!fitting) userAdjusted = true;
		emitScale();
	});

	graph.on(CanvasEvent.DBLCLICK, () => {
		void enqueue(async () => {
			userAdjusted = false;
			if (rendered) await autoFit(true);
		});
	});

	graph.on(EdgeEvent.CLICK, (event: IElementEvent) => {
		const edgeIdValue = String(event.target.id);
		const edge = graph.getEdgeData(edgeIdValue);
		if (!edge?.target) return;
		const target = selectionLookup.get(String(edge.target));
		if (target) onSelect(target);
	});

	const enqueue = (task: () => Promise<void>): Promise<void> => {
		queue = queue
			.then(async () => {
				if (!dead) await task();
			})
			.catch(() => {
				// Ignore transient errors on destroyed/updating graphs.
			});
		return queue;
	};

	const autoFit = async (full = false) => {
		fitting = true;
		try {
			graph.setOptions({ padding: minimapEnabled ? [24, 24, 108, 24] : 24 });
			await graph.zoomTo(1, false);
			await graph.fitCenter(false);
			await graph.fitView({ when: "overflow", direction: "both" }, false);
			if (!full && graph.getZoom() < 0.5) {
				await graph.zoomTo(0.5, false);
				await graph.fitCenter(false);
			}
			emitScale();
		} finally {
			fitting = false;
		}
	};

	const redraw = async (
		snapshot: TopologyReply,
		clients: ReadonlyMap<string, ClientState>,
		selected: Selection,
		filter: GraphFilter,
		expanded: ReadonlySet<string>,
	) => {
		const data = layout(snapshot, clients, expanded);
		const byId = new Map(data.positions.map((p) => [p.id, p]));
		const nodesMap = new Map(snapshot.nodes.map((n) => [n.id, n]));
		const objectsMap = new Map(
			[...clients].flatMap(([parent, state]) =>
				state.clients
					.slice(0, clientDisplayLimit(parent, expanded))
					.map((client) => [clientKey(parent, client), { parent, client }] as const),
			),
		);

		const nextSelectionLookup = new Map<string, Selection>();
		const nextToneLookup = new Map<string, Tone>();
		const g6Nodes: NodeData[] = [];
		const g6Edges: EdgeData[] = [];
		const selectedId = selected.id;
		const selectedPathTargets = new Set<string>([selectedId]);
		if (selected.kind === "client" && selected.parent) selectedPathTargets.add(selected.parent);
		const hasFilter = Boolean(filter.query.trim()) || filter.status !== "all";

		for (const p of data.positions) {
			const node = nodesMap.get(p.id);
			const object = objectsMap.get(p.id);
			if (!node && !object) continue;

			const tone: Tone = node ? nodeTone(node, snapshot) : "neutral";
			nextToneLookup.set(p.id, tone);
			nextSelectionLookup.set(
				p.id,
				node ? { kind: "node", id: node.id } : { kind: "client", parent: object?.parent ?? "", id: p.id },
			);

			const matches = node
				? nodeMatchesFilter(node, snapshot, filter)
				: object
					? clientMatchesFilter(object.client, filter)
					: true;

			const el = buildNodeElement(
				p.id,
				node,
				object,
				snapshot,
				node ? clients.get(node.id) : undefined,
				selectedId === p.id,
				hasFilter && !matches,
				Boolean(node && expanded.has(node.id)),
			);

			g6Nodes.push({
				id: p.id,
				type: "html",
				style: {
					x: p.x + p.width / 2,
					y: p.y + p.height / 2,
					size: [p.width, p.height],
					dx: -p.width / 2,
					dy: -p.height / 2,
					innerHTML: el,
					cursor: "pointer",
					zIndex: selectedId === p.id ? 3 : 1,
					ports: [
						{ key: "left", placement: [0, 0.5] },
						{ key: "right", placement: [1, 0.5] },
						{ key: "top", placement: [0.5, 0] },
						{ key: "bottom", placement: [0.5, 1] },
					],
				},
			});
		}

		for (const target of data.positions) {
			const source = target.parent ? byId.get(target.parent) : null;
			if (!source) continue;
			const object = objectsMap.get(target.id);
			const targetNode = nodesMap.get(target.id);
			const isVertical = target.x === source.x;
			const isSelected = selectedPathTargets.has(target.id);
			const tone = nextToneLookup.get(target.id) ?? "neutral";

			if (object) {
				const isAssociated = object.client.relation === "associated_with";
				g6Edges.push({
					id: `edge:${target.id}`,
					source: source.id,
					target: target.id,
					type: isVertical ? "cubic-vertical" : "cubic-horizontal",
					style: {
						sourcePort: isVertical ? "bottom" : "right",
						targetPort: isVertical ? "top" : "left",
						stroke: isSelected ? palette.selected : isAssociated ? palette.success : palette.edge,
						strokeOpacity: isSelected ? 1 : isAssociated ? 0.9 : 1,
						lineWidth: isSelected ? 2 : 1.25,
						lineDash: isAssociated ? [2, 4] : [4, 4],
						cursor: "pointer",
						zIndex: isSelected ? 4 : 0,
						endArrow: false,
						labelText: isAssociated ? _("Wi-Fi") : undefined,
						labelAutoRotate: false,
						labelFill: isSelected ? palette.selected : isAssociated ? palette.success : palette.muted,
						labelFontFamily: palette.mono,
						labelFontSize: 10,
						labelBackground: isAssociated,
						labelBackgroundFill: palette.labelBackground,
						labelBackgroundStroke: isSelected
							? withAlpha(palette.selected, 0.5)
							: withAlpha(isAssociated ? palette.success : palette.nodeStroke, 0.45),
						labelBackgroundLineWidth: 0.75,
						labelBackgroundRadius: 3,
						labelPadding: [1, 4],
					},
				});
			} else if (targetNode) {
				const link = linkFor(snapshot, targetNode.id);
				const isOffline = targetNode.detail.kind === "onu" && targetNode.detail.registration === null;
				const edgeLabel = link?.data_interface ?? (isOffline ? _("Binding only") : undefined);
				const edgeColor = isSelected
					? palette.selected
					: isOffline
						? withAlpha(palette.selected, 0.38)
						: tone === "warning" || tone === "danger"
							? palette[tone]
							: palette.edge;

				g6Edges.push({
					id: `edge:${target.id}`,
					source: source.id,
					target: target.id,
					type: "cubic-horizontal",
					style: {
						sourcePort: "right",
						targetPort: "left",
						curvePosition: 0.48,
						stroke: edgeColor,
						strokeOpacity: isSelected ? 1 : isOffline ? 0.85 : 1,
						lineWidth: isSelected ? 2.5 : 1.75,
						lineDash: isOffline ? [5, 4] : 0,
						cursor: "pointer",
						zIndex: isSelected ? 4 : 1,
						endArrow: false,
						labelText: edgeLabel,
						labelAutoRotate: false,
						labelFill: isSelected ? palette.selected : palette.muted,
						labelFontFamily: palette.mono,
						labelFontSize: 10,
						labelBackground: Boolean(edgeLabel),
						labelBackgroundFill: palette.labelBackground,
						labelBackgroundStroke: isSelected
							? withAlpha(palette.selected, 0.5)
							: withAlpha(palette.nodeStroke, 0.6),
						labelBackgroundLineWidth: 0.75,
						labelBackgroundRadius: 3,
						labelPadding: [1, 4],
					},
				});
			}
		}

		selectionLookup = nextSelectionLookup;
		toneLookup = nextToneLookup;

		const signature = JSON.stringify({
			width: data.width,
			height: data.height,
			selectedId,
			palette,
			filter,
			expanded: [...expanded].sort(),
			nodes: g6Nodes.map((n) => [
				n.id,
				n.style?.x,
				n.style?.y,
				(n.style?.innerHTML as HTMLElement | undefined)?.outerHTML ?? "",
			]),
			edges: g6Edges.map((e) => [e.id, e.style?.stroke, e.style?.labelText, e.style?.lineWidth]),
		});

		if (rendered && signature === lastSignature) return;
		lastSignature = signature;

		fitting = true;
		try {
			graph.setData({ nodes: g6Nodes, edges: g6Edges });
			if (!rendered) {
				await graph.render();
				rendered = true;
			} else {
				await graph.draw();
			}
		} finally {
			fitting = false;
		}

		if (!userAdjusted && (lastWidth === 0 || data.width !== lastWidth || data.height !== lastHeight)) {
			await autoFit(false);
		}
		lastWidth = data.width;
		lastHeight = data.height;
	};

	const resizeTarget = container.parentElement ?? container;
	const observer = new ResizeObserver(() => {
		if (dead || !resizeTarget.clientWidth || !resizeTarget.clientHeight) return;
		void enqueue(async () => {
			fitting = true;
			try {
				graph.resize(resizeTarget.clientWidth, resizeTarget.clientHeight);
			} finally {
				fitting = false;
			}
			if (rendered && !userAdjusted) await autoFit(false);
		});
	});
	observer.observe(resizeTarget);

	return {
		update(snapshot, clients, selected, filter = { query: "", status: "all" }, expanded = new Set()) {
			lastSnapshot = snapshot;
			lastClients = clients;
			lastSelected = selected;
			lastFilter = filter;
			lastExpanded = new Set(expanded);
			void enqueue(() => redraw(snapshot, clients, selected, filter, lastExpanded));
		},
		setPalette(next) {
			if (samePalette(palette, next)) return;
			palette = next;
			void enqueue(async () => {
				graph.setTheme(palette.dark ? "dark" : "light");
				graph.setOptions({
					edge: edgeStateOptions(),
					node: nodeStateOptions(),
				});
				if (minimapEnabled) graph.setPlugins([minimapPlugin()]);
				if (lastSnapshot) await redraw(lastSnapshot, lastClients, lastSelected, lastFilter, lastExpanded);
			});
		},
		setMinimap(enabled) {
			if (minimapEnabled === enabled) return;
			minimapEnabled = enabled;
			void enqueue(async () => {
				graph.setPlugins(enabled ? [minimapPlugin()] : []);
				if (rendered && !userAdjusted) await autoFit(false);
			});
		},
		fit() {
			void enqueue(async () => {
				userAdjusted = false;
				if (rendered) await autoFit(true);
			});
		},
		zoom(factor) {
			void enqueue(async () => {
				userAdjusted = true;
				await graph.zoomBy(factor, { duration: 120 });
				emitScale();
			});
		},
		reset() {
			void enqueue(async () => {
				userAdjusted = true;
				await graph.zoomTo(1, { duration: 120 });
				emitScale();
			});
		},
		focusNode(id) {
			if (!selectionLookup.has(id)) return false;
			void enqueue(async () => {
				userAdjusted = true;
				await graph.focusElement(id, { duration: 220 });
			});
			return true;
		},
		setPanning(enabled) {
			panEnabled = enabled;
			if (!enabled) resetTouchPan();
			container.classList.toggle("is-pan-mode", enabled);
		},
		destroy() {
			if (dead) return;
			dead = true;
			cancelPinchRaf();
			observer.disconnect();
			container.removeEventListener("pointerdown", onPointerDown);
			container.removeEventListener("pointermove", onPointerMove);
			container.removeEventListener("pointerup", endPan);
			container.removeEventListener("pointercancel", endPan);
			container.removeEventListener("lostpointercapture", endPan);
			container.removeEventListener("touchstart", onTouchStart);
			container.removeEventListener("touchmove", onTouchMove);
			container.removeEventListener("touchend", onTouchEnd);
			container.removeEventListener("touchcancel", onTouchEnd);
			container.removeEventListener("click", onClickCapture, true);
			container.removeEventListener("click", onCardClick);
			container.removeEventListener("dblclick", onCardDblClick);
			container.removeEventListener("wheel", onWheel);
			graph.off();
			graph.destroy();
		},
	};
}
