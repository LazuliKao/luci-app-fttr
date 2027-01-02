// SPDX-License-Identifier: Apache-2.0

import type { ConfigRow } from "./model";
import type { ConfigIssue } from "./validation";

export function openConfigTab(anchor: HTMLElement, tab: "devices" | "templates"): void {
	const mapEl = anchor.closest(".cbi-map") ?? document;
	const item = mapEl.querySelector<HTMLElement>(`.cbi-tabmenu li[data-tab="${tab}"]`);
	const link = item?.querySelector<HTMLElement>("a") ?? item;
	link?.click();
}

export function issuesFor(issues: ConfigIssue[], kind: ConfigIssue["kind"], id: string): ConfigIssue[] {
	return issues.filter((issue) => issue.kind === kind && issue.sectionId === id);
}

export function adapterCounts(devices: ConfigRow[]): Array<[string, number]> {
	const counts = new Map<string, number>();
	for (const device of devices) {
		const adapter = String(device.provisioning_adapter || "").trim() || "none";
		counts.set(adapter, (counts.get(adapter) ?? 0) + 1);
	}
	return [...counts.entries()].sort(([left], [right]) => left.localeCompare(right));
}

export function nextNamedItem(existing: ConfigRow[], baseName: string): string {
	const names = new Set(existing.map((row) => String(row.name || "")));
	if (!names.has(baseName)) return baseName;
	let index = 2;
	while (names.has(`${baseName} ${index}`)) index++;
	return `${baseName} ${index}`;
}

export function safeNotifyError(error: unknown): void {
	L.ui.addNotification(null, <p>{String(error instanceof Error ? error.message : error)}</p>, "error");
}

export function replaceHostContent(host: HTMLElement, content: HTMLElement, focusNameInput = false): void {
	if (typeof host.replaceChildren === "function") {
		host.replaceChildren(content);
	} else {
		(host as unknown as { children: unknown[] }).children = [content];
	}
	if (focusNameInput && typeof host.querySelector === "function") {
		const input = host.querySelector<HTMLInputElement>(".fttr-tpl-name-input");
		input?.focus();
		input?.select();
	}
}

export function syncSidebarItemName(
	host: HTMLElement,
	dataAttr: "data-template-id" | "data-group-id",
	id: string,
	value: string,
	fallback: string,
): void {
	if (typeof host.querySelector !== "function") return;
	const item = host.querySelector<HTMLElement>(`.fttr-tpl-item[${dataAttr}="${CSS.escape(id)}"] .fttr-tpl-item-name`);
	if (item) item.textContent = value || fallback;
}

export function renderDragHandle(title: string, compact = false): HTMLElement {
	return (
		<span class={`fttr-drag-handle${compact ? " is-compact" : ""}`} role="img" title={title} aria-label={title}>
			<span class="fttr-drag-dot" aria-hidden="true" />
			<span class="fttr-drag-dot" aria-hidden="true" />
			<span class="fttr-drag-dot" aria-hidden="true" />
			<span class="fttr-drag-dot" aria-hidden="true" />
			<span class="fttr-drag-dot" aria-hidden="true" />
			<span class="fttr-drag-dot" aria-hidden="true" />
		</span>
	) as HTMLElement;
}

export function updatePopoverPlacement(event: Event, popoverSelector: string): void {
	const anchor = event.currentTarget as HTMLElement | null;
	if (!anchor || typeof anchor.getBoundingClientRect !== "function" || typeof anchor.querySelector !== "function")
		return;
	const popover = anchor.querySelector<HTMLElement>(popoverSelector);
	if (!popover) return;
	const rect = anchor.getBoundingClientRect();
	const needed = (popover.offsetHeight || 140) + 16;
	const stickyBar = typeof document !== "undefined" ? document.querySelector<HTMLElement>(".cbi-page-actions") : null;
	const bottomLimit = stickyBar
		? Math.min(window.innerHeight, stickyBar.getBoundingClientRect().top)
		: window.innerHeight;
	const spaceBelow = bottomLimit - rect.bottom;
	const spaceAbove = rect.top;
	anchor.classList.toggle("is-above", spaceBelow < needed && spaceAbove > spaceBelow);
}
