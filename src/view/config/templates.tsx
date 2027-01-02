// SPDX-License-Identifier: Apache-2.0

import type { DeviceSync } from "../../api/generated/types";
import type { SubGateway } from "../contracts/status";
import { type ConfigData, configData } from "./draft";
import { addGridItem } from "./modal";
import {
	type ConfigRow,
	type ConfigSnapshot,
	deviceLookup,
	endpointBinding,
	label,
	list,
	snapshot,
	templateDevices,
	templateRules,
} from "./model";
import { bindEndpoint, duplicateTemplate, nextSectionId, removeTemplate, removeWifi } from "./operations";
import { createTemplateDndController } from "./template-dnd";
import { renderTemplateHeader } from "./template-header";
import { renderTemplateNetworkCard } from "./template-network-card";
import { renderDefaultWifiList } from "./template-wifi-list";
import { type ConfigIssue, validateConfig } from "./validation";
import { issuesFor, nextNamedItem, replaceHostContent, safeNotifyError, syncSidebarItemName } from "./workspace";

export interface TemplateWorkspaceOptions {
	section: LuCI.form.AbstractSection;
	selected: () => string;
	select: (id: string) => void;
	wifiGrid: LuCI.form.GridSection;
	networkGrid: LuCI.form.GridSection;
	onCreateWifiForNetwork: (networkId: string) => void;
	connected?: SubGateway[];
	devices?: DeviceSync[];
}

export interface TemplateWorkspaceHandle {
	element: HTMLElement;
	refresh: () => void;
}

function templateHasIssues(data: ConfigSnapshot, issues: ConfigIssue[], templateId: string): boolean {
	const wifiIds = new Set(data.wifi.filter((row) => row.template === templateId).map((row) => row[".name"]));
	const networkIds = new Set(data.network.filter((row) => row.template === templateId).map((row) => row[".name"]));
	return issues.some(
		(issue) =>
			(issue.kind === "template" && issue.sectionId === templateId) ||
			(issue.kind === "wifi" && wifiIds.has(issue.sectionId)) ||
			(issue.kind === "network" && networkIds.has(issue.sectionId)),
	);
}

/**
 * Interactive two-pane editor for FTTR templates, VLAN networks, LAN port
 * bindings, and Wi-Fi SSIDs. Mutates the JSONMap draft directly so switching
 * templates or toggling ports never triggers a full-form save.
 */
export function renderTemplateWorkspace(options: TemplateWorkspaceOptions): TemplateWorkspaceHandle {
	const { section, selected, select, wifiGrid, networkGrid, onCreateWifiForNetwork } = options;
	const data: ConfigData = configData(section.map);
	const lookup = deviceLookup(options.connected, options.devices);
	const host = (<div class="fttr-tpl-host" />) as HTMLElement;
	let currentTemplateId = "";

	const refresh = (focusNameInput = false): void => {
		replaceHostContent(host, buildWorkspace(), focusNameInput);
	};

	const moveSsid = (wifiId: string, networkId: string): void => {
		if (section.map.readonly || !currentTemplateId) return;
		try {
			bindEndpoint(currentTemplateId, { kind: "ssid", id: wifiId }, networkId, false, data);
			refresh();
		} catch (error) {
			safeNotifyError(error);
		}
	};

	const dnd = createTemplateDndController({
		isReadonly: () => Boolean(section.map.readonly),
		onMoveSsid: moveSsid,
	});

	const createTemplate = (): void => {
		if (section.map.readonly) return;
		const snap = snapshot(data);
		const id = nextSectionId("template", data);
		data.add("fttr", "template", id);
		data.set("fttr", id, "name", nextNamedItem(snap.template, _("New template")));
		select(id);
		refresh(true);
	};

	const copyTemplate = (id: string): void => {
		if (section.map.readonly) return;
		try {
			const copyId = duplicateTemplate(id, data);
			select(copyId);
			refresh(true);
		} catch (error) {
			safeNotifyError(error);
		}
	};

	const deleteTemplate = (id: string): void => {
		if (section.map.readonly) return;
		try {
			removeTemplate(id, data);
			data.remove("fttr", id);
			const next = data.sections("fttr", "template")[0]?.[".name"] ?? "";
			select(next);
			refresh();
		} catch (error) {
			safeNotifyError(error);
		}
	};

	const confirmDeleteTemplate = (tpl: ConfigRow, ssidCount: number, netCount: number): void => {
		if (!ssidCount && !netCount) {
			deleteTemplate(tpl[".name"]);
			return;
		}
		L.ui.showModal(
			_("Delete template?"),
			<div>
				<p>
					{_(
						"Delete template %s together with its %s SSIDs and %s networks? This only updates the page draft until you save.",
					).format(label(tpl), String(ssidCount), String(netCount))}
				</p>
				<div class="right">
					<button class="cbi-button" type="button" onclick={() => L.ui.hideModal()}>
						{_("Cancel")}
					</button>{" "}
					<button
						class="cbi-button cbi-button-negative"
						type="button"
						onclick={() => {
							L.ui.hideModal();
							deleteTemplate(tpl[".name"]);
						}}
					>
						{_("Delete")}
					</button>
				</div>
			</div>,
		);
	};

	const confirmDeleteNetwork = (net: ConfigRow): void => {
		const netId = net[".name"];
		const portCount = list(net.port).length + list(net.tagged_port).length;
		const ssidCount = list(net.ssid).length;
		if (!portCount && !ssidCount) {
			data.remove("fttr", netId);
			refresh();
			return;
		}
		L.ui.showModal(
			_("Delete network?"),
			<div>
				<p>
					{_(
						"Delete network %s and unbind its %s ports and %s SSIDs? Bound SSIDs move back to the default network.",
					).format(label(net), String(portCount), String(ssidCount))}
				</p>
				<div class="right">
					<button class="cbi-button" type="button" onclick={() => L.ui.hideModal()}>
						{_("Cancel")}
					</button>{" "}
					<button
						class="cbi-button cbi-button-negative"
						type="button"
						onclick={() => {
							L.ui.hideModal();
							data.remove("fttr", netId);
							refresh();
						}}
					>
						{_("Delete")}
					</button>
				</div>
			</div>,
		);
	};

	const buildWorkspace = (): HTMLElement => {
		dnd.beginRender();
		const readonly = Boolean(section.map.readonly);
		const snap = snapshot(data);
		const issues = validateConfig(snap);
		const currentId =
			snap.template.find((row) => row[".name"] === selected())?.[".name"] ?? snap.template[0]?.[".name"] ?? "";
		currentTemplateId = currentId;
		if (currentId !== selected()) select(currentId);
		const current = snap.template.find((row) => row[".name"] === currentId);

		const sidebar = (
			<aside class="fttr-tpl-sidebar" aria-label={_("Templates")}>
				<div class="fttr-tpl-sidebar-head">
					<span class="fttr-tpl-sidebar-title">{_("Templates")}</span>
					<button
						class="cbi-button cbi-button-add fttr-tpl-btn-sm"
						type="button"
						disabled={readonly}
						onclick={() => createTemplate()}
					>
						{_("Add")}
					</button>
				</div>
				{snap.template.length ? (
					<div class="fttr-tpl-list">
						{snap.template.map((tpl) => {
							const id = tpl[".name"];
							const ssidCount = snap.wifi.filter((row) => row.template === id).length;
							const netCount = snap.network.filter((row) => row.template === id).length;
							const groupCount = snap.group.filter((row) => row.template === id).length;
							const hasError = templateHasIssues(snap, issues, id);
							const active = id === currentId;
							return (
								<button
									type="button"
									class={`fttr-tpl-item${active ? " is-active" : ""}`}
									data-template-id={id}
									aria-pressed={active ? "true" : "false"}
									onclick={() => {
										select(id);
										refresh();
									}}
								>
									<span class="fttr-tpl-item-row">
										<span class="fttr-tpl-item-name">{String(tpl.name || _("New template"))}</span>
										{hasError ? (
											<span class="fttr-tpl-item-dot" title={_("Configuration issues")} />
										) : null}
									</span>
									<span class="fttr-tpl-item-meta">
										{_("%s nets · %s SSIDs · %s groups").format(
											String(netCount),
											String(ssidCount),
											String(groupCount),
										)}
									</span>
								</button>
							);
						})}
					</div>
				) : (
					<p class="fttr-tpl-sidebar-empty">{_("No templates yet.")}</p>
				)}
			</aside>
		);

		if (!current) {
			return (
				<div class="fttr-tpl-workspace">
					{sidebar}
					<div class="fttr-tpl-main">
						<div class="fttr-tpl-empty">
							<p>{_("Create a template to configure its VLAN networks, LAN ports, and Wi-Fi SSIDs.")}</p>
							<button
								class="cbi-button cbi-button-add"
								type="button"
								disabled={readonly}
								onclick={() => createTemplate()}
							>
								{_("Create template")}
							</button>
						</div>
					</div>
				</div>
			);
		}

		const rules = templateRules(snap, currentId);
		const groups = snap.group.filter((row) => row.template === currentId);
		const usedDevices = templateDevices(snap, currentId);
		const networks = snap.network.filter((row) => row.template === currentId);
		const wifis = snap.wifi.filter((row) => row.template === currentId);
		const wifiById = new Map(wifis.map((row) => [row[".name"], row]));
		const networkById = new Map(networks.map((row) => [row[".name"], row]));
		const unboundWifis = wifis.filter(
			(wifi) => !endpointBinding(snap, currentId, { kind: "ssid", id: wifi[".name"] }),
		);
		const templateIssues = issuesFor(issues, "template", currentId);

		const togglePort = (networkId: string, port: string): void => {
			if (readonly) return;
			const binding = endpointBinding(snap, currentId, { kind: "port", id: port });
			try {
				if (binding?.network === networkId) {
					if (!binding.tagged && rules.taggedPorts) {
						bindEndpoint(currentId, { kind: "port", id: port }, networkId, true, data);
					} else {
						bindEndpoint(currentId, { kind: "port", id: port }, "", false, data);
					}
				} else {
					bindEndpoint(currentId, { kind: "port", id: port }, networkId, false, data);
				}
				refresh();
			} catch (error) {
				safeNotifyError(error);
			}
		};

		const deleteWifi = (wifiId: string): void => {
			if (readonly) return;
			removeWifi(wifiId, data);
			data.remove("fttr", wifiId);
			refresh();
		};

		const header = renderTemplateHeader({
			template: current,
			groups,
			usedDevices,
			rules,
			issues: templateIssues,
			readonly,
			onRename: (value) => {
				if (value) data.set("fttr", currentId, "name", value);
				else data.unset("fttr", currentId, "name");
				syncSidebarItemName(host, "data-template-id", currentId, value, _("New template"));
			},
			onDuplicate: () => copyTemplate(currentId),
			onDelete: () => confirmDeleteTemplate(current, wifis.length, networks.length),
		});

		const networkSection = (
			<section class="fttr-tpl-section">
				<div class="fttr-tpl-section-head">
					<div class="fttr-tpl-section-heading">
						<h4 class="fttr-tpl-section-title">{_("Networks")}</h4>
						<p class="fttr-tpl-section-desc">
							{_(
								"Each LAN port and SSID belongs to at most one VLAN network. Click a port to cycle untagged (U) or tagged (T).",
							)}
						</p>
					</div>
					<button
						class="cbi-button cbi-button-add fttr-tpl-btn-sm"
						type="button"
						disabled={readonly}
						onclick={() => void addGridItem(networkGrid, null)}
					>
						{_("Add network")}
					</button>
				</div>
				{networks.length ? (
					<div class="fttr-tpl-net-list">
						{networks.map((net) =>
							renderTemplateNetworkCard({
								snap,
								templateId: currentId,
								network: net,
								networkById,
								wifiById,
								unboundWifis,
								rules,
								issues,
								lookup,
								readonly,
								dnd,
								onTogglePort: togglePort,
								onMoveSsid: moveSsid,
								onEditNetwork: (netId) => void networkGrid.renderMoreOptionsModal(netId),
								onDeleteNetwork: confirmDeleteNetwork,
								onEditWifi: (wifiId) => void wifiGrid.renderMoreOptionsModal(wifiId),
								onCreateWifiForNetwork,
							}),
						)}
					</div>
				) : (
					<div class="fttr-tpl-default-box">
						<span class="fttr-muted">{_("No VLAN networks in this template yet.")}</span>
					</div>
				)}
			</section>
		);

		const defaultWifiSection = renderDefaultWifiList({
			snap,
			templateId: currentId,
			networks,
			unboundWifis,
			totalWifiCount: wifis.length,
			issues,
			lookup,
			readonly,
			dnd,
			onAddWifi: () => void addGridItem(wifiGrid, null),
			onMoveSsid: moveSsid,
			onEditWifi: (wifiId) => void wifiGrid.renderMoreOptionsModal(wifiId),
			onDeleteWifi: deleteWifi,
		});

		const workspace = (
			<div class="fttr-tpl-workspace">
				{sidebar}
				<div class="fttr-tpl-main">
					{header}
					{networkSection}
					{defaultWifiSection}
				</div>
			</div>
		) as HTMLElement;
		dnd.setWorkspace(workspace);
		return workspace;
	};

	refresh();
	return { element: host, refresh: () => refresh() };
}
