// SPDX-License-Identifier: Apache-2.0

export interface TemplateWifiDragPayload {
	kind: "wifi";
	wifiId: string;
	currentNetwork: string;
}

export type TemplateDropTarget = { kind: "network"; networkId: string } | { kind: "default-wifi" };

export interface TemplateDndOptions {
	isReadonly: () => boolean;
	onMoveSsid: (wifiId: string, networkId: string) => void;
}

export interface TemplateDndController {
	beginRender: () => void;
	setWorkspace: (workspace: HTMLElement) => void;
	bindDragHandle: (handle: HTMLElement, preview: HTMLElement, payload: TemplateWifiDragPayload) => void;
	bindDropTarget: (element: HTMLElement, target: TemplateDropTarget) => void;
}

export function canDropTemplatePayload(payload: TemplateWifiDragPayload | null, target: TemplateDropTarget): boolean {
	if (!payload) return false;
	if (target.kind === "network") return payload.currentNetwork !== target.networkId;
	return payload.currentNetwork !== "";
}

function scheduleClassAdd(element: HTMLElement, className: string, isStillActive: () => boolean): void {
	if (typeof requestAnimationFrame === "function") {
		requestAnimationFrame(() => {
			if (isStillActive()) element.classList?.add(className);
		});
	} else if (isStillActive()) {
		element.classList?.add(className);
	}
}

export function createTemplateDndController(options: TemplateDndOptions): TemplateDndController {
	let activePayload: TemplateWifiDragPayload | null = null;
	let activePreview: HTMLElement | null = null;
	let workspaceEl: HTMLElement | null = null;
	const dropTargets = new Set<{ element: HTMLElement; target: TemplateDropTarget }>();

	const clearDragState = (): void => {
		activePreview?.classList?.remove("is-dragging");
		workspaceEl?.classList?.remove("is-dragging-any");
		for (const entry of dropTargets) {
			entry.element.classList?.remove("is-drop-eligible", "is-drop-target");
		}
		activePayload = null;
		activePreview = null;
	};

	const beginRender = (): void => {
		clearDragState();
		dropTargets.clear();
		workspaceEl = null;
	};

	const setWorkspace = (workspace: HTMLElement): void => {
		workspaceEl = workspace;
	};

	const bindDragHandle = (handle: HTMLElement, preview: HTMLElement, payload: TemplateWifiDragPayload): void => {
		if (options.isReadonly()) return;
		handle.draggable = true;
		handle.addEventListener?.("dragstart", (event) => {
			if (options.isReadonly()) {
				event.preventDefault?.();
				return;
			}
			const dragEvent = event as DragEvent;
			activePayload = payload;
			activePreview = preview;
			if (dragEvent.dataTransfer) {
				dragEvent.dataTransfer.effectAllowed = "move";
				dragEvent.dataTransfer.setData("text/plain", payload.wifiId);
				if (typeof dragEvent.dataTransfer.setDragImage === "function") {
					dragEvent.dataTransfer.setDragImage(preview, 20, Math.round((preview.offsetHeight || 36) / 2));
				}
			}
			workspaceEl?.classList?.add("is-dragging-any");
			for (const entry of dropTargets) {
				entry.element.classList?.toggle("is-drop-eligible", canDropTemplatePayload(payload, entry.target));
			}
			scheduleClassAdd(preview, "is-dragging", () => activePreview === preview);
		});
		handle.addEventListener?.("dragend", () => {
			clearDragState();
		});
	};

	const bindDropTarget = (element: HTMLElement, target: TemplateDropTarget): void => {
		if (options.isReadonly()) return;
		dropTargets.add({ element, target });

		const onDragOver = (event: Event): void => {
			if (options.isReadonly() || !canDropTemplatePayload(activePayload, target)) return;
			event.preventDefault?.();
			const dragEvent = event as DragEvent;
			if (dragEvent.dataTransfer) {
				dragEvent.dataTransfer.dropEffect = "move";
			}
			element.classList?.add("is-drop-target");
		};

		element.addEventListener?.("dragenter", onDragOver);
		element.addEventListener?.("dragover", onDragOver);
		element.addEventListener?.("dragleave", (event) => {
			const related = (event as DragEvent).relatedTarget as Node | null;
			if (related && typeof element.contains === "function" && element.contains(related)) return;
			element.classList?.remove("is-drop-target");
		});
		element.addEventListener?.("drop", (event) => {
			if (options.isReadonly() || !canDropTemplatePayload(activePayload, target)) return;
			event.preventDefault?.();
			const payload = activePayload;
			clearDragState();
			if (!payload) return;
			options.onMoveSsid(payload.wifiId, target.kind === "network" ? target.networkId : "");
		});
	};

	return { beginRender, setWorkspace, bindDragHandle, bindDropTarget };
}
