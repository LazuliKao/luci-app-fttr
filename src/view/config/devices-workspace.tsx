// SPDX-License-Identifier: Apache-2.0

import { Badge } from "../components/badge";
import type { PlatformInfoReply } from "../contracts/api";
import { platformOnuLabel } from "../contracts/platform";
import type { FttrStatus } from "../contracts/status";
import { createDeviceDndController } from "./devices-dnd";
import { type ConfigData, configData } from "./draft";
import { type ConfigRow, type ConfigSnapshot, label, snapshot } from "./model";
import { nextSectionId, removeGroup } from "./operations";
import { type ConfigIssue, validateConfig } from "./validation";
import {
	adapterCounts,
	issuesFor,
	nextNamedItem,
	openConfigTab,
	renderDragHandle,
	replaceHostContent,
	safeNotifyError,
	syncSidebarItemName,
	updatePopoverPlacement,
} from "./workspace";

export interface ConnectedDeviceSummary {
	serial_number: string;
	model?: string;
	vendor?: string;
	state?: string;
	onu_id?: number;
}

export interface DevicesWorkspaceOptions {
	section: LuCI.form.AbstractSection;
	deviceGrid: LuCI.form.GridSection;
	connected: ConnectedDeviceSummary[];
	platform: PlatformInfoReply;
	pinning?: FttrStatus["onu_pinning"];
	supportsPinning: boolean;
	onAddDevice: (groupId: string) => void;
	onConfigureDiscovered: (serial: string, groupId: string) => void;
}

export interface DevicesWorkspaceHandle {
	element: HTMLElement;
	refresh: () => void;
	openDevice: (serial: string) => void;
}

const VIEW_ALL = "__all__";
const VIEW_UNASSIGNED = "__unassigned__";

function groupHasIssues(data: ConfigSnapshot, issues: ConfigIssue[], groupId: string): boolean {
	const deviceIds = new Set(data.device.filter((row) => row.group === groupId).map((row) => row[".name"]));
	return issues.some(
		(issue) =>
			(issue.kind === "group" && issue.sectionId === groupId) ||
			(issue.kind === "device" && deviceIds.has(issue.sectionId)),
	);
}

function isUnassigned(row: ConfigRow, groupIds: Set<string>): boolean {
	const groupId = String(row.group || "");
	return !groupId || !groupIds.has(groupId);
}

/**
 * Interactive two-pane workspace for FTTR groups, devices, and discovered
 * unconfigured ONUs. Mutates the JSONMap draft directly so switching groups,
 * renaming groups, changing templates, or moving devices never triggers a
 * full-form save.
 */
export function renderDevicesWorkspace(options: DevicesWorkspaceOptions): DevicesWorkspaceHandle {
	const { section, deviceGrid, connected, platform, pinning, supportsPinning, onAddDevice, onConfigureDiscovered } =
		options;
	const data: ConfigData = configData(section.map);
	const bySerial = new Map(connected.map((device) => [device.serial_number.toUpperCase(), device]));
	const host = (<div class="fttr-tpl-host" />) as HTMLElement;
	let selected = "";

	const refresh = (focusNameInput = false): void => {
		replaceHostContent(host, buildWorkspace(), focusNameInput);
	};

	const createGroup = (): void => {
		if (section.map.readonly) return;
		const snap = snapshot(data);
		const id = nextSectionId("group", data);
		data.add("fttr", "group", id);
		data.set("fttr", id, "name", nextNamedItem(snap.group, _("New group")));
		const firstTemplate = snap.template[0]?.[".name"];
		if (firstTemplate) data.set("fttr", id, "template", firstTemplate);
		selected = id;
		refresh(true);
	};

	const deleteGroup = (id: string): void => {
		if (section.map.readonly) return;
		try {
			removeGroup(id, data);
			data.remove("fttr", id);
			selected = data.sections("fttr", "group")[0]?.[".name"] ?? VIEW_ALL;
			refresh();
		} catch (error) {
			safeNotifyError(error);
		}
	};

	const moveDevice = (deviceId: string, groupId: string): void => {
		if (section.map.readonly) return;
		if (groupId) data.set("fttr", deviceId, "group", groupId);
		else data.unset("fttr", deviceId, "group");
		refresh();
	};

	const deleteDevice = (deviceId: string): void => {
		if (section.map.readonly) return;
		data.remove("fttr", deviceId);
		refresh();
	};

	const dnd = createDeviceDndController({
		isReadonly: () => Boolean(section.map.readonly),
		onMoveDevice: (deviceId, groupId) => moveDevice(deviceId, groupId),
		onDropDiscovered: (serial, groupId) => {
			if (selected !== groupId) {
				selected = groupId;
				refresh();
			}
			onConfigureDiscovered(serial, groupId);
		},
	});

	const currentTargetGroup = (snap: ConfigSnapshot): string => {
		return snap.group.some((row) => row[".name"] === selected) ? selected : "";
	};

	const openDevice = (rawSerial: string): void => {
		const serial = rawSerial.trim().toUpperCase();
		if (!serial) return;
		const snap = snapshot(data);
		const existing = snap.device.find((row) => String(row.optical_sn ?? "").toUpperCase() === serial);
		if (existing) {
			const groupId = String(existing.group || "");
			const groupIds = new Set(snap.group.map((row) => row[".name"]));
			selected = groupId && groupIds.has(groupId) ? groupId : VIEW_UNASSIGNED;
			refresh();
			void deviceGrid.renderMoreOptionsModal(existing[".name"]);
			return;
		}
		const discovered = bySerial.get(serial);
		if (discovered) {
			onConfigureDiscovered(discovered.serial_number, currentTargetGroup(snap));
		}
	};

	const renderDeviceCard = (
		device: ConfigRow,
		snap: ConfigSnapshot,
		issues: ConfigIssue[],
		groupIds: Set<string>,
		templateById: Map<string, ConfigRow>,
		readonly: boolean,
	): HTMLElement => {
		const id = device[".name"];
		const serial = String(device.optical_sn || "");
		const canonical = serial.toUpperCase();
		const live = canonical ? bySerial.get(canonical) : undefined;
		const model = live?.model || String(device.model || _("Unknown model"));
		const connectedO5 = live?.state === "o5_operation";
		const devIssues = issuesFor(issues, "device", id);
		const omci = String(device.omci_adapter || "generic");
		const bootstrap = String(device.bootstrap_adapter || "none");
		const provisioning = String(device.provisioning_adapter || "none");
		const activePin = canonical ? pinning?.active[canonical] : undefined;
		const actualOnu = live?.onu_id;
		const desiredRaw = device.onu_id;
		const desiredPin = desiredRaw == null || desiredRaw === "" ? undefined : Number(desiredRaw);
		const pendingPin = desiredPin !== activePin;
		const currentGroup = String(device.group || "");
		const hasBrokenGroup = Boolean(currentGroup && !groupIds.has(currentGroup));
		const groupRow = currentGroup ? snap.group.find((g) => g[".name"] === currentGroup) : undefined;
		const tplId = groupRow ? String(groupRow.template || "") : "";
		const tplRow = tplId ? templateById.get(tplId) : undefined;
		const ifaceText = actualOnu != null ? platformOnuLabel(platform, actualOnu) : "";
		const crEnabled = device.connection_request !== "0" && device.connection_request !== "false";
		const crPort = String(device.connection_request_port || "");
		const crMac = String(device.connection_request_mac || "");
		const cleanupMode = String(device.wifi_cleanup || "disable");

		const metaParts = [
			ifaceText,
			`OMCI: ${omci}`,
			provisioning === "none" ? _("No provisioning") : `${_("Business")}: ${provisioning}`,
			bootstrap !== "none" ? `ACS: ${bootstrap}` : "",
		].filter(Boolean);

		const detailRows: Array<[string, string]> = [
			[_("Section ID"), id],
			[_("Optical SN"), serial || "—"],
			[_("Model"), model],
			[_("Link state"), connectedO5 ? _("Connected (O5)") : _("Offline")],
			[
				_("Interface"),
				supportsPinning
					? [
							ifaceText || _("Not registered"),
							activePin != null
								? `${_("Reserved")}: ${platformOnuLabel(platform, activePin)}`
								: _("Auto"),
							pendingPin ? _("Pending restart") : "",
						]
							.filter(Boolean)
							.join(" · ")
					: ifaceText || _("Not registered"),
			],
			[_("OMCI adapter"), omci],
			[_("Business provisioning"), provisioning],
			[_("ACS bootstrap"), bootstrap],
			[
				_("Group / template"),
				hasBrokenGroup
					? _("Missing group: %s").format(currentGroup)
					: groupRow
						? `${label(groupRow)} · ${tplRow ? label(tplRow) : tplId || _("No template")}`
						: _("No group"),
			],
			[
				_("Connection Request"),
				crEnabled
					? [_("Enabled"), crPort ? `:${crPort}` : "", crMac ? `(${crMac})` : ""].filter(Boolean).join(" ")
					: _("Disabled"),
			],
			[_("Unconfigured WLANs"), cleanupMode],
		];

		const popoverAnchor = (
			<div class="fttr-dev-popover-anchor">
				<span class="fttr-dev-model">{model}</span>
				{serial ? <span class="fttr-dev-sn">{serial}</span> : null}
				<span class="fttr-dev-info-hint" aria-hidden="true">
					i
				</span>
				<div class="fttr-dev-popover" role="tooltip">
					<dl class="fttr-dev-popover-grid">
						{detailRows.map(([k, v]) => (
							<div class="fttr-dev-popover-row">
								<dt>{k}</dt>
								<dd>{v}</dd>
							</div>
						))}
					</dl>
					{devIssues.length ? (
						<ul class="fttr-tpl-issues fttr-dev-popover-issues">
							{devIssues.map((issue) => (
								<li>{issue.message}</li>
							))}
						</ul>
					) : null}
				</div>
			</div>
		) as HTMLElement;
		popoverAnchor.addEventListener?.("mouseenter", (event) => updatePopoverPlacement(event, ".fttr-dev-popover"));
		popoverAnchor.addEventListener?.("focusin", (event) => updatePopoverPlacement(event, ".fttr-dev-popover"));

		const handle = !readonly ? renderDragHandle(_("Drag to move to a group")) : null;
		const card = (
			<div class={`fttr-dev-card${devIssues.length ? " has-issue" : ""}`} data-device-sn={canonical}>
				<div class="fttr-dev-card-lead">
					{handle}
					<div class="fttr-dev-card-main">
						<div class="fttr-dev-card-title">
							{popoverAnchor}
							<Badge tone={connectedO5 ? "success" : "neutral"}>
								{connectedO5 ? _("Connected") : _("Offline")}
							</Badge>
							{supportsPinning && activePin != null ? (
								<Badge tone="info">{`${_("Reserved")}: ${platformOnuLabel(platform, activePin)}`}</Badge>
							) : null}
							{supportsPinning && pendingPin ? (
								<Badge tone="warning">{_("Pending restart")}</Badge>
							) : null}
							{hasBrokenGroup ? (
								<Badge tone="danger">{_("Missing group: %s").format(currentGroup)}</Badge>
							) : null}
							{devIssues.map((issue) => (
								<Badge tone="danger">{issue.message}</Badge>
							))}
						</div>
						<div class="fttr-dev-card-meta">
							<span class="fttr-dev-meta-text">{metaParts.join(" · ")}</span>
						</div>
					</div>
				</div>
				<div class="fttr-dev-card-actions">
					<select
						class="cbi-input-select fttr-tpl-inline-select"
						aria-label={_("Move to group")}
						disabled={readonly}
						onchange={(event: Event) => {
							const el = event.currentTarget as HTMLSelectElement;
							moveDevice(id, el.value);
						}}
					>
						<option value="" selected={!currentGroup}>
							{_("No group")}
						</option>
						{hasBrokenGroup ? (
							<option value={currentGroup} selected>
								{_("Missing group: %s").format(currentGroup)}
							</option>
						) : null}
						{snap.group.map((group) => (
							<option value={group[".name"]} selected={currentGroup === group[".name"]}>
								{label(group)}
							</option>
						))}
					</select>
					<button
						type="button"
						class="cbi-button cbi-button-action fttr-tpl-btn-sm"
						disabled={readonly}
						onclick={() => deviceGrid.renderMoreOptionsModal(id)}
					>
						{_("Edit")}
					</button>
					<button
						type="button"
						class="cbi-button cbi-button-negative fttr-tpl-btn-sm"
						disabled={readonly}
						onclick={() => deleteDevice(id)}
					>
						{_("Delete")}
					</button>
				</div>
			</div>
		) as HTMLElement;
		if (handle) {
			dnd.bindDragHandle(handle, card, { kind: "device", deviceId: id, currentGroup });
		}
		return card;
	};

	const buildWorkspace = (): HTMLElement => {
		dnd.beginRender();
		const readonly = Boolean(section.map.readonly);
		const snap = snapshot(data);
		const issues = validateConfig(snap);
		const groupIds = new Set(snap.group.map((row) => row[".name"]));
		const unassignedDevices = snap.device.filter((row) => isUnassigned(row, groupIds));
		const configuredSerials = new Set(
			snap.device.map((row) => String(row.optical_sn ?? "").toUpperCase()).filter(Boolean),
		);
		const discoveredUnconfigured = connected.filter(
			(device) => device.state === "o5_operation" && !configuredSerials.has(device.serial_number.toUpperCase()),
		);

		if (
			selected !== VIEW_ALL &&
			selected !== VIEW_UNASSIGNED &&
			!snap.group.some((row) => row[".name"] === selected)
		) {
			selected = snap.group[0]?.[".name"] ?? VIEW_ALL;
		}
		if (selected === VIEW_UNASSIGNED && !unassignedDevices.length) {
			selected = snap.group[0]?.[".name"] ?? VIEW_ALL;
		}

		const activeGroup = snap.group.find((row) => row[".name"] === selected);
		const visibleDevices = activeGroup
			? snap.device.filter((row) => row.group === activeGroup[".name"])
			: selected === VIEW_UNASSIGNED
				? unassignedDevices
				: snap.device;
		const templateById = new Map(snap.template.map((row) => [row[".name"], row]));

		const sidebar = (
			<aside class="fttr-tpl-sidebar" aria-label={_("Groups")}>
				<div class="fttr-tpl-sidebar-head">
					<span class="fttr-tpl-sidebar-title">{_("Groups")}</span>
					<button
						type="button"
						class="cbi-button cbi-button-add fttr-tpl-btn-sm"
						disabled={readonly}
						onclick={() => createGroup()}
					>
						{_("Add")}
					</button>
				</div>
				<div class="fttr-tpl-list">
					{snap.group.map((group) => {
						const id = group[".name"];
						const memberCount = snap.device.filter((row) => row.group === id).length;
						const tplId = String(group.template || "");
						const tpl = tplId ? templateById.get(tplId) : undefined;
						const tplLabel = tpl ? label(tpl) : tplId || _("No template");
						const hasError = groupHasIssues(snap, issues, id);
						const active = selected === id;
						const button = (
							<button
								type="button"
								class={`fttr-tpl-item${active ? " is-active" : ""}`}
								data-group-id={id}
								aria-pressed={active ? "true" : "false"}
								onclick={() => {
									selected = id;
									refresh();
								}}
							>
								<span class="fttr-tpl-item-row">
									<span class="fttr-tpl-item-name">{label(group)}</span>
									{hasError ? (
										<span class="fttr-tpl-item-dot" title={_("Configuration issues")} />
									) : null}
								</span>
								<span class="fttr-tpl-item-meta">
									{_("%s devices · %s").format(String(memberCount), tplLabel)}
								</span>
							</button>
						) as HTMLElement;
						dnd.bindDropTarget(button, { kind: "group", groupId: id });
						return button;
					})}
					{!snap.group.length ? <p class="fttr-tpl-sidebar-empty">{_("No groups yet.")}</p> : null}
					<div class="fttr-dev-sidebar-divider" />
					{unassignedDevices.length
						? (() => {
								const unassignedBtn = (
									<button
										type="button"
										class={`fttr-tpl-item${selected === VIEW_UNASSIGNED ? " is-active" : ""}`}
										data-group-id={VIEW_UNASSIGNED}
										aria-pressed={selected === VIEW_UNASSIGNED ? "true" : "false"}
										onclick={() => {
											selected = VIEW_UNASSIGNED;
											refresh();
										}}
									>
										<span class="fttr-tpl-item-row">
											<span class="fttr-tpl-item-name">{_("Unassigned")}</span>
											<span class="fttr-tpl-item-dot" title={_("Check group assignment")} />
										</span>
										<span class="fttr-tpl-item-meta">
											{_("%s devices").format(String(unassignedDevices.length))}
										</span>
									</button>
								) as HTMLElement;
								dnd.bindDropTarget(unassignedBtn, { kind: "unassigned" });
								return unassignedBtn;
							})()
						: null}
					<button
						type="button"
						class={`fttr-tpl-item${selected === VIEW_ALL ? " is-active" : ""}`}
						data-group-id={VIEW_ALL}
						aria-pressed={selected === VIEW_ALL ? "true" : "false"}
						onclick={() => {
							selected = VIEW_ALL;
							refresh();
						}}
					>
						<span class="fttr-tpl-item-row">
							<span class="fttr-tpl-item-name">{_("All devices")}</span>
						</span>
						<span class="fttr-tpl-item-meta">{_("%s devices").format(String(snap.device.length))}</span>
					</button>
				</div>
			</aside>
		);

		let header: HTMLElement;
		if (activeGroup) {
			const groupId = activeGroup[".name"];
			const groupIssues = issuesFor(issues, "group", groupId);
			const tplId = String(activeGroup.template || "");
			const tplExists = Boolean(tplId && templateById.has(tplId));
			const adapters = adapterCounts(visibleDevices);

			header = (
				<div class="fttr-tpl-header">
					<div class="fttr-tpl-header-top">
						<div class="fttr-tpl-name-field">
							<input
								type="text"
								class={`fttr-tpl-name-input${groupIssues.length ? " is-invalid" : ""}`}
								aria-label={_("Group name")}
								placeholder={groupId}
								value={String(activeGroup.name ?? "")}
								disabled={readonly}
								oninput={(event: Event) => {
									const input = event.currentTarget as HTMLInputElement;
									const value = input.value;
									if (value) data.set("fttr", groupId, "name", value);
									else data.unset("fttr", groupId, "name");
									input.classList.toggle("is-invalid", !value.trim());
									syncSidebarItemName(host, "data-group-id", groupId, value, groupId);
								}}
							/>
						</div>
						<div class="fttr-tpl-header-actions">
							<button
								type="button"
								class="cbi-button cbi-button-negative fttr-tpl-btn-sm"
								disabled={readonly || visibleDevices.length > 0}
								title={
									visibleDevices.length > 0
										? _("Reassign devices in this group before deleting it.")
										: _("Delete group")
								}
								onclick={() => deleteGroup(groupId)}
							>
								{_("Delete")}
							</button>
						</div>
					</div>
					<div class="fttr-dev-tpl-row">
						<span>{_("Template")}</span>
						<select
							class="cbi-input-select fttr-dev-tpl-select"
							aria-label={_("Template")}
							disabled={readonly}
							onchange={(event: Event) => {
								const el = event.currentTarget as HTMLSelectElement;
								if (el.value) data.set("fttr", groupId, "template", el.value);
								else data.unset("fttr", groupId, "template");
								refresh();
							}}
						>
							<option value="" selected={!tplId}>
								{_("Select template…")}
							</option>
							{tplId && !tplExists ? (
								<option value={tplId} selected>
									{_("Missing template: %s").format(tplId)}
								</option>
							) : null}
							{snap.template.map((tpl) => (
								<option value={tpl[".name"]} selected={tplId === tpl[".name"]}>
									{label(tpl)}
								</option>
							))}
						</select>
						<button
							type="button"
							class="fttr-tpl-link"
							onclick={(event: Event) => openConfigTab(event.currentTarget as HTMLElement, "templates")}
						>
							{_("Manage in Templates")}
						</button>
					</div>
					{groupIssues.length ? (
						<ul class="fttr-tpl-issues">
							{groupIssues.map((issue) => (
								<li>{issue.message}</li>
							))}
						</ul>
					) : null}
					{adapters.length ? (
						<div class="fttr-tpl-hints">
							{adapters.map(([adapter, count]) => (
								<Badge tone="info">
									{adapter} ×{count}
								</Badge>
							))}
						</div>
					) : null}
				</div>
			);
		} else {
			header = (
				<div class="fttr-tpl-header">
					<div class="fttr-tpl-header-top">
						<h4 class="fttr-tpl-section-title">
							{selected === VIEW_UNASSIGNED ? _("Unassigned devices") : _("All devices")}
						</h4>
					</div>
					<p class="fttr-tpl-section-desc">
						{selected === VIEW_UNASSIGNED
							? _("Devices without a valid group assignment. Assign them to a group to apply a template.")
							: _("Overview of all configured FTTR devices across every group.")}
					</p>
				</div>
			);
		}

		const devicesDropZone = (
			<div class="fttr-dev-drop-zone">
				{visibleDevices.length ? (
					<div class="fttr-dev-list">
						{visibleDevices.map((device) =>
							renderDeviceCard(device, snap, issues, groupIds, templateById, readonly),
						)}
					</div>
				) : (
					<div class="fttr-tpl-default-box">
						<span class="fttr-muted">
							{activeGroup
								? _("No devices in this group yet. Move an existing device here or add one.")
								: _("No devices configured yet.")}
						</span>
					</div>
				)}
			</div>
		) as HTMLElement;
		if (activeGroup) {
			dnd.bindDropTarget(devicesDropZone, { kind: "group", groupId: activeGroup[".name"] });
		}

		const devicesSection = (
			<section class="fttr-tpl-section">
				<div class="fttr-tpl-section-head">
					<h4 class="fttr-tpl-section-title">{_("Devices (%s)").format(String(visibleDevices.length))}</h4>
					<button
						type="button"
						class="cbi-button cbi-button-add fttr-tpl-btn-sm"
						disabled={readonly}
						onclick={() => onAddDevice(currentTargetGroup(snap))}
					>
						{_("Add device")}
					</button>
				</div>
				{devicesDropZone}
			</section>
		);

		const discoveredSection = discoveredUnconfigured.length ? (
			<section class="fttr-tpl-section">
				<div class="fttr-tpl-section-head">
					<h4 class="fttr-tpl-section-title">
						{_("Discovered unconfigured devices (%s)").format(String(discoveredUnconfigured.length))}
					</h4>
				</div>
				<p class="fttr-tpl-section-desc">
					{_("Online O5 devices detected on the optical link that have not been added to FTTR yet.")}
				</p>
				<div class="fttr-dev-list">
					{discoveredUnconfigured.map((device) => {
						const handle = !readonly ? renderDragHandle(_("Drag to configure in a group")) : null;
						const card = (
							<div
								class="fttr-dev-card is-discovered"
								data-discovered-sn={device.serial_number.toUpperCase()}
							>
								<div class="fttr-dev-card-lead">
									{handle}
									<div class="fttr-dev-card-main">
										<div class="fttr-dev-card-title">
											<span class="fttr-dev-model">{device.model || _("Unknown model")}</span>
											<span class="fttr-dev-sn">{device.serial_number}</span>
											<Badge tone="success">{_("O5")}</Badge>
											{device.onu_id != null ? (
												<Badge tone="neutral">
													{platformOnuLabel(platform, device.onu_id)}
												</Badge>
											) : null}
										</div>
									</div>
								</div>
								<div class="fttr-dev-card-actions">
									<button
										type="button"
										class="cbi-button cbi-button-add fttr-tpl-btn-sm"
										disabled={readonly}
										onclick={() =>
											onConfigureDiscovered(device.serial_number, currentTargetGroup(snap))
										}
									>
										{_("Configure")}
									</button>
								</div>
							</div>
						) as HTMLElement;
						if (handle) {
							dnd.bindDragHandle(handle, card, { kind: "discovered", serial: device.serial_number });
						}
						return card;
					})}
				</div>
			</section>
		) : null;

		const workspace = (
			<div class="fttr-tpl-workspace">
				{sidebar}
				<div class="fttr-tpl-main">
					{header}
					{devicesSection}
					{discoveredSection}
				</div>
			</div>
		) as HTMLElement;
		dnd.setWorkspace(workspace);
		return workspace;
	};

	refresh();
	return { element: host, refresh, openDevice };
}
