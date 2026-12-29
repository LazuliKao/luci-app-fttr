// SPDX-License-Identifier: Apache-2.0

import type { DeviceSync } from "../../api/generated/types";
import { uciDefaults } from "../../api/generated/uci-defaults";
import { Badge } from "../components/badge";
import type { SubGateway } from "../contracts/status";
import { type ConfigData, configData } from "./draft";
import {
	type ConfigRow,
	type ConfigSnapshot,
	deviceLookup,
	endpointBinding,
	label,
	lanPorts,
	list,
	securityRejections,
	snapshot,
	templateDevices,
	templateRules,
} from "./model";
import { bindEndpoint, duplicateTemplate, nextSectionId, removeTemplate, removeWifi } from "./operations";
import { type ConfigIssue, validateConfig } from "./validation";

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

const SECURITY_LABELS: Record<string, string> = {
	"wpa2-psk": "WPA2-PSK",
	"wpa-psk/wpa2-psk": "WPA/WPA2-PSK",
	"wpa3-sae": "WPA3-SAE",
	"wpa2-psk/wpa3-sae": "WPA2/WPA3",
	none: _("Open"),
};

type AddableGrid = LuCI.form.GridSection & {
	handleAdd(event: Event | null, name?: string): Promise<void>;
};

function openDevicesTab(anchor: HTMLElement): void {
	const mapEl = anchor.closest(".cbi-map") ?? document;
	const tab = mapEl.querySelector<HTMLElement>('.cbi-tabmenu li[data-tab="devices"]');
	const link = tab?.querySelector<HTMLElement>("a") ?? tab;
	link?.click();
}

function bandLabel(radio: unknown): string {
	return radio === "2g" ? "2.4 GHz" : "5 GHz";
}

function securityLabel(security: unknown): string {
	const value = String(security || "");
	return value ? (SECURITY_LABELS[value] ?? value) : _("Keep key");
}

function isWifiDisabled(row: ConfigRow): boolean {
	return row.enabled === "0" || row.enabled === "false";
}

function issuesFor(issues: ConfigIssue[], kind: ConfigIssue["kind"], id: string): ConfigIssue[] {
	return issues.filter((issue) => issue.kind === kind && issue.sectionId === id);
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

function nextTemplateName(data: ConfigSnapshot): string {
	const names = new Set(data.template.map((row) => String(row.name || "")));
	if (!names.has(_("New template"))) return _("New template");
	let index = 2;
	while (names.has(`${_("New template")} ${index}`)) index++;
	return `${_("New template")} ${index}`;
}

function adapterCounts(devices: ConfigRow[]): Array<[string, number]> {
	const counts = new Map<string, number>();
	for (const device of devices) {
		const adapter = String(device.provisioning_adapter || "").trim() || "none";
		counts.set(adapter, (counts.get(adapter) ?? 0) + 1);
	}
	return [...counts.entries()].sort(([left], [right]) => left.localeCompare(right));
}

function safeNotifyError(error: unknown): void {
	L.ui.addNotification(null, <p>{String(error instanceof Error ? error.message : error)}</p>, "error");
}

/**
 * Interactive two-pane editor for FTTR templates, VLAN networks, LAN port
 * bindings, and Wi-Fi SSIDs. Mutates the JSONMap draft directly so switching
 * templates or toggling ports never triggers a full-form save.
 */
export function renderTemplateWorkspace(options: TemplateWorkspaceOptions): HTMLElement {
	const { section, selected, select, wifiGrid, networkGrid, onCreateWifiForNetwork } = options;
	const data: ConfigData = configData(section.map);
	const lookup = deviceLookup(options.connected, options.devices);
	const host = (<div class="fttr-tpl-host" />) as HTMLElement;

	const refresh = (focusNameInput = false): void => {
		const content = buildWorkspace();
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
	};

	const createTemplate = (): void => {
		if (section.map.readonly) return;
		const snap = snapshot(data);
		const id = nextSectionId("template", data);
		data.add("fttr", "template", id);
		data.set("fttr", id, "name", nextTemplateName(snap));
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

	const buildWorkspace = (): HTMLElement => {
		const readonly = Boolean(section.map.readonly);
		const snap = snapshot(data);
		const issues = validateConfig(snap);
		const currentId =
			snap.template.find((row) => row[".name"] === selected())?.[".name"] ?? snap.template[0]?.[".name"] ?? "";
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
		const adapters = adapterCounts(usedDevices);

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

		const moveSsid = (wifiId: string, networkId: string): void => {
			if (readonly) return;
			try {
				bindEndpoint(currentId, { kind: "ssid", id: wifiId }, networkId, false, data);
				refresh();
			} catch (error) {
				safeNotifyError(error);
			}
		};

		const deleteNetwork = (networkId: string): void => {
			if (readonly) return;
			data.remove("fttr", networkId);
			refresh();
		};

		const deleteWifi = (wifiId: string): void => {
			if (readonly) return;
			removeWifi(wifiId, data);
			data.remove("fttr", wifiId);
			refresh();
		};

		const header = (
			<div class="fttr-tpl-header">
				<div class="fttr-tpl-header-top">
					<div class="fttr-tpl-name-field">
						<input
							type="text"
							class={`fttr-tpl-name-input${templateIssues.length ? " is-invalid" : ""}`}
							aria-label={_("Template name")}
							placeholder={_("Template name")}
							value={String(current.name ?? "")}
							disabled={readonly}
							oninput={(event: Event) => {
								const input = event.currentTarget as HTMLInputElement;
								const value = input.value;
								if (value) data.set("fttr", currentId, "name", value);
								else data.unset("fttr", currentId, "name");
								input.classList.toggle("is-invalid", !value.trim());
								const item = host.querySelector<HTMLElement>(
									`.fttr-tpl-item[data-template-id="${CSS.escape(currentId)}"] .fttr-tpl-item-name`,
								);
								if (item) item.textContent = value || _("New template");
							}}
						/>
					</div>
					<div class="fttr-tpl-header-actions">
						<button
							class="cbi-button cbi-button-action fttr-tpl-btn-sm"
							type="button"
							disabled={readonly}
							onclick={() => copyTemplate(currentId)}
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
							onclick={() => confirmDeleteTemplate(current, wifis.length, networks.length)}
						>
							{_("Delete")}
						</button>
					</div>
				</div>
				{templateIssues.length ? (
					<ul class="fttr-tpl-issues">
						{templateIssues.map((issue) => (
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
						onclick={(event: Event) => openDevicesTab(event.currentTarget as HTMLElement)}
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
						{rules.zeroPriority ? (
							<Badge tone="neutral">{_("OpenWrt OMCI: PCP 0, unique VLANs")}</Badge>
						) : null}
						{!rules.taggedPorts ? <Badge tone="neutral">{_("Tagged LAN ports: OMCI only")}</Badge> : null}
					</div>
				) : null}
				{!rules.wanNetworks ? (
					<div class="fttr-tpl-banner">
						{_(
							"HWTC SmartLink skips WAN networks and VLAN-bound SSIDs; unbound SSIDs are still provisioned.",
						)}
					</div>
				) : null}
			</div>
		);

		const networkSection = (
			<section class="fttr-tpl-section">
				<div class="fttr-tpl-section-head">
					<h4 class="fttr-tpl-section-title">{_("Networks")}</h4>
					<button
						class="cbi-button cbi-button-add fttr-tpl-btn-sm"
						type="button"
						disabled={readonly}
						onclick={() => (networkGrid as AddableGrid).handleAdd(null)}
					>
						{_("Add network")}
					</button>
				</div>
				<p class="fttr-tpl-section-desc">
					{_(
						"Each LAN port and SSID belongs to at most one VLAN network. Click a port to cycle untagged (U) or tagged (T).",
					)}
				</p>
				{networks.length ? (
					<div class="fttr-tpl-net-list">
						{networks.map((net) => {
							const netId = net[".name"];
							const netIssues = issuesFor(issues, "network", netId);
							const services = list(net.service_list);
							const priority = String(net.priority ?? uciDefaults.network.priority ?? "0");
							const boundSsids = list(net.ssid)
								.map((id) => wifiById.get(id))
								.filter((row): row is ConfigRow => row != null);
							return (
								<div class={`fttr-tpl-net-card${netIssues.length ? " has-issue" : ""}`}>
									<div class="fttr-tpl-net-head">
										<div class="fttr-tpl-net-info">
											<span class="fttr-tpl-net-name">
												{String(net.name || _("New network"))}
											</span>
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
												onclick={() => networkGrid.renderMoreOptionsModal(netId)}
											>
												{_("Edit")}
											</button>
											<button
												class="cbi-button cbi-button-negative fttr-tpl-btn-sm"
												type="button"
												disabled={readonly}
												onclick={() => deleteNetwork(netId)}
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
												const binding = endpointBinding(snap, currentId, {
													kind: "port",
													id: port,
												});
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
												const title = onThis
													? tagged
														? _("%s tagged on this network. Click to unbind.").format(
																port.toUpperCase(),
															)
														: rules.taggedPorts
															? _(
																	"%s untagged on this network. Click for tagged, again to unbind.",
																).format(port.toUpperCase())
															: _("%s untagged on this network. Click to unbind.").format(
																	port.toUpperCase(),
																)
													: onOther
														? _(
																"%s is bound to %s. Click to move here as untagged.",
															).format(
																port.toUpperCase(),
																otherRow ? label(otherRow) : otherNetId,
															)
														: _("Click to bind %s untagged to this network.").format(
																port.toUpperCase(),
															);
												return (
													<button
														type="button"
														class={cls}
														disabled={readonly}
														title={title}
														data-port={port}
														onclick={() => togglePort(netId, port)}
													>
														<span>{port.toUpperCase()}</span>
														<span class="fttr-tpl-port-mode">{mode}</span>
														{onOther ? (
															<span class="fttr-tpl-port-owner">
																{otherRow ? label(otherRow) : otherNetId}
															</span>
														) : null}
													</button>
												);
											})}
										</div>
									</div>
									<div class="fttr-tpl-row">
										<span class="fttr-tpl-row-label">{_("Wi-Fi")}</span>
										<div class="fttr-tpl-ssids">
											{boundSsids.map((wifi) => {
												const wifiId = wifi[".name"];
												const security = String(wifi.security || "");
												const rejected = securityRejections(snap, currentId, security, lookup);
												const disabled = isWifiDisabled(wifi);
												const wifiIssues = issuesFor(issues, "wifi", wifiId);
												const warn = Boolean(rejected.length || wifiIssues.length);
												return (
													<span
														class={`fttr-tpl-ssid-chip${disabled ? " is-disabled" : ""}${warn ? " has-warning" : ""}`}
														title={
															rejected.length
																? _("Not supported by: %s").format(rejected.join(", "))
																: wifiIssues.map((issue) => issue.message).join("; ") ||
																	undefined
														}
													>
														<button
															type="button"
															class="fttr-tpl-ssid-btn"
															disabled={readonly}
															onclick={() => wifiGrid.renderMoreOptionsModal(wifiId)}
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
															aria-label={_("Unbind %s").format(
																String(wifi.ssid || wifiId),
															)}
															title={_("Move to default network")}
															disabled={readonly}
															onclick={() => moveSsid(wifiId, "")}
														>
															×
														</button>
													</span>
												);
											})}
											{unboundWifis.length && !readonly ? (
												<select
													class="cbi-input-select fttr-tpl-inline-select"
													aria-label={_("Bind existing SSID")}
													onchange={(event: Event) => {
														const selectEl = event.currentTarget as HTMLSelectElement;
														if (!selectEl.value) return;
														moveSsid(selectEl.value, netId);
													}}
												>
													<option value="">{_("+ Bind SSID…")}</option>
													{unboundWifis.map((wifi) => (
														<option value={wifi[".name"]}>
															{String(wifi.ssid || wifi[".name"])} (
															{bandLabel(wifi.radio)})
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
												{_("+ New SSID")}
											</button>
										</div>
									</div>
								</div>
							);
						})}
					</div>
				) : (
					<div class="fttr-tpl-default-box">
						<span class="fttr-muted">{_("No VLAN networks in this template yet.")}</span>
					</div>
				)}
			</section>
		);

		const defaultWifiSection = (
			<section class="fttr-tpl-section">
				<div class="fttr-tpl-section-head">
					<h4 class="fttr-tpl-section-title">{_("Wi-Fi on default network")}</h4>
					<button
						class="cbi-button cbi-button-add fttr-tpl-btn-sm"
						type="button"
						disabled={readonly}
						onclick={() => (wifiGrid as AddableGrid).handleAdd(null)}
					>
						{_("Add SSID")}
					</button>
				</div>
				<p class="fttr-tpl-section-desc">
					{_(
						"SSIDs not bound to a VLAN network above use the device's default network. Each SSID can belong to at most one network.",
					)}
				</p>
				<div class="fttr-tpl-default-box">
					{unboundWifis.length ? (
						unboundWifis.map((wifi) => {
							const wifiId = wifi[".name"];
							const security = String(wifi.security || "");
							const rejected = securityRejections(snap, currentId, security, lookup);
							const disabled = isWifiDisabled(wifi);
							const wifiIssues = issuesFor(issues, "wifi", wifiId);
							return (
								<div
									class={`fttr-tpl-wifi-card${rejected.length || wifiIssues.length ? " has-warning" : ""}`}
								>
									<div class="fttr-tpl-wifi-info">
										<strong>{String(wifi.ssid || wifiId)}</strong>
										<Badge tone="neutral">{bandLabel(wifi.radio)}</Badge>
										<Badge tone={rejected.length ? "warning" : "neutral"}>
											{rejected.length
												? `${securityLabel(security)} (${_("not supported")})`
												: securityLabel(security)}
										</Badge>
										{disabled ? <Badge tone="neutral">{_("Disabled")}</Badge> : null}
										{wifiIssues.map((issue) => (
											<Badge tone="danger">{issue.message}</Badge>
										))}
									</div>
									<div class="fttr-tpl-wifi-actions">
										{networks.length ? (
											<select
												class="cbi-input-select fttr-tpl-inline-select"
												aria-label={_("Bind to network")}
												disabled={readonly}
												onchange={(event: Event) => {
													const selectEl = event.currentTarget as HTMLSelectElement;
													if (!selectEl.value) return;
													moveSsid(wifiId, selectEl.value);
												}}
											>
												<option value="">{_("Bind to network…")}</option>
												{networks.map((net) => (
													<option value={net[".name"]}>
														{label(net)} (VLAN {String(net.vlan ?? "—")})
													</option>
												))}
											</select>
										) : null}
										<button
											class="cbi-button cbi-button-action fttr-tpl-btn-sm"
											type="button"
											disabled={readonly}
											onclick={() => wifiGrid.renderMoreOptionsModal(wifiId)}
										>
											{_("Edit")}
										</button>
										<button
											class="cbi-button cbi-button-negative fttr-tpl-btn-sm"
											type="button"
											disabled={readonly}
											onclick={() => deleteWifi(wifiId)}
										>
											{_("Delete")}
										</button>
									</div>
								</div>
							);
						})
					) : (
						<span class="fttr-muted">
							{wifis.length
								? _("All SSIDs in this template are bound to a VLAN network above.")
								: _("No SSIDs in this template yet.")}
						</span>
					)}
				</div>
			</section>
		);

		return (
			<div class="fttr-tpl-workspace">
				{sidebar}
				<div class="fttr-tpl-main">
					{header}
					{networkSection}
					{defaultWifiSection}
				</div>
			</div>
		);
	};

	refresh();
	return host;
}
