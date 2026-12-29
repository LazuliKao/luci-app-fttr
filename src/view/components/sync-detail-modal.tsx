// SPDX-License-Identifier: Apache-2.0

import type { AcsWakeStatus } from "../../api/generated/types";
import type { AcsBootstrap, DeviceSync, Lifecycle, SyncItem } from "../contracts/provisioning";
import tokensCss from "../styles/tokens.scss?inline";
import badgeCss from "./badge.scss?inline";
import { formatDate as date, formatAge, text } from "./formatters";
import { fttrUrl } from "./navigation";
import { OmciAuthDiagnostic } from "./omci-auth-diagnostic";
import onuDetailsCss from "./onu-details.scss?inline";
import modalCss from "./sync-detail-modal.scss?inline";
import { createTabMenu, type TabItem } from "./tabs";
import { ViewStyle } from "./view-style";

const STATE_I18N: Record<string, { label: string; type: "success" | "warning" | "danger" | "info" | "neutral" }> = {
	ready: { label: _("Ready"), type: "success" },
	verified: { label: _("Verified"), type: "success" },
	online: { label: _("Online"), type: "success" },
	completed: { label: _("Completed"), type: "success" },
	finished: { label: _("Finished"), type: "success" },
	applied: { label: _("Applied"), type: "success" },
	waiting_inform: { label: _("Waiting Inform"), type: "warning" },
	waiting_transport: { label: _("Waiting transport"), type: "warning" },
	waiting_identity: { label: _("Waiting identity"), type: "warning" },
	offline_or_stale: { label: _("Offline or stale"), type: "warning" },
	manual_required: { label: _("Manual setup required"), type: "warning" },
	not_configured: { label: _("Not configured"), type: "warning" },
	not_required: { label: _("Not required"), type: "neutral" },
	waiting_acs: { label: _("Waiting ACS listener"), type: "warning" },
	reading: { label: _("Reading settings"), type: "info" },
	configuring: { label: _("Configuring settings"), type: "info" },
	verifying: { label: _("Verifying settings"), type: "info" },
	retry_wait: { label: _("Waiting to retry"), type: "warning" },
	discovering_management_wan: { label: _("Discovering management WAN"), type: "info" },
	configuring_management_wan: { label: _("Configuring management WAN"), type: "info" },
	verifying_management_wan: { label: _("Verifying management WAN"), type: "info" },
	pending: { label: _("Pending"), type: "warning" },
	awaiting_apply: { label: _("Awaiting Apply"), type: "warning" },
	syncing: { label: _("Syncing"), type: "info" },
	discovering: { label: _("Discovering"), type: "info" },
	recovering: { label: _("Recovering"), type: "info" },
	waiting_management: { label: _("Waiting Management"), type: "warning" },
	waiting_task: { label: _("Waiting Task"), type: "info" },
	reconcile_required: { label: _("Reconcile Required"), type: "warning" },
	not_started: { label: _("Not Started"), type: "neutral" },
	disabled: { label: _("Disabled"), type: "neutral" },
	enabled: { label: _("Enabled"), type: "success" },
	interrupted: { label: _("Interrupted"), type: "danger" },
	failed: { label: _("Failed"), type: "danger" },
	stale: { label: _("Stale"), type: "warning" },
	error: { label: _("Error"), type: "danger" },
	deleted: { label: _("Deleted"), type: "neutral" },
	none: { label: _("None"), type: "neutral" },
	active: { label: _("Active"), type: "success" },
	listening: { label: _("Listening"), type: "info" },
	waiting: { label: _("Waiting"), type: "warning" },
	waiting_optical: { label: _("Waiting optical"), type: "warning" },
	waiting_evidence: { label: _("Waiting evidence"), type: "warning" },
	waiting_broker: { label: _("Waiting broker"), type: "warning" },
	local_nat: { label: _("Local NAT (direct)"), type: "neutral" },
	direct: { label: _("Direct"), type: "info" },
	direct_verified: { label: _("Direct (verified)"), type: "success" },
	trial: { label: _("Trial redirect (15s)"), type: "info" },
	trial_cooldown: { label: _("Trial cooldown"), type: "warning" },
	redirected: { label: _("Redirect installed"), type: "info" },
	cleanup_failed: { label: _("Cleanup failed"), type: "danger" },
	not_applicable: { label: _("Not applicable"), type: "neutral" },
	unavailable: { label: _("Unavailable"), type: "neutral" },
	explicit_apply_required: { label: _("Explicit apply required"), type: "warning" },
};

const MODE_I18N: Record<string, string> = {
	plan: _("Plan"),
	apply: _("Apply"),
};

function formatEnumLabel(value?: string): string {
	if (!value) return "—";
	return STATE_I18N[value]?.label || MODE_I18N[value] || text(value);
}

export function renderStateBadge(value?: string, customTitle?: string): HTMLElement {
	if (!value) return <span class="fttr-badge fttr-badge-neutral">—</span>;
	const entry = STATE_I18N[value];
	const label = entry?.label || text(value);
	const badgeType = entry?.type || "neutral";
	return (
		<span class={`fttr-badge fttr-badge-${badgeType}`} title={customTitle || value}>
			{label}
		</span>
	);
}

export function renderAcsWake(status: AcsWakeStatus | undefined): HTMLElement | null {
	if (!status) return null;
	const hints = {
		missing_credentials: _("Enter this device's Connection Request username and password in its CWMP settings."),
		address_unresolved: _(
			"Could not resolve an IP address for the configured Connection Request MAC from DHCP leases or ARP.",
		),
		authentication_rejected: _(
			"The device returned 401 after Digest authentication. Check its Connection Request username and password.",
		),
		digest_challenge_unavailable: _(
			"The device returned 401 without a usable Digest challenge. Check the Connection Request port and the device's Digest support.",
		),
		invalid_url: _("The device did not advertise a usable Connection Request URL matching its Inform source."),
		http_rejected: _("The device rejected the Connection Request."),
		unauthenticated: _("The device replied without Digest authentication. Active wake-up is unverified."),
		transport_error: _("Could not complete the Connection Request. Check the management network and port."),
		response_too_large: _("The Connection Request HTTP response exceeded the size limit."),
		requesting: _("Sending Connection Request…"),
		waiting_callback: _("HTTP request accepted; waiting for Event 6 Inform."),
		callback_not_observed: _(
			"HTTP request accepted, but no Event 6 Inform was observed. Periodic Inform may still be working.",
		),
		callback_observed: _("HTTP request accepted and Event 6 Inform observed."),
	};
	const warning = !["requesting", "waiting_callback", "callback_observed"].includes(status.state);
	const showSettings = ["missing_credentials", "address_unresolved", "authentication_rejected"].includes(
		status.state,
	);
	return (
		<p class={warning ? "alert-message warning" : "alert-message info"} role="status">
			<strong>{_("ACS Connection Request")}:</strong> {hints[status.state]}
			{status.http_status !== undefined &&
			status.state !== "authentication_rejected" &&
			status.state !== "digest_challenge_unavailable"
				? ` (HTTP ${status.http_status})`
				: null}
			{showSettings ? " " : null}
			{showSettings ? <a href={fttrUrl("config")}>{_("Open FTTR configuration")}</a> : null}
		</p>
	);
}

export function renderFreshness(currentRev?: boolean, mgmtFresh?: boolean): HTMLElement {
	return (
		<div style="display:flex;flex-direction:column;gap:3px;align-items:flex-start">
			{currentRev === true ? (
				<span class="fttr-badge fttr-badge-info" style="font-size:78%">
					{_("Current configuration")}
				</span>
			) : currentRev === false ? (
				<span class="fttr-badge fttr-badge-neutral" style="font-size:78%">
					{_("Previous configuration")}
				</span>
			) : (
				<span>—</span>
			)}
			{mgmtFresh === true ? (
				<span class="fttr-badge fttr-badge-success" style="font-size:78%">
					{_("Management fresh")}
				</span>
			) : mgmtFresh === false ? (
				<span class="fttr-badge fttr-badge-warning" style="font-size:78%">
					{_("Management stale")}
				</span>
			) : null}
		</div>
	);
}

type ItemRow = Partial<Omit<SyncItem, "kind">> & Lifecycle & { id: string; kind: string };
function formatItemType(serviceType: string, kind: string): string {
	switch (serviceType) {
		case "wifi":
			return "Wi-Fi";
		case "wan":
			return "WAN";
		case "internet":
			return "Internet";
		case "iptv":
			return "IPTV";
		case "tr069":
			return "TR-069";
		default:
			return kind === "port_binding" ? _("Binding") : text(serviceType || kind);
	}
}

function buildLifecycleItems(op: DeviceSync["provisioning"]): ItemRow[] {
	return [
		...Object.entries(op.wan_lifecycle ?? {}).map(([id, item]) => ({
			...item,
			id: `WAN ${id}`,
			kind: "wan_activation",
			service_type: "wan",
		})),
		...Object.entries(op.wifi_lifecycle ?? {}).map(([id, item]) => ({
			...item,
			id: `WLAN ${id}`,
			kind: "ssid",
			service_type: "wifi",
		})),
	];
}

function openResetConfirmModal(device: DeviceSync, reset: (device: DeviceSync) => Promise<void>): void {
	const label = device.name || device.optical_sn;
	L.ui.showModal(
		_("Reset synchronization state"),
		<div>
			{[
				<p>{_("Are you sure you want to reset the synchronization state for %s?").format(label)}</p>,
				<p>
					{_(
						"Clear old tasks and managed-object records after a device factory reset. The next preview or apply reads the device again.",
					)}
				</p>,
				<div class="right">
					<button type="button" class="cbi-button" onclick={() => L.ui.hideModal()}>
						{_("Cancel")}
					</button>{" "}
					<button
						type="button"
						class="cbi-button cbi-button-negative"
						onclick={() => {
							L.ui.hideModal();
							return reset(device);
						}}
					>
						{_("Confirm")}
					</button>
				</div>,
			]}
		</div>,
	);
}

function renderSyncOverviewCard(device: DeviceSync): HTMLElement {
	const op = device.provisioning;
	const revisionText = op.revision ? String(op.revision) : "";
	const revisionShort = revisionText.length > 12 ? `${revisionText.slice(0, 12)}…` : revisionText || "—";

	return (
		<div class="fttr-card">
			<div class="fttr-card-header">
				<h4 class="fttr-card-title">{_("Synchronization overview")}</h4>
				<div class="fttr-card-badges">
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">{_("Synchronization")}</span>
						{renderStateBadge(op.state)}
					</span>
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">Wi-Fi</span>
						{renderStateBadge(device.wifi_sync)}
					</span>
					{op.outcome ? (
						<span class="fttr-status-pill">
							<span class="fttr-pill-label">{_("Outcome")}</span>
							{renderStateBadge(op.outcome)}
						</span>
					) : null}
				</div>
			</div>
			<div class="fttr-card-body">
				<div class="fttr-overview-grid">
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Operation")}</span>
						<span class="fttr-metric-value">
							<strong>{text(op.operation_id)}</strong>
							{op.mode ? ` (${formatEnumLabel(op.mode)})` : ""}
						</span>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Started")}</span>
						<span class="fttr-metric-value">{date(op.started_at)}</span>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Revision")}</span>
						<code class="fttr-metric-value" title={revisionText || undefined}>
							{revisionShort}
						</code>
					</div>
					{op.phase ? (
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Phase")}</span>
							<span class="fttr-metric-value" title={op.phase}>
								{formatEnumLabel(op.phase)}
							</span>
						</div>
					) : null}
					{op.recovery_state ? (
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Recovery")}</span>
							<span class="fttr-metric-value">{renderStateBadge(op.recovery_state)}</span>
						</div>
					) : null}
					{op.automatic_write_admission ? (
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Automatic writes")}</span>
							<span class="fttr-metric-value" title={op.automatic_write_admission}>
								{formatEnumLabel(op.automatic_write_admission)}
							</span>
						</div>
					) : null}
					{op.error_stage ? (
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Failed stage")}</span>
							<span class="fttr-metric-value">{text(op.error_stage)}</span>
						</div>
					) : null}
					{op.manual_action ? (
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Manual action")}</span>
							<span class="fttr-metric-value">{text(op.manual_action)}</span>
						</div>
					) : null}
					{op.publication_state ? (
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Publication")}</span>
							<span class="fttr-metric-value">{renderStateBadge(op.publication_state)}</span>
						</div>
					) : null}
					{op.remote_execution_state ? (
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Remote execution")}</span>
							<span class="fttr-metric-value">{renderStateBadge(op.remote_execution_state)}</span>
						</div>
					) : null}
				</div>
			</div>
		</div>
	);
}

function renderCwmpContractCard(op: DeviceSync["provisioning"]): HTMLElement | null {
	if (!op.cwmp_contract) return null;
	return (
		<div class="fttr-card">
			<div class="fttr-card-header">
				<h4 class="fttr-card-title">{_("CWMP contract")}</h4>
				<div class="fttr-card-badges">{renderStateBadge(op.cwmp_contract.state)}</div>
			</div>
			<div class="fttr-card-body">
				<div class="fttr-overview-grid">
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Contract")}</span>
						<span class="fttr-metric-value">
							<span>{text(op.cwmp_contract.requested)}</span> →{" "}
							<code>{text(op.cwmp_contract.contract)}</code>
						</span>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">WAN</span>
						<span class="fttr-metric-value">{renderStateBadge(op.cwmp_contract.capabilities?.wan)}</span>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">WLAN</span>
						<span class="fttr-metric-value">{renderStateBadge(op.cwmp_contract.capabilities?.wlan)}</span>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Bindings")}</span>
						<span class="fttr-metric-value">
							{renderStateBadge(op.cwmp_contract.capabilities?.binding)}
						</span>
					</div>
				</div>
			</div>
		</div>
	);
}

export function itemTable(items: ItemRow[]): HTMLElement {
	return (
		<div class="table-wrapper">
			<table class="table">
				<thead>
					<tr>
						<th>{_("Configuration item")}</th>
						<th>{_("Type")}</th>
						<th>{_("State")}</th>
						<th>{_("Evidence freshness")}</th>
						<th>{_("Last update / task")}</th>
						<th>{_("Reason / desired changes")}</th>
					</tr>
				</thead>
				<tbody>
					{items.length ? (
						items.map((item) => (
							<tr>
								<td>
									<strong>{text(item.name || item.id)}</strong>
								</td>
								<td>
									<span class="fttr-badge fttr-badge-info" style="font-size:80%">
										{formatItemType(item.service_type ?? "", item.kind)}
									</span>
								</td>
								<td>{renderStateBadge(item.state)}</td>
								<td>{renderFreshness(item.current_revision, item.management_fresh)}</td>
								<td>
									<div>{date(item.updated_at)}</div>
									{item.task_id !== undefined && item.task_id !== null ? (
										<span
											class="fttr-badge fttr-badge-neutral"
											style="font-size:75%;margin-top:2px"
										>
											{_("Task")} #{item.task_id}
										</span>
									) : null}
								</td>
								<td>
									{item.reason ? (
										<div style="margin-bottom:3px;color:var(--fttr-muted);overflow-wrap:anywhere">
											{item.reason}
										</div>
									) : null}
									{(item.changes ?? []).length ? (
										<div style="font-size:85%">
											{(item.changes ?? []).map((change) => (
												<div style="overflow-wrap:anywhere;margin-top:2px">
													<code>{change.name}</code> = <code>{change.desired}</code>
												</div>
											))}
										</div>
									) : (
										!item.reason && "—"
									)}
								</td>
							</tr>
						))
					) : (
						<tr>
							<td colSpan={6} class="fttr-empty-cell">
								{_("No desired items configured.")}
							</td>
						</tr>
					)}
				</tbody>
			</table>
		</div>
	);
}

function renderOriginLabel(origin?: string): string {
	switch (origin) {
		case "local":
			return _("Master LAN DHCP (NAT)");
		case "upstream":
			return _("Upstream DHCP (Bridge)");
		default:
			return _("Unknown");
	}
}

export function mqttBridgeDeviceCard(bridge: DeviceSync["mqtt_bridge"]): HTMLElement | null {
	if (!bridge) return null;
	if (bridge.state === "not_applicable" && !bridge.rule_installed && !bridge.telemetry_verified) {
		return null;
	}

	const badges = (
		<div class="fttr-card-badges">
			{renderStateBadge(bridge.state)}
			<span class={`fttr-badge ${bridge.rule_installed ? "fttr-badge-info" : "fttr-badge-neutral"}`}>
				{bridge.rule_installed ? _("Rule installed") : _("No redirect rule")}
			</span>
			<span class={`fttr-badge ${bridge.telemetry_verified ? "fttr-badge-success" : "fttr-badge-warning"}`}>
				{bridge.telemetry_verified ? _("Telemetry verified") : _("Telemetry unverified")}
			</span>
		</div>
	);

	const body = (
		<div class="fttr-card-body">
			<div class="fttr-grid-3">
				<div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Address origin")}</span>
						<span>{renderOriginLabel(bridge.address_origin)}</span>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Access mode")}</span>
						<code>{text(bridge.mode)}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Optical port")}</span>
						<code>{text(bridge.interface)}</code>
					</div>
				</div>
				<div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Client MAC")}</span>
						<code>{text(bridge.client_mac)}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Client IPv4")}</span>
						<code>{text(bridge.client_ip)}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Target broker")}</span>
						<code style="font-size:80%">{text(bridge.target_broker)}</code>
					</div>
				</div>
				<div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Identity source")}</span>
						<code>{text(bridge.binding_source)}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Address evidence")}</span>
						<code>{text(bridge.evidence_source)}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Evidence / Telemetry")}</span>
						<span style="font-size:85%">
							{date(bridge.evidence_updated_at)} / {date(bridge.mqtt_last_seen)}
						</span>
					</div>
				</div>
			</div>
			{bridge.reason ? <div class="fttr-card-note">{bridge.reason}</div> : null}
		</div>
	);

	const isInactive = bridge.state === "disabled" && !bridge.rule_installed && !bridge.telemetry_verified;
	if (isInactive) {
		return (
			<details class="fttr-card fttr-card-collapsible">
				<summary>
					<span class="fttr-collapsible-title">
						{_("Bridge-mode MQTT access")}
						<span class="fttr-collapsible-hint">{_("Click to expand details")}</span>
					</span>
					{badges}
				</summary>
				{body}
			</details>
		);
	}

	return (
		<div class="fttr-card">
			<div class="fttr-card-header">
				<h4 class="fttr-card-title">{_("Bridge-mode MQTT access")}</h4>
				{badges}
			</div>
			{body}
		</div>
	);
}

export function smartlinkDeviceCard(sl: DeviceSync["smartlink"]): HTMLElement | null {
	if (!sl || sl.state === "not_applicable") return null;
	return (
		<div class="fttr-card">
			<div class="fttr-card-header">
				<h4 class="fttr-card-title">{_("SmartLink transport")}</h4>
				<div class="fttr-card-badges">
					{renderStateBadge(sl.state)}
					<span class={`fttr-badge ${sl.optical_online ? "fttr-badge-success" : "fttr-badge-warning"}`}>
						{sl.optical_online ? _("Optical O5") : _("Optical offline")}
					</span>
				</div>
			</div>
			<div class="fttr-card-body">
				<div class="fttr-overview-grid">
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Session generation")}</span>
						<code class="fttr-metric-value">{sl.generation != null ? String(sl.generation) : "—"}</code>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Heartbeat age")}</span>
						<code class="fttr-metric-value">
							{sl.heartbeat_age_seconds != null ? `${sl.heartbeat_age_seconds}s` : "—"}
						</code>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Peer device ID")}</span>
						<code class="fttr-metric-value">{text(sl.peer_device_id)}</code>
					</div>
				</div>
				{sl.reason ? <div class="fttr-card-note">{sl.reason}</div> : null}
			</div>
		</div>
	);
}

export function bootstrapCard(
	bootstrap: AcsBootstrap | undefined,
	applyManagement: () => Promise<void>,
	managementApplyDisabled: boolean,
): HTMLElement | null {
	if (!bootstrap) return null;
	if (bootstrap.state === "not_required" && !("inflight" in bootstrap)) {
		return null;
	}
	if (!("inflight" in bootstrap)) {
		return (
			<div class="fttr-card">
				<div class="fttr-card-header">
					<h4 class="fttr-card-title">{_("ACS bootstrap")}</h4>
					<div class="fttr-card-badges">{renderStateBadge(bootstrap.state)}</div>
				</div>
				<div class="fttr-card-body">
					<p style="margin:0">{bootstrap.reason}</p>
				</div>
			</div>
		);
	}
	return (
		<div>
			<div class="fttr-card">
				<div class="fttr-card-header">
					<h4 class="fttr-card-title">{_("ACS bootstrap")}</h4>
					<div class="fttr-card-badges">
						{renderStateBadge(bootstrap.state)}
						{bootstrap.inflight ? (
							<span class="fttr-badge fttr-badge-info">{_("Command in progress")}</span>
						) : null}
					</div>
				</div>

				<div class="fttr-card-body">
					<div class="fttr-grid-3">
						<div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Method")}</span>
								<code>{text(bootstrap.method)}</code>
							</div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Attempts")}</span>
								<span>{text(bootstrap.attempts)}</span>
							</div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Identity source")}</span>
								<span>{text(bootstrap.binding_source)}</span>
							</div>
						</div>
						<div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Management VLAN")}</span>
								<span>
									{bootstrap.desired?.vlan !== undefined
										? `VLAN ${bootstrap.desired.vlan} (Prio ${bootstrap.desired.priority ?? 0})`
										: "—"}
								</span>
							</div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("ACS URL")}</span>
								<code style="font-size:80%">{text(bootstrap.desired?.acs_url)}</code>
							</div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Local ACS listener")}</span>
								<code style="font-size:80%">
									{bootstrap.listener?.listen
										? `${bootstrap.listener.listen}${bootstrap.listener.path || ""}`
										: "—"}
								</code>
							</div>
						</div>
						<div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Last telemetry")}</span>
								<span style="font-size:85%">{date(bootstrap.mqtt_last_seen)}</span>
							</div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Last Inform")}</span>
								<span style="font-size:85%">{date(bootstrap.last_inform)}</span>
							</div>
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Settings verified")}</span>
								<span style="font-size:85%">{date(bootstrap.settings_verified_at)}</span>
							</div>
						</div>
					</div>

					{bootstrap.mqtt_target ? (
						<div class="fttr-card-note">
							<span>{_("MQTT target")}:</span> <code>{bootstrap.mqtt_target}</code>
						</div>
					) : null}

					{bootstrap.reason ? <div class="fttr-card-note fttr-card-note-warn">{bootstrap.reason}</div> : null}

					{bootstrap.state === "awaiting_apply" ? (
						<div class="fttr-apply-banner">
							<button
								type="button"
								class="cbi-button cbi-button-positive"
								disabled={managementApplyDisabled}
								onclick={applyManagement}
							>
								{_("Authorize and apply management settings")}
							</button>
							<span class="fttr-apply-hint">
								{_(
									"Authorizes recovery of the child ACS settings after management drift or service restart. Business synchronization uses its own transport readiness.",
								)}
							</span>
						</div>
					) : null}
				</div>
			</div>

			{[
				bootstrap.last_error,
				bootstrap.link_identity_error,
				bootstrap.persistence_error,
				bootstrap.listener?.error,
				bootstrap.endpoint_notice,
			]
				.filter(Boolean)
				.map((message) => (
					<div class="alert-message warning fttr-alert-inline">{message}</div>
				))}

			{bootstrap.manual_steps?.length ? (
				<details class="fttr-guidance-details">
					<summary>{_("Management setup / reachability guidance")}</summary>
					<div style="padding:6px 0">
						{bootstrap.manual_steps.map((step, index) => (
							<p style="margin:4px 0;font-size:90%">
								{index + 1}. {step}
							</p>
						))}
					</div>
				</details>
			) : null}
		</div>
	);
}

export function deviceCard(
	device: DeviceSync,
	opened: boolean,
	reset: (device: DeviceSync) => Promise<void>,
	applyDevice: (device: DeviceSync) => Promise<void>,
	showMib: (device: DeviceSync) => Promise<void>,
	applyManagement: () => Promise<void>,
	managementApplyDisabled: boolean,
	provisioningEnabled: boolean,
	busy: boolean,
): HTMLElement {
	const op = device.provisioning;
	const businessEnabled = device.provisioning_adapter !== "none";
	const operationActive = !["completed", "not_started", "interrupted", "disabled"].includes(op.state);
	const lifecycle = buildLifecycleItems(op);

	return (
		<div class="cbi-section fttr-device-card">
			<div class="fttr-card-header">
				<div class="fttr-card-title-group">
					<h3 style="margin:0">{device.name || device.optical_sn}</h3>
					<div class="fttr-card-meta-tags">
						{device.group_name ? (
							<span class="fttr-badge fttr-badge-neutral" title={_("Group")}>
								{_("Group")}: {device.group_name}
							</span>
						) : null}
						{device.template_name ? (
							<span class="fttr-badge fttr-badge-neutral" title={_("Template")}>
								{_("Template")}: {device.template_name}
							</span>
						) : null}
						<span class="fttr-badge fttr-badge-neutral" title={_("OMCI adapter")}>
							OMCI: {device.omci_adapter}
						</span>
						<span class="fttr-badge fttr-badge-neutral" title={_("ACS bootstrap")}>
							ACS bootstrap: {device.bootstrap_adapter}
						</span>
						<span class="fttr-badge fttr-badge-neutral" title={_("Business provisioning")}>
							Provisioning: {device.provisioning_adapter}
						</span>
					</div>
				</div>
				{L.hasViewPermission() ? (
					<div class="fttr-card-actions">
						<button type="button" class="cbi-button cbi-button-action" onclick={() => showMib(device)}>
							{_("View OMCI / MIB details")}
						</button>
						<button
							type="button"
							class="cbi-button cbi-button-positive"
							disabled={busy || operationActive || !provisioningEnabled || !businessEnabled}
							onclick={() => applyDevice(device)}
						>
							{_("Sync now")}
						</button>
						<button
							type="button"
							class="cbi-button cbi-button-negative"
							disabled={busy}
							onclick={() => openResetConfirmModal(device, reset)}
						>
							{_("Reset synchronization state")}
						</button>
					</div>
				) : null}
			</div>

			<section class="fttr-device-status-strip" aria-label={_("Transport observations")}>
				<div class="fttr-status-pill-group">
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">CWMP:</span>
						{renderStateBadge(
							device.management?.state,
							device.management?.state !== "disabled" && device.management?.last_inform
								? `${_("Last Inform: %s").format(date(device.management.last_inform))}${
										device.management.age_seconds != null
											? ` (${formatAge(device.management.age_seconds)})`
											: ""
									}`
								: undefined,
						)}
					</span>
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">MQTT:</span>
						{renderStateBadge(device.mqtt?.state)}
					</span>
				</div>
				{renderAcsWake(device.management?.acs_wake)}
				{device.omci_auth ? <OmciAuthDiagnostic auth={device.omci_auth} compact /> : null}
			</section>

			{device.bootstrap_adapter !== "none" ? (
				<section aria-label={_("ACS bootstrap")}>
					{bootstrapCard(device.acs_bootstrap, applyManagement, managementApplyDisabled)}
					{device.bootstrap_adapter === "omci-acs" ? (
						<p>
							{_("OMCI ACS association")}: {renderStateBadge(device.omci_management?.state)}{" "}
							{device.omci_management?.reason}
						</p>
					) : null}
				</section>
			) : null}

			<section aria-label={_("Business provisioning")}>
				{renderSyncOverviewCard(device)}

				{op.reconcile_reason ? (
					<div class="alert-message info fttr-alert-inline">{op.reconcile_reason}</div>
				) : null}

				{op.operation_error || op.error ? (
					<div class="alert-message danger fttr-alert-inline">{op.operation_error || op.error}</div>
				) : null}

				{itemTable(op.items ?? [])}
				{renderCwmpContractCard(op)}

				{op.bearers ? (
					<div class="fttr-card">
						<div class="fttr-card-header">
							<h4 class="fttr-card-title">{_("OpenWrt OMCI bearers")}</h4>
							<div class="fttr-card-badges">
								{renderStateBadge(op.bearers.status)}
								<span
									class={`fttr-badge ${op.bearers.verified ? "fttr-badge-success" : "fttr-badge-warning"}`}
								>
									{op.bearers.verified ? _("Verified") : _("Pending")}
								</span>
							</div>
						</div>
						<div class="fttr-card-body">
							{op.bearers.bearers.length ? (
								<table class="table">
									<thead>
										<tr>
											<th>{_("Service")}</th>
											<th>{_("VLAN")}</th>
											<th>{_("Scope")}</th>
											<th>{_("Bridge")}</th>
											<th>{_("VPORT")}</th>
											<th>{_("GEM")}</th>
											<th>{_("Verified")}</th>
										</tr>
									</thead>
									<tbody>
										{op.bearers.bearers.map((b) => (
											<tr>
												<td>{b.service_id}</td>
												<td>{b.vid}</td>
												<td>{b.scope}</td>
												<td>{b.bridge}</td>
												<td>{b.vport}</td>
												<td>{b.gem_id}</td>
												<td>{b.verified ? _("Yes") : _("No")}</td>
											</tr>
										))}
									</tbody>
								</table>
							) : null}
						</div>
					</div>
				) : null}

				{lifecycle.length ? (
					<div class="fttr-card">
						<div class="fttr-card-header">
							<h4 class="fttr-card-title">{_("WAN / WLAN lifecycle results")}</h4>
						</div>
						<div class="fttr-card-body">{itemTable(lifecycle)}</div>
					</div>
				) : null}

				<details data-device={device.device} open={opened} style="margin-top:1em">
					<summary style="cursor:pointer;user-select:none;font-weight:600">
						{_("Managed objects and lifecycle intent")}
					</summary>
					<div style="padding:8px 0">
						<pre class="fttr-json-pre">
							{JSON.stringify(
								{
									wan_objects: op.wan_objects ?? {},
									wifi_objects: op.wifi_objects ?? {},
								},
								null,
								2,
							)}
						</pre>
					</div>
				</details>
			</section>

			{device.mqtt_bridge ? (
				<section aria-label={_("Bridge-mode MQTT access")}>{mqttBridgeDeviceCard(device.mqtt_bridge)}</section>
			) : null}

			{device.smartlink ? (
				<section aria-label={_("SmartLink transport")}>{smartlinkDeviceCard(device.smartlink)}</section>
			) : null}
		</div>
	);
}

type SyncTab = "provisioning" | "transport" | "objects";

function transportCardPriority(state?: string): number {
	if (!state || state === "disabled" || state === "not_applicable") return 2;
	if (state === "online" || state === "active" || state === "ready" || state === "verified") return 0;
	return 1;
}

export function showSyncDetailModal(
	device: DeviceSync,
	reset: (device: DeviceSync) => Promise<void>,
	applyDevice: (device: DeviceSync) => Promise<void>,
	_showMib: (device: DeviceSync) => Promise<void>,
	applyManagement: () => Promise<void>,
	managementApplyDisabled: boolean,
	provisioningEnabled: boolean,
	busy: boolean,
): void {
	const op = device.provisioning;
	const businessEnabled = device.provisioning_adapter !== "none";
	const operationActive = !["completed", "not_started", "interrupted", "disabled"].includes(op.state);
	const lifecycle = buildLifecycleItems(op);

	const tabs: readonly TabItem<SyncTab>[] = [
		{ id: "provisioning", label: _("Business Provisioning & Items") },
		{ id: "transport", label: _("Transport & Bootstrap") },
		{ id: "objects", label: _("Managed Objects & Intent") },
	];

	let activeTab: SyncTab = "provisioning";
	const tabItems = new Map<SyncTab, HTMLElement>();

	const panelProvisioning = <div class="modal-tab-content" />;
	const panelTransport = <div class="modal-tab-content" style="display:none" />;
	const panelObjects = <div class="modal-tab-content" style="display:none" />;

	const selectTab = (tabId: SyncTab) => {
		activeTab = tabId;
		for (const [id, li] of tabItems) {
			li.className = id === activeTab ? "cbi-tab" : "cbi-tab-disabled";
		}
		panelProvisioning.style.display = activeTab === "provisioning" ? "block" : "none";
		panelTransport.style.display = activeTab === "transport" ? "block" : "none";
		panelObjects.style.display = activeTab === "objects" ? "block" : "none";
	};

	const tabBar = createTabMenu(tabs, activeTab, selectTab, tabItems, "margin-top:4px;margin-bottom:8px");

	// Provisioning Panel
	panelProvisioning.replaceChildren(
		<div>
			{renderSyncOverviewCard(device)}

			{device.omci_auth ? <OmciAuthDiagnostic auth={device.omci_auth} compact /> : null}
			{op.reconcile_reason ? <div class="alert-message info fttr-alert-inline">{op.reconcile_reason}</div> : null}
			{op.operation_error || op.error ? (
				<div class="alert-message danger fttr-alert-inline">{op.operation_error || op.error}</div>
			) : null}

			<div class="fttr-card">
				<div class="fttr-card-header">
					<h4 class="fttr-card-title">{_("Configuration Items")}</h4>
					<div class="fttr-card-badges">
						<span class="fttr-badge fttr-badge-neutral">{(op.items ?? []).length}</span>
					</div>
				</div>
				<div class="fttr-card-body">{itemTable(op.items ?? [])}</div>
			</div>

			{renderCwmpContractCard(op)}

			{lifecycle.length ? (
				<div class="fttr-card">
					<div class="fttr-card-header">
						<h4 class="fttr-card-title">{_("WAN / WLAN lifecycle results")}</h4>
					</div>
					<div class="fttr-card-body">{itemTable(lifecycle)}</div>
				</div>
			) : null}
		</div>,
	);

	// Transport Panel (sorted by active status: online/active first, disabled last)
	const acsCard =
		device.bootstrap_adapter !== "none"
			? bootstrapCard(device.acs_bootstrap, applyManagement, managementApplyDisabled)
			: null;
	const mqttCard = mqttBridgeDeviceCard(device.mqtt_bridge);
	const smartlinkCard = smartlinkDeviceCard(device.smartlink);

	const transportEntries: Array<{ priority: number; node: HTMLElement }> = [];
	if (smartlinkCard) {
		transportEntries.push({ priority: transportCardPriority(device.smartlink?.state), node: smartlinkCard });
	}
	if (acsCard) {
		transportEntries.push({ priority: transportCardPriority(device.acs_bootstrap?.state), node: acsCard });
	}
	if (mqttCard) {
		transportEntries.push({ priority: transportCardPriority(device.mqtt_bridge?.state), node: mqttCard });
	}
	transportEntries.sort((a, b) => a.priority - b.priority);

	panelTransport.replaceChildren(
		<div>
			<section class="fttr-device-status-strip" aria-label={_("Transport observations")}>
				<div class="fttr-status-pill-group">
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">CWMP:</span>
						{renderStateBadge(device.management?.state)}
					</span>
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">MQTT:</span>
						{renderStateBadge(device.mqtt?.state)}
					</span>
				</div>
				{renderAcsWake(device.management?.acs_wake)}
				{device.omci_auth ? <OmciAuthDiagnostic auth={device.omci_auth} compact /> : null}
			</section>

			{transportEntries.map((entry) => entry.node)}

			{!transportEntries.length ? (
				<div class="alert-message info fttr-alert-inline">
					{_("No additional ACS or MQTT transport redirect rules configured for this sub-gateway.")}
				</div>
			) : null}
		</div>,
	);

	// Objects Panel
	const wanObjects = op.wan_objects ?? {};
	const wifiObjects = op.wifi_objects ?? {};
	const wanCount = Object.keys(wanObjects).length;
	const wifiOwnedCount = Array.isArray((wifiObjects as { owned?: unknown[] }).owned)
		? ((wifiObjects as { owned?: unknown[] }).owned?.length ?? 0)
		: 0;
	const wifiPending = (wifiObjects as { pending?: unknown }).pending;
	const rawJson = JSON.stringify(
		{
			wan_objects: wanObjects,
			wifi_objects: wifiObjects,
			...(op.preflight ? { preflight: op.preflight } : {}),
			...(op.checklist ? { checklist: op.checklist } : {}),
		},
		null,
		2,
	);

	const copyBtn = (
		<button
			type="button"
			class="cbi-button"
			onclick={() => {
				const original = copyBtn.textContent;
				if (navigator.clipboard?.writeText) {
					navigator.clipboard.writeText(rawJson).then(() => {
						copyBtn.textContent = _("Copied");
						window.setTimeout(() => {
							copyBtn.textContent = original;
						}, 1500);
					});
				}
			}}
		>
			{_("Copy JSON")}
		</button>
	);

	panelObjects.replaceChildren(
		<div>
			<div class="fttr-card">
				<div class="fttr-card-header">
					<h4 class="fttr-card-title">{_("Objects summary")}</h4>
				</div>
				<div class="fttr-card-body">
					<div class="fttr-overview-grid">
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Wi-Fi cleanup policy")}</span>
							<span class="fttr-metric-value">{text(op.wifi_cleanup)}</span>
						</div>
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Wi-Fi stage")}</span>
							<span class="fttr-metric-value">{text(op.wifi_stage)}</span>
						</div>
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("WAN objects")}</span>
							<span class="fttr-metric-value">{String(wanCount)}</span>
						</div>
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Owned Wi-Fi")}</span>
							<span class="fttr-metric-value">{String(wifiOwnedCount)}</span>
						</div>
						<div class="fttr-metric">
							<span class="fttr-metric-label">{_("Pending Wi-Fi")}</span>
							<span class="fttr-metric-value">{wifiPending ? text(String(wifiPending)) : "—"}</span>
						</div>
					</div>
				</div>
			</div>

			<div class="fttr-card">
				<div class="fttr-card-header">
					<h4 class="fttr-card-title">{_("Raw state JSON")}</h4>
					<div class="fttr-card-badges">{copyBtn}</div>
				</div>
				<div class="fttr-card-body">
					<pre class="fttr-json-pre">{rawJson}</pre>
				</div>
			</div>
		</div>,
	);

	const modalBody = (
		<>
			<div class="sync-detail-modal">
				<ViewStyle styles={[tokensCss, badgeCss, onuDetailsCss, modalCss]} />
				<div class="modal-header-strip">
					<div class="modal-meta-tags">
						{device.group_name ? (
							<span class="modal-meta-item">
								<span class="modal-meta-label">{_("Group")}:</span>
								<span class="fttr-badge fttr-badge-neutral">{device.group_name}</span>
							</span>
						) : null}
						{device.template_name ? (
							<span class="modal-meta-item">
								<span class="modal-meta-label">{_("Template")}:</span>
								<span class="fttr-badge fttr-badge-neutral">{device.template_name}</span>
							</span>
						) : null}
						<span class="modal-meta-item">
							<span class="modal-meta-label">OMCI:</span>
							<span class="fttr-badge fttr-badge-neutral">{device.omci_adapter}</span>
						</span>
						<span class="modal-meta-item">
							<span class="modal-meta-label">Provisioning:</span>
							<span class="fttr-badge fttr-badge-neutral">{device.provisioning_adapter}</span>
						</span>
					</div>
					{L.hasViewPermission() ? (
						<div class="modal-header-actions">
							<button
								type="button"
								class="cbi-button cbi-button-positive"
								disabled={busy || operationActive || !provisioningEnabled || !businessEnabled}
								onclick={() => {
									L.ui.hideModal();
									return applyDevice(device);
								}}
							>
								{_("Sync now")}
							</button>
						</div>
					) : null}
				</div>

				{tabBar}
				{panelProvisioning}
				{panelTransport}
				{panelObjects}
			</div>

			<div class="modal-footer">
				<div>
					{L.hasViewPermission() ? (
						<button
							type="button"
							class="cbi-button cbi-button-negative"
							onclick={() => openResetConfirmModal(device, reset)}
						>
							{_("Reset synchronization state")}
						</button>
					) : null}
				</div>
				<div class="modal-footer-actions">
					<button type="button" class="cbi-button" onclick={() => L.ui.hideModal()}>
						{_("Close")}
					</button>
				</div>
			</div>
		</>
	);

	L.ui.showModal(_("Sub-gateway details: %s").format(device.name || device.optical_sn), modalBody);
	const modalEl = document.querySelector(".modal:has(.sync-detail-modal)");
	if (modalEl) {
		modalEl.classList.add("modal-wide");
	}
}
