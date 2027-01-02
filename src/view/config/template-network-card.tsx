// SPDX-License-Identifier: Apache-2.0

import { uciDefaults } from "../../api/generated/uci-defaults";
import { Badge } from "../components/badge";
import {
	type ConfigRow,
	type ConfigSnapshot,
	type deviceLookup,
	endpointBinding,
	label,
	lanPorts,
	list,
	securityRejections,
	type TemplateRules,
} from "./model";
import type { TemplateDndController } from "./template-dnd";
import { bandLabel, isWifiDisabled, securityLabel } from "./template-wifi-list";
import type { ConfigIssue } from "./validation";
import { issuesFor, renderDragHandle, updatePopoverPlacement } from "./workspace";

export interface TemplateNetworkCardProps {
	snap: ConfigSnapshot;
	templateId: string;
	network: ConfigRow;
	networkById: Map<string, ConfigRow>;
	wifiById: Map<string, ConfigRow>;
	unboundWifis: ConfigRow[];
	rules: TemplateRules;
	issues: ConfigIssue[];
	lookup: ReturnType<typeof deviceLookup>;
	readonly: boolean;
	dnd?: TemplateDndController;
	onTogglePort: (networkId: string, port: string) => void;
	onMoveSsid: (wifiId: string, networkId: string) => void;
	onEditNetwork: (networkId: string) => void;
	onDeleteNetwork: (network: ConfigRow) => void;
	onEditWifi: (wifiId: string) => void;
	onCreateWifiForNetwork: (networkId: string) => void;
}

export function renderTemplateNetworkCard(props: TemplateNetworkCardProps): HTMLElement {
	const {
		snap,
		templateId,
		network: net,
		networkById,
		wifiById,
		unboundWifis,
		rules,
		issues,
		lookup,
		readonly,
		dnd,
		onTogglePort,
		onMoveSsid,
		onEditNetwork,
		onDeleteNetwork,
		onEditWifi,
		onCreateWifiForNetwork,
	} = props;

	const netId = net[".name"];
	const netIssues = issuesFor(issues, "network", netId);
	const services = list(net.service_list);
	const priority = String(net.priority ?? uciDefaults.network.priority ?? "0");
	const boundSsids = list(net.ssid)
		.map((id) => wifiById.get(id))
		.filter((row): row is ConfigRow => row != null);

	const card = (
		<div class={`fttr-tpl-net-card${netIssues.length ? " has-issue" : ""}`} data-network-id={netId}>
			<div class="fttr-tpl-net-head">
				<div class="fttr-tpl-net-info">
					<span class="fttr-tpl-net-name">{String(net.name || _("New network"))}</span>
					<Badge tone="info">{`VLAN ${String(net.vlan ?? "—")}`}</Badge>
					<Badge tone="neutral">{`PCP ${priority}`}</Badge>
					{services.map((service) => (
						<Badge tone="success">{service}</Badge>
					))}
				</div>
				<div class="fttr-tpl-net-actions">
					<button
						class="cbi-button cbi-button-action fttr-tpl-btn-sm"
						type="button"
						disabled={readonly}
						onclick={() => onEditNetwork(netId)}
					>
						{_("Edit")}
					</button>
					<button
						class="cbi-button cbi-button-negative fttr-tpl-btn-sm"
						type="button"
						disabled={readonly}
						onclick={() => onDeleteNetwork(net)}
					>
						{_("Delete")}
					</button>
				</div>
			</div>
			{netIssues.length ? (
				<ul class="fttr-tpl-issues">
					{netIssues.map((issue) => (
						<li>{issue.message}</li>
					))}
				</ul>
			) : null}
			<div class="fttr-tpl-row">
				<span class="fttr-tpl-row-label">{_("LAN ports")}</span>
				<div class="fttr-tpl-ports">
					{lanPorts.map((port) => {
						const binding = endpointBinding(snap, templateId, { kind: "port", id: port });
						const onThis = binding?.network === netId;
						const onOther = binding != null && !onThis;
						const otherNetId = onOther ? binding.network : "";
						const otherRow = otherNetId ? networkById.get(otherNetId) : undefined;
						const tagged = onThis && Boolean(binding?.tagged);
						const mode = onThis ? (tagged ? "T" : "U") : "–";
						const cls = [
							"fttr-tpl-port",
							onThis && !tagged ? "is-untagged" : "",
							tagged ? "is-tagged" : "",
							onOther ? "is-other" : "",
						]
							.filter(Boolean)
							.join(" ");
						const currentState = onThis
							? tagged
								? _("Tagged (T)")
								: _("Untagged (U)")
							: onOther
								? _("Bound to %s").format(otherRow ? label(otherRow) : otherNetId)
								: _("Unbound (–)");
						const nextAction = onThis
							? tagged
								? _("Click to unbind")
								: rules.taggedPorts
									? _("Click to switch to Tagged (T)")
									: _("Click to unbind")
							: onOther
								? _("Click to move here as Untagged (U)")
								: _("Click to bind as Untagged (U)");
						const wrap = (
							<span class="fttr-tpl-port-wrap">
								<button
									type="button"
									class={cls}
									disabled={readonly}
									data-port={port}
									onclick={() => onTogglePort(netId, port)}
								>
									<span>{port.toUpperCase()}</span>
									<span class="fttr-tpl-port-mode">{mode}</span>
									{onOther ? (
										<span class="fttr-tpl-port-owner">
											{otherRow ? label(otherRow) : otherNetId}
										</span>
									) : null}
								</button>
								<div class="fttr-tpl-port-popover" role="tooltip">
									<div class="fttr-tpl-port-popover-head">
										<strong>{port.toUpperCase()}</strong>
										<span class="fttr-tpl-port-popover-state">{currentState}</span>
									</div>
									<dl class="fttr-tpl-port-popover-modes">
										<div>
											<dt>–</dt>
											<dd>{_("Unbound")}</dd>
										</div>
										<div>
											<dt>U</dt>
											<dd>{_("Untagged (access port)")}</dd>
										</div>
										{rules.taggedPorts ? (
											<div>
												<dt>T</dt>
												<dd>{_("Tagged (trunk port)")}</dd>
											</div>
										) : null}
									</dl>
									{!readonly ? <div class="fttr-tpl-port-popover-hint">{nextAction}</div> : null}
								</div>
							</span>
						) as HTMLElement;
						wrap.addEventListener?.("mouseenter", (event) =>
							updatePopoverPlacement(event, ".fttr-tpl-port-popover"),
						);
						wrap.addEventListener?.("focusin", (event) =>
							updatePopoverPlacement(event, ".fttr-tpl-port-popover"),
						);
						return wrap;
					})}
				</div>
			</div>
			<div class="fttr-tpl-row">
				<span class="fttr-tpl-row-label">{_("Wi-Fi")}</span>
				<div class="fttr-tpl-ssids">
					{boundSsids.map((wifi) => {
						const wifiId = wifi[".name"];
						const security = String(wifi.security || "");
						const rejected = securityRejections(snap, templateId, security, lookup);
						const disabled = isWifiDisabled(wifi);
						const wifiIssues = issuesFor(issues, "wifi", wifiId);
						const warn = Boolean(rejected.length || wifiIssues.length);
						const handle =
							!readonly && dnd
								? renderDragHandle(_("Drag to another network or default Wi-Fi"), true)
								: null;
						const chip = (
							<span
								class={`fttr-tpl-ssid-chip${disabled ? " is-disabled" : ""}${warn ? " has-warning" : ""}`}
								data-wifi-id={wifiId}
								title={
									rejected.length
										? _("Not supported by: %s").format(rejected.join(", "))
										: wifiIssues.map((issue) => issue.message).join("; ") || undefined
								}
							>
								{handle}
								<button
									type="button"
									class="fttr-tpl-ssid-btn"
									disabled={readonly}
									onclick={() => onEditWifi(wifiId)}
								>
									<strong>{String(wifi.ssid || wifiId)}</strong>
									<span class="fttr-tpl-ssid-meta">
										{bandLabel(wifi.radio)} · {securityLabel(wifi.security)}
										{disabled ? ` · ${_("Disabled")}` : ""}
									</span>
								</button>
								<button
									type="button"
									class="fttr-tpl-ssid-x"
									aria-label={_("Unbind %s").format(String(wifi.ssid || wifiId))}
									title={_("Move to default network")}
									disabled={readonly}
									onclick={() => onMoveSsid(wifiId, "")}
								>
									×
								</button>
							</span>
						) as HTMLElement;
						if (handle && dnd) {
							dnd.bindDragHandle(handle, chip, { kind: "wifi", wifiId, currentNetwork: netId });
						}
						return chip;
					})}
					<span class="fttr-tpl-ssid-actions">
						{unboundWifis.length && !readonly ? (
							<select
								class="cbi-input-select fttr-tpl-inline-select"
								aria-label={_("Bind existing SSID")}
								onchange={(event: Event) => {
									const selectEl = event.currentTarget as HTMLSelectElement;
									if (!selectEl.value) return;
									onMoveSsid(selectEl.value, netId);
								}}
							>
								<option value="">{_("Bind SSID…")}</option>
								{unboundWifis.map((wifi) => (
									<option value={wifi[".name"]}>
										{String(wifi.ssid || wifi[".name"])} ({bandLabel(wifi.radio)})
									</option>
								))}
							</select>
						) : null}
						<button
							type="button"
							class="cbi-button cbi-button-add fttr-tpl-btn-sm"
							disabled={readonly}
							onclick={() => onCreateWifiForNetwork(netId)}
						>
							{_("New SSID")}
						</button>
					</span>
				</div>
			</div>
		</div>
	) as HTMLElement;

	dnd?.bindDropTarget(card, { kind: "network", networkId: netId });
	return card;
}
