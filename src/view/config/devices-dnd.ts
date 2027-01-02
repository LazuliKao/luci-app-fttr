// SPDX-License-Identifier: Apache-2.0

export type DeviceDragPayload =
	| { kind: "device"; deviceId: string; currentGroup: string }
	| { kind: "discovered"; serial: string };

export type DeviceDropTarget = { kind: "group"; groupId: string } | { kind: "unassigned" };

export interface DeviceDndOptions {
	isReadonly: () => boolean;
	onMoveDevice: (deviceId: string, groupId: string) => void;
	onDropDiscovered: (serial: string, groupId: string) => void;
}

export interface DeviceDndController {
	beginRender: () => void;
	setWorkspace: (workspace: HTMLElement) => void;
	bindDragHandle: (handle: HTMLElement, card: HTMLElement, payload: DeviceDragPayload) => void;
	bindDropTarget: (element: HTMLElement, target: DeviceDropTarget) => void;
}

export function canDropOnTarget(payload: DeviceDragPayload | null, target: DeviceDropTarget): boolean {
	if (!payload) return false;
	if (payload.kind === "device") {
		if (target.kind === "group") return payload.currentGroup !== target.groupId;
		return payload.currentGroup !== "";
	}
	return target.kind === "group";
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

export function createDeviceDndController(options: DeviceDndOptions): DeviceDndController {
	let activePayload: DeviceDragPayload | null = null;
	let activeCard: HTMLElement | null = null;
	let workspaceEl: HTMLElement | null = null;
	const dropTargets = new Set<{ element: HTMLElement; target: DeviceDropTarget }>();

	const clearDragState = (): void => {
		activeCard?.classList?.remove("is-dragging");
		workspaceEl?.classList?.remove("is-dragging-any");
		for (const entry of dropTargets) {
			entry.element.classList?.remove("is-drop-eligible", "is-drop-target");
		}
		activePayload = null;
		activeCard = null;
	};

	const beginRender = (): void => {
		clearDragState();
		dropTargets.clear();
		workspaceEl = null;
	};

	const setWorkspace = (workspace: HTMLElement): void => {
		workspaceEl = workspace;
	};

	const bindDragHandle = (handle: HTMLElement, card: HTMLElement, payload: DeviceDragPayload): void => {
		if (options.isReadonly()) return;
		handle.draggable = true;
		handle.addEventListener?.("dragstart", (event) => {
			if (options.isReadonly()) {
				event.preventDefault?.();
				return;
			}
			const dragEvent = event as DragEvent;
			activePayload = payload;
			activeCard = card;
			if (dragEvent.dataTransfer) {
				dragEvent.dataTransfer.effectAllowed = payload.kind === "device" ? "move" : "copy";
				dragEvent.dataTransfer.setData(
					"text/plain",
					payload.kind === "device" ? payload.deviceId : payload.serial,
				);
				if (typeof dragEvent.dataTransfer.setDragImage === "function") {
					dragEvent.dataTransfer.setDragImage(card, 24, Math.round((card.offsetHeight || 48) / 2));
				}
			}
			workspaceEl?.classList?.add("is-dragging-any");
			for (const entry of dropTargets) {
				entry.element.classList?.toggle("is-drop-eligible", canDropOnTarget(payload, entry.target));
			}
			scheduleClassAdd(card, "is-dragging", () => activeCard === card);
		});
		handle.addEventListener?.("dragend", () => {
			clearDragState();
		});
	};

	const bindDropTarget = (element: HTMLElement, target: DeviceDropTarget): void => {
		if (options.isReadonly()) return;
		dropTargets.add({ element, target });

		const onDragOver = (event: Event): void => {
			if (options.isReadonly() || !canDropOnTarget(activePayload, target)) return;
			event.preventDefault?.();
			const dragEvent = event as DragEvent;
			if (dragEvent.dataTransfer && activePayload) {
				dragEvent.dataTransfer.dropEffect = activePayload.kind === "device" ? "move" : "copy";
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
			if (options.isReadonly() || !canDropOnTarget(activePayload, target)) return;
			event.preventDefault?.();
			const payload = activePayload;
			clearDragState();
			if (!payload) return;
			if (payload.kind === "device") {
				options.onMoveDevice(payload.deviceId, target.kind === "group" ? target.groupId : "");
			} else if (target.kind === "group") {
				options.onDropDiscovered(payload.serial, target.groupId);
			}
		});
	};

	return { beginRender, setWorkspace, bindDragHandle, bindDropTarget };
}
