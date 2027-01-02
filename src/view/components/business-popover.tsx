// SPDX-License-Identifier: Apache-2.0

import type { OmciComplianceMode, OmciProvisioningEvent, OmciProvisioningStatus } from "../../api/generated/types";
import type { SubGateway } from "../contracts/status";
import {
	Badge,
	formatOmciEventTarget,
	getBusinessBadgeSpec,
	getOmciEventSeverity,
	OMCI_AUTH_STATE_LABELS,
	OMCI_COMPLIANCE_MODE_SPECS,
	OMCI_PROVISIONING_EVENT_LABELS,
} from "./badge";
import { formatOffload, hasOffloadData } from "./formatters";

const POPOVER_EVENT_LIMIT = 6;
const POPOVER_MARGIN = 12;
const HIDE_DELAY_MS = 90;

function severityRank(mode: OmciComplianceMode): number {
	switch (mode) {
		case "permissive_adapted":
			return 2;
		case "compatible_fallback":
			return 1;
		default:
			return 0;
	}
}

export function sortProvisioningEvents(events: readonly OmciProvisioningEvent[]): OmciProvisioningEvent[] {
	return [...events].sort(
		(a, b) => severityRank(getOmciEventSeverity(b.code)) - severityRank(getOmciEventSeverity(a.code)),
	);
}

export function getComplianceVerdict(prov?: OmciProvisioningStatus | null): string {
	if (!prov) {
		return _("No OMCI provisioning record has been collected for the current registration yet.");
	}
	if (!prov.instrumented) {
		return _("This adapter is not yet instrumented for OMCI compliance tracking.");
	}
	if (!prov.completed) {
		return _("Provisioning attempt is still in progress or did not complete.");
	}
	switch (prov.mode) {
		case "strict_g988":
			return _("Strictly followed standard ITU-T G.988 flow with complete readback verification.");
		case "compatible_fallback":
			return _("Reached verified state using one or more compatible fallback paths.");
		case "permissive_adapted":
			return _("Detected non-standard permissive MIB placeholders and self-healed safely.");
		default:
			return _("OMCI compliance mode is unavailable for the current registration.");
	}
}

function summaryChips(prov: OmciProvisioningStatus): { label: string; value: number; warn?: boolean }[] {
	const s = prov.summary;
	return [
		{ label: _("Direct create"), value: s.direct_creates },
		{ label: _("Reused"), value: s.reused_existing },
		{ label: _("Zero healed"), value: s.replaced_zero_placeholders, warn: true },
		{ label: _("Slot replaced"), value: s.replaced_owned_slots, warn: true },
		{ label: _("Partial readback"), value: s.partial_readbacks, warn: true },
		{ label: _("No readback"), value: s.unverified_creates, warn: true },
		{ label: _("Skipped optional"), value: s.skipped_optional },
		{ label: _("Retired stale"), value: s.retired_stale_chains },
		{ label: _("Retries"), value: s.retries, warn: true },
	].filter((chip) => chip.value > 0);
}

function renderPopoverContent(onu: SubGateway): HTMLElement[] {
	const prov = onu.omci_provisioning;
	const mode: OmciComplianceMode = prov?.mode ?? "unknown";
	const modeSpec = OMCI_COMPLIANCE_MODE_SPECS[mode];
	const metaParts = [prov?.adapter || "—", `gen ${onu.business_status.generation}`];

	const children: HTMLElement[] = [
		<div class="fttr-bus-popover-head">
			<Badge tone={modeSpec.tone}>{modeSpec.label}</Badge>
			<span class="fttr-bus-popover-meta">{metaParts.join(" · ")}</span>
		</div>,
		<p class="fttr-bus-popover-verdict">{getComplianceVerdict(prov)}</p>,
	];

	if (prov) {
		const chips = summaryChips(prov);
		if (chips.length > 0) {
			children.push(
				<div class="fttr-bus-popover-chips">
					{chips.map((chip) => (
						<span class={`fttr-bus-chip${chip.warn ? " is-warn" : ""}`}>
							<span>{chip.label}</span>
							<strong>{chip.value}</strong>
						</span>
					))}
				</div>,
			);
		}

		const sorted = sortProvisioningEvents(prov.events);
		if (sorted.length > 0) {
			const shown = sorted.slice(0, POPOVER_EVENT_LIMIT);
			const remaining = sorted.length - shown.length + prov.truncated_events;
			children.push(
				<div class="fttr-bus-popover-events">
					{shown.map((ev) => {
						const sev = getOmciEventSeverity(ev.code);
						const target = formatOmciEventTarget(ev);
						return (
							<div class="fttr-bus-event-row">
								<span class={`fttr-bus-event-dot sev-${sev}`} aria-hidden="true" />
								<span class="fttr-bus-event-label">{OMCI_PROVISIONING_EVENT_LABELS[ev.code]}</span>
								<span class="fttr-bus-event-target">{target}</span>
							</div>
						);
					})}
					{remaining > 0 ? (
						<div class="fttr-bus-popover-more">{_("+%d more events in Details").format(remaining)}</div>
					) : null}
				</div>,
			);
		}
	}

	const runtimeRows: [string, string][] = [];
	const dp = onu.data_path;
	if (dp?.interface) {
		const parts = [dp.interface];
		if (dp.forwarding_verified === true) parts.push(_("forwarding verified"));
		else if (dp.forwarding_verified === false) parts.push(_("forwarding pending"));
		if (dp.offload && hasOffloadData(dp.offload)) parts.push(formatOffload(dp.offload));
		runtimeRows.push([_("Data path"), parts.join(" · ")]);
	}
	if (onu.omci_auth) {
		const authLabel = OMCI_AUTH_STATE_LABELS[onu.omci_auth.state] ?? onu.omci_auth.state;
		runtimeRows.push([_("OMCI auth"), `${onu.omci_auth.mode} · ${authLabel}`]);
	}
	if (runtimeRows.length > 0) {
		children.push(
			<div class="fttr-bus-popover-runtime">
				{runtimeRows.map(([label, value]) => (
					<div class="fttr-bus-runtime-line">
						<span>{label}</span>
						<span>{value}</span>
					</div>
				))}
			</div>,
		);
	}

	if (onu.business_status.phase !== "offline" && onu.business_status.error) {
		children.push(<div class="fttr-bus-popover-error">{onu.business_status.error}</div>);
	}

	children.push(
		<div class="fttr-bus-popover-foot">
			<span>{_("Click to inspect full topology & path")}</span>
		</div>,
	);

	return children;
}

// Single shared popover instance so at most one hover/focus card is open across
// all rows, avoiding per-row global listeners and orphaned body nodes.
let activeTrigger: HTMLElement | null = null;
let sharedPopover: HTMLElement | null = null;
let hideTimer: number | null = null;
let activeContentKey: string | null = null;

function popoverContentKey(onu: SubGateway): string {
	return JSON.stringify([
		onu.business_status,
		onu.omci_provisioning,
		onu.data_path?.interface ?? null,
		onu.data_path?.forwarding_verified ?? null,
		onu.data_path?.offload ?? null,
		onu.omci_auth?.mode ?? null,
		onu.omci_auth?.state ?? null,
	]);
}

function cancelHide(): void {
	if (hideTimer != null) {
		window.clearTimeout(hideTimer);
		hideTimer = null;
	}
}

function hidePopover(): void {
	cancelHide();
	activeTrigger = null;
	activeContentKey = null;
	if (sharedPopover) {
		sharedPopover.remove();
		sharedPopover = null;
	}
	if (typeof window !== "undefined") {
		window.removeEventListener?.("scroll", onViewportChange, true);
		window.removeEventListener?.("resize", onViewportChange);
		window.removeEventListener?.("keydown", onKeyDown);
	}
}

function onViewportChange(): void {
	if (!activeTrigger?.isConnected) {
		hidePopover();
		return;
	}
	positionPopover(activeTrigger);
}

function onKeyDown(event: KeyboardEvent): void {
	if (event.key === "Escape") hidePopover();
}

function scheduleHide(trigger: HTMLElement): void {
	if (activeTrigger !== trigger) return;
	cancelHide();
	hideTimer = window.setTimeout(hidePopover, HIDE_DELAY_MS);
}

function positionPopover(trigger: HTMLElement): void {
	if (!sharedPopover) return;
	const rect = trigger.getBoundingClientRect();
	const popRect = sharedPopover.getBoundingClientRect();
	const width = popRect.width || 356;
	const height = popRect.height || 180;
	const left = Math.max(POPOVER_MARGIN, Math.min(rect.left, window.innerWidth - width - POPOVER_MARGIN));
	const spaceBelow = window.innerHeight - rect.bottom - POPOVER_MARGIN;
	const placeAbove = spaceBelow < height && rect.top - POPOVER_MARGIN > spaceBelow;
	const top = placeAbove
		? Math.max(POPOVER_MARGIN, rect.top - height - 8)
		: Math.min(window.innerHeight - height - POPOVER_MARGIN, rect.bottom + 8);
	sharedPopover.style.left = `${Math.round(left)}px`;
	sharedPopover.style.top = `${Math.round(top)}px`;
	sharedPopover.classList.toggle("is-above", placeAbove);
}

function showPopover(trigger: HTMLElement, onu: SubGateway): void {
	cancelHide();
	if (typeof document === "undefined" || !document.body || !trigger.isConnected) return;
	const mode = onu.omci_provisioning?.mode ?? "unknown";
	activeTrigger = trigger;
	if (!sharedPopover) {
		sharedPopover = (<div class={`fttr-bus-popover mode-${mode}`} role="tooltip" />) as HTMLElement;
		sharedPopover.addEventListener("mouseenter", cancelHide);
		sharedPopover.addEventListener("mouseleave", () => {
			if (activeTrigger) scheduleHide(activeTrigger);
		});
		document.body.append(sharedPopover);
		window.addEventListener?.("scroll", onViewportChange, true);
		window.addEventListener?.("resize", onViewportChange);
		window.addEventListener?.("keydown", onKeyDown);
	} else {
		sharedPopover.className = `fttr-bus-popover mode-${mode}`;
	}
	sharedPopover.replaceChildren(...renderPopoverContent(onu));
	activeContentKey = popoverContentKey(onu);
	positionPopover(trigger);
	sharedPopover.classList.add("is-visible");
}

function syncPopover(trigger: HTMLElement, onu: SubGateway): void {
	if (activeTrigger !== trigger || !sharedPopover) return;
	if (!trigger.isConnected) {
		hidePopover();
		return;
	}
	const nextKey = popoverContentKey(onu);
	if (nextKey === activeContentKey) return;
	activeContentKey = nextKey;
	const mode = onu.omci_provisioning?.mode ?? "unknown";
	sharedPopover.className = `fttr-bus-popover mode-${mode} is-visible`;
	sharedPopover.replaceChildren(...renderPopoverContent(onu));
	positionPopover(trigger);
}

export interface BusinessStatusCell {
	element: HTMLElement;
	update(onu: SubGateway): void;
	dispose(): void;
}

export function createBusinessStatusCell(
	initial: SubGateway,
	onInspect: (onu: SubGateway) => void,
): BusinessStatusCell {
	let current = initial;
	const badgeNode = <span class="fttr-badge" />;
	const trigger = (
		<button
			type="button"
			class="fttr-bus-trigger"
			onclick={() => {
				hidePopover();
				onInspect(current);
			}}
		>
			{badgeNode}
		</button>
	) as HTMLButtonElement;

	trigger.addEventListener("mouseenter", () => showPopover(trigger, current));
	trigger.addEventListener("mouseleave", () => scheduleHide(trigger));
	trigger.addEventListener("focus", () => {
		try {
			if (typeof trigger.matches === "function" && !trigger.matches(":focus-visible")) return;
		} catch {
			// Environments without :focus-visible support still show on focus.
		}
		showPopover(trigger, current);
	});
	trigger.addEventListener("blur", () => scheduleHide(trigger));

	const update = (onu: SubGateway) => {
		current = onu;
		const spec = getBusinessBadgeSpec(onu.business_status, onu.omci_provisioning);
		badgeNode.className = spec.tone === "none" ? "" : `fttr-badge fttr-badge-${spec.tone}`;
		badgeNode.replaceChildren(
			spec.label,
			...(spec.suffix ? [<span> </span>, <span class="fttr-badge-suffix">· {spec.suffix}</span>] : []),
		);
		if (spec.nonStrict) {
			trigger.classList.add("is-non-strict");
		} else {
			trigger.classList.remove("is-non-strict");
		}
		const modeLabel = onu.omci_provisioning
			? OMCI_COMPLIANCE_MODE_SPECS[onu.omci_provisioning.mode].label
			: OMCI_COMPLIANCE_MODE_SPECS.unknown.label;
		trigger.setAttribute("aria-label", `${spec.label} (${modeLabel})`);
		trigger.removeAttribute("title");
		syncPopover(trigger, onu);
	};

	update(initial);
	return {
		element: trigger,
		update,
		dispose() {
			if (activeTrigger === trigger) hidePopover();
		},
	};
}
