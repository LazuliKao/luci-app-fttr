// SPDX-License-Identifier: Apache-2.0

import { Badge } from "../components/badge";
import { type ConfigRow, label, type TemplateRules } from "./model";
import type { ConfigIssue } from "./validation";
import { adapterCounts, openConfigTab } from "./workspace";

export interface TemplateHeaderProps {
	template: ConfigRow;
	groups: ConfigRow[];
	usedDevices: ConfigRow[];
	rules: TemplateRules;
	issues: ConfigIssue[];
	readonly: boolean;
	onRename: (value: string) => void;
	onDuplicate: () => void;
	onDelete: () => void;
}

export function renderTemplateHeader(props: TemplateHeaderProps): HTMLElement {
	const { template, groups, usedDevices, rules, issues, readonly, onRename, onDuplicate, onDelete } = props;
	const adapters = adapterCounts(usedDevices);

	return (
		<div class="fttr-tpl-header">
			<div class="fttr-tpl-header-top">
				<div class="fttr-tpl-name-field">
					<input
						type="text"
						class={`fttr-tpl-name-input${issues.length ? " is-invalid" : ""}`}
						aria-label={_("Template name")}
						placeholder={_("Template name")}
						value={String(template.name ?? "")}
						disabled={readonly}
						oninput={(event: Event) => {
							const input = event.currentTarget as HTMLInputElement;
							const value = input.value;
							onRename(value);
							input.classList.toggle("is-invalid", !value.trim());
						}}
					/>
				</div>
				<div class="fttr-tpl-header-actions">
					<button
						class="cbi-button cbi-button-action fttr-tpl-btn-sm"
						type="button"
						disabled={readonly}
						onclick={onDuplicate}
					>
						{_("Duplicate")}
					</button>
					<button
						class="cbi-button cbi-button-negative fttr-tpl-btn-sm"
						type="button"
						disabled={readonly || groups.length > 0}
						title={
							groups.length > 0
								? _("Reassign groups using this template before deleting it.")
								: _("Delete template and its SSIDs and networks")
						}
						onclick={onDelete}
					>
						{_("Delete")}
					</button>
				</div>
			</div>
			{issues.length ? (
				<ul class="fttr-tpl-issues">
					{issues.map((issue) => (
						<li>{issue.message}</li>
					))}
				</ul>
			) : null}
			<div class="fttr-tpl-usage">
				<span>
					{_("Referenced by %s groups and %s devices.").format(
						String(groups.length),
						String(usedDevices.length),
					)}
				</span>
				{groups.map((group) => (
					<Badge tone="neutral">{label(group)}</Badge>
				))}
				<button
					type="button"
					class="fttr-tpl-link"
					onclick={(event: Event) => openConfigTab(event.currentTarget as HTMLElement, "devices")}
				>
					{_("Manage in Devices & groups")}
				</button>
			</div>
			{adapters.length ? (
				<div class="fttr-tpl-hints">
					{adapters.map(([adapter, count]) => (
						<Badge tone="info">
							{adapter} ×{count}
						</Badge>
					))}
					{rules.zeroPriority ? <Badge tone="neutral">{_("OpenWrt OMCI: PCP 0, unique VLANs")}</Badge> : null}
					{!rules.taggedPorts ? <Badge tone="neutral">{_("Tagged LAN ports: OMCI only")}</Badge> : null}
				</div>
			) : null}
			{!rules.wanNetworks ? (
				<div class="fttr-tpl-banner">
					{_("HWTC SmartLink skips WAN networks and VLAN-bound SSIDs; unbound SSIDs are still provisioned.")}
				</div>
			) : null}
		</div>
	);
}
