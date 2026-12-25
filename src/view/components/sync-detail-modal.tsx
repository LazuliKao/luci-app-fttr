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
};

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
							<td colSpan={6} style="text-align:center;color:var(--fttr-muted);padding:1em">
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
	return (
		<div style="margin-top:1em">
			<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:0.5em">
				<h4 style="margin:0">{_("Bridge-mode MQTT access")}</h4>
				<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
					{renderStateBadge(bridge.state)}
					<span class={`fttr-badge ${bridge.rule_installed ? "fttr-badge-info" : "fttr-badge-neutral"}`}>
						{bridge.rule_installed ? _("Rule installed") : _("No redirect rule")}
					</span>
					<span
						class={`fttr-badge ${bridge.telemetry_verified ? "fttr-badge-success" : "fttr-badge-warning"}`}
					>
						{bridge.telemetry_verified ? _("Telemetry verified") : _("Telemetry unverified")}
					</span>
				</div>
			</div>
			<div class="fttr-card">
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
				{bridge.reason ? (
					<div style="font-size:85%;color:var(--fttr-muted);margin-top:6px;border-top:1px dashed var(--fttr-border);padding-top:6px;overflow-wrap:anywhere">
						{bridge.reason}
					</div>
				) : null}
			</div>
		</div>
	);
}

export function smartlinkDeviceCard(sl: DeviceSync["smartlink"]): HTMLElement | null {
	if (!sl || sl.state === "not_applicable") return null;
	return (
		<div style="margin-top:1em">
			<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:0.5em">
				<h4 style="margin:0">{_("SmartLink transport")}</h4>
				<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
					{renderStateBadge(sl.state)}
					<span class={`fttr-badge ${sl.optical_online ? "fttr-badge-success" : "fttr-badge-warning"}`}>
						{sl.optical_online ? _("Optical O5") : _("Optical offline")}
					</span>
				</div>
			</div>
			<div class="fttr-card">
				<div class="fttr-grid-3">
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Session generation")}</span>
						<code>{sl.generation != null ? String(sl.generation) : "—"}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Heartbeat age")}</span>
						<code>{sl.heartbeat_age_seconds != null ? `${sl.heartbeat_age_seconds}s` : "—"}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Peer device ID")}</span>
						<code>{text(sl.peer_device_id)}</code>
					</div>
				</div>
				{sl.reason ? (
					<div style="font-size:85%;color:var(--fttr-muted);margin-top:6px;border-top:1px dashed var(--fttr-border);padding-top:6px;overflow-wrap:anywhere">
						{sl.reason}
					</div>
				) : null}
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
				<h4>{_("ACS bootstrap")}</h4>
				{renderStateBadge(bootstrap.state)}
				<p>{bootstrap.reason}</p>
			</div>
		);
	}
	return (
		<div style="margin-top:1.2em">
			<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:0.5em">
				<h4 style="margin:0">{_("ACS bootstrap")}</h4>
				<div style="display:flex;align-items:center;gap:6px">
					{renderStateBadge(bootstrap.state)}
					{bootstrap.inflight ? (
						<span class="fttr-badge fttr-badge-info">{_("Command in progress")}</span>
					) : null}
				</div>
			</div>

			<div class="fttr-card">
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
					<div style="font-size:85%;color:var(--fttr-muted);margin-top:6px;border-top:1px dashed var(--fttr-border);padding-top:6px">
						<span style="color:var(--fttr-muted)">{_("MQTT target")}:</span>{" "}
						<code>{bootstrap.mqtt_target}</code>
					</div>
				) : null}

				{bootstrap.reason ? (
					<div style="font-size:85%;color:var(--fttr-warn);margin-top:6px;overflow-wrap:anywhere">
						{bootstrap.reason}
					</div>
				) : null}

				{bootstrap.state === "awaiting_apply" ? (
					<div style="margin-top:10px;padding:8px;background:var(--fttr-warning-bg);border-radius:var(--fttr-radius-ctl);border:1px solid var(--fttr-warning-border)">
						<button
							type="button"
							class="cbi-button cbi-button-positive"
							disabled={managementApplyDisabled}
							onclick={applyManagement}
						>
							{_("Authorize and apply management settings")}
						</button>{" "}
						<span style="font-size:85%;color:var(--fttr-muted)">
							{_(
								"Authorizes recovery of the child ACS settings after management drift or service restart. Business synchronization uses its own transport readiness.",
							)}
						</span>
					</div>
				) : null}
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
					<div class="alert-message warning" style="overflow-wrap:anywhere;margin-top:8px">
						{message}
					</div>
				))}

			{bootstrap.manual_steps?.length ? (
				<details style="margin-top:8px">
					<summary style="cursor:pointer;user-select:none;font-weight:600">
						{_("Management setup / reachability guidance")}
					</summary>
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
	const lifecycle = [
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
	const recovery: Array<[string, HTMLElement | string]> = [];
	if (op.phase) recovery.push([_("Phase"), text(op.phase)]);
	if (op.outcome) recovery.push([_("Outcome"), renderStateBadge(op.outcome)]);
	if (op.recovery_state) recovery.push([_("Recovery"), renderStateBadge(op.recovery_state)]);
	if (op.error_stage) recovery.push([_("Failed stage"), text(op.error_stage)]);
	if (op.manual_action) recovery.push([_("Manual action"), text(op.manual_action)]);
	if (op.publication_state) recovery.push([_("Publication"), renderStateBadge(op.publication_state)]);
	if (op.remote_execution_state) {
		recovery.push([_("Remote execution"), renderStateBadge(op.remote_execution_state)]);
	}
	if (op.automatic_write_admission) {
		recovery.push([_("Automatic writes"), text(op.automatic_write_admission)]);
	}

	const confirmReset = () => {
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
	};

	return (
		<div class="cbi-section fttr-device-card">
			<div class="fttr-card-header">
				<div class="fttr-card-title-group">
					<h3 style="margin:0">{device.name || device.optical_sn}</h3>
					<div class="fttr-card-meta-tags">
						{device.group_name ? (
							<span class="fttr-badge fttr-badge-neutral" title={_("Group")}>
								{device.group_name}
							</span>
						) : null}
						{device.template_name ? (
							<span class="fttr-badge fttr-badge-neutral" title={_("Template")}>
								{device.template_name}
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
							class="cbi-button cbi-button-positive"
							disabled={busy}
							onclick={confirmReset}
						>
							{_("Reset synchronization state")}
						</button>
					</div>
				) : null}
			</div>

			<section class="fttr-device-status-strip" aria-label={_("Transport observations")}>
				<div class="fttr-status-pill-group">
					<span>
						<span class="fttr-pill-label">CWMP:</span>{" "}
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
					<span>
						<span class="fttr-pill-label">MQTT:</span> {renderStateBadge(device.mqtt?.state)}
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
				<h4 style="margin-top:1.2em">{_("Business provisioning")}</h4>
				<div class="fttr-device-status-strip">
					<div class="fttr-status-pill-group">
						<span>
							<span class="fttr-pill-label">{_("Synchronization")}:</span> {renderStateBadge(op.state)}
						</span>
						<span>
							<span class="fttr-pill-label">Wi-Fi:</span> {renderStateBadge(device.wifi_sync)}
						</span>
					</div>
					<div class="fttr-status-op-info">
						<span>
							{_("Operation")}: <strong>{text(op.operation_id)}</strong> ({text(op.mode)})
						</span>
						<span>·</span>
						<span>
							{_("Started")}: {date(op.started_at)}
						</span>
						<span>·</span>
						<span>
							{_("Revision")}: <code>{text(op.revision)}</code>
						</span>
					</div>
				</div>

				{op.reconcile_reason ? (
					<div class="alert-message info" style="margin:8px 0;font-size:85%">
						{op.reconcile_reason}
					</div>
				) : null}

				{op.operation_error || op.error ? (
					<div class="alert-message danger" style="margin:8px 0;font-size:85%;overflow-wrap:anywhere">
						{op.operation_error || op.error}
					</div>
				) : null}

				{recovery.length ? (
					<div class="fttr-card" style="margin:8px 0">
						<div style="display:flex;flex-wrap:wrap;gap:12px;font-size:90%">
							{recovery.map(([label, value]) => (
								<span>
									<span style="color:var(--fttr-muted)">{label}:</span> {value}
								</span>
							))}
						</div>
					</div>
				) : null}

				{itemTable(op.items ?? [])}

				{op.cwmp_contract ? (
					<div style="margin-top:1.2em">
						<h4 style="margin-bottom:0.5em">{_("CWMP contract")}</h4>
						<div class="fttr-card">
							<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px">
								<div>
									<span>{text(op.cwmp_contract.requested)}</span> →{" "}
									<code>{text(op.cwmp_contract.contract)}</code>
								</div>
								<div>{renderStateBadge(op.cwmp_contract.state)}</div>
							</div>
							<div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:6px;font-size:90%">
								<span>
									<span style="color:var(--fttr-muted)">WAN:</span>{" "}
									{renderStateBadge(op.cwmp_contract.capabilities?.wan)}
								</span>
								<span>
									<span style="color:var(--fttr-muted)">WLAN:</span>{" "}
									{renderStateBadge(op.cwmp_contract.capabilities?.wlan)}
								</span>
								<span>
									<span style="color:var(--fttr-muted)">{_("Bindings")}:</span>{" "}
									{renderStateBadge(op.cwmp_contract.capabilities?.binding)}
								</span>
							</div>
						</div>
					</div>
				) : null}

				{op.bearers ? (
					<div style="margin-top:1.2em">
						<h4 style="margin-bottom:0.5em">{_("OpenWrt OMCI bearers")}</h4>
						<div class="fttr-card" style="font-size:90%">
							<div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:6px">
								<span>
									<span style="color:var(--fttr-muted)">{_("Status")}:</span>{" "}
									{renderStateBadge(op.bearers.status)}
								</span>
								<span>
									<span style="color:var(--fttr-muted)">{_("Verified")}:</span>{" "}
									{op.bearers.verified ? _("Yes") : _("No")}
								</span>
							</div>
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
					<div style="margin-top:1.2em">
						<h4 style="margin-bottom:0.5em">{_("WAN / WLAN lifecycle results")}</h4>
						{itemTable(lifecycle)}
					</div>
				) : null}

				<details data-device={device.device} open={opened} style="margin-top:1em">
					<summary style="cursor:pointer;user-select:none;font-weight:600">
						{_("Managed objects and lifecycle intent")}
					</summary>
					<div style="padding:8px 0">
						<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:85%;background:var(--fttr-inset);padding:8px;border-radius:4px;max-height:240px;overflow-y:auto">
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

export function showSyncDetailModal(
	device: DeviceSync,
	reset: (device: DeviceSync) => Promise<void>,
	applyDevice: (device: DeviceSync) => Promise<void>,
	showMib: (device: DeviceSync) => Promise<void>,
	applyManagement: () => Promise<void>,
	managementApplyDisabled: boolean,
	provisioningEnabled: boolean,
	busy: boolean,
): void {
	const op = device.provisioning;
	const businessEnabled = device.provisioning_adapter !== "none";
	const operationActive = !["completed", "not_started", "interrupted", "disabled"].includes(op.state);
	const lifecycle = [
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
	const recovery: Array<[string, HTMLElement | string]> = [];
	if (op.phase) recovery.push([_("Phase"), text(op.phase)]);
	if (op.outcome) recovery.push([_("Outcome"), renderStateBadge(op.outcome)]);
	if (op.recovery_state) recovery.push([_("Recovery"), renderStateBadge(op.recovery_state)]);
	if (op.error_stage) recovery.push([_("Failed stage"), text(op.error_stage)]);
	if (op.manual_action) recovery.push([_("Manual action"), text(op.manual_action)]);
	if (op.publication_state) recovery.push([_("Publication"), renderStateBadge(op.publication_state)]);
	if (op.remote_execution_state) {
		recovery.push([_("Remote execution"), renderStateBadge(op.remote_execution_state)]);
	}
	if (op.automatic_write_admission) {
		recovery.push([_("Automatic writes"), text(op.automatic_write_admission)]);
	}

	const confirmReset = () => {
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
	};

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

	const tabBar = createTabMenu(tabs, activeTab, selectTab, tabItems, "margin-top:6px;margin-bottom:12px");

	// Provisioning Panel
	panelProvisioning.replaceChildren(
		<div>
			<div class="fttr-device-status-strip">
				<div class="fttr-status-pill-group">
					<span>
						<span class="fttr-pill-label">{_("Synchronization")}:</span> {renderStateBadge(op.state)}
					</span>
					<span>
						<span class="fttr-pill-label">Wi-Fi:</span> {renderStateBadge(device.wifi_sync)}
					</span>
				</div>
				<div class="fttr-status-op-info">
					<span>
						{_("Operation")}: <strong>{text(op.operation_id)}</strong> ({text(op.mode)})
					</span>
					<span>·</span>
					<span>
						{_("Started")}: {date(op.started_at)}
					</span>
					<span>·</span>
					<span>
						{_("Revision")}: <code>{text(op.revision)}</code>
					</span>
				</div>
			</div>

			{device.omci_auth ? <OmciAuthDiagnostic auth={device.omci_auth} compact /> : null}
			{op.reconcile_reason ? (
				<div class="alert-message info" style="margin:8px 0;font-size:85%">
					{op.reconcile_reason}
				</div>
			) : null}
			{op.operation_error || op.error ? (
				<div class="alert-message danger" style="margin:8px 0;font-size:85%;overflow-wrap:anywhere">
					{op.operation_error || op.error}
				</div>
			) : null}

			{recovery.length ? (
				<div class="fttr-card" style="margin:8px 0">
					<div style="display:flex;flex-wrap:wrap;gap:12px;font-size:90%">
						{recovery.map(([label, val]) => (
							<span>
								<span style="color:var(--fttr-muted)">{label}:</span> {val}
							</span>
						))}
					</div>
				</div>
			) : null}

			<div style="margin-top:10px">
				<h4 style="margin-bottom:6px">{_("Configuration Items")}</h4>
				{itemTable(op.items ?? [])}
			</div>

			{op.cwmp_contract ? (
				<div style="margin-top:1.2em">
					<h4 style="margin-bottom:0.5em">{_("CWMP contract")}</h4>
					<div class="fttr-card">
						<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px">
							<div>
								<span>{text(op.cwmp_contract.requested)}</span> →{" "}
								<code>{text(op.cwmp_contract.contract)}</code>
							</div>
							<div>{renderStateBadge(op.cwmp_contract.state)}</div>
						</div>
						<div style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:6px;font-size:90%">
							<span>
								<span style="color:var(--fttr-muted)">WAN:</span>{" "}
								{renderStateBadge(op.cwmp_contract.capabilities?.wan)}
							</span>
							<span>
								<span style="color:var(--fttr-muted)">WLAN:</span>{" "}
								{renderStateBadge(op.cwmp_contract.capabilities?.wlan)}
							</span>
							<span>
								<span style="color:var(--fttr-muted)">{_("Bindings")}:</span>{" "}
								{renderStateBadge(op.cwmp_contract.capabilities?.binding)}
							</span>
						</div>
					</div>
				</div>
			) : null}

			{lifecycle.length ? (
				<div style="margin-top:1.2em">
					<h4 style="margin-bottom:0.5em">{_("WAN / WLAN lifecycle results")}</h4>
					{itemTable(lifecycle)}
				</div>
			) : null}
		</div>,
	);

	// Transport Panel
	const acsCard =
		device.bootstrap_adapter !== "none"
			? bootstrapCard(device.acs_bootstrap, applyManagement, managementApplyDisabled)
			: null;
	const mqttCard = mqttBridgeDeviceCard(device.mqtt_bridge);
	const smartlinkCard = smartlinkDeviceCard(device.smartlink);
	const hasTransportCards = Boolean(acsCard || mqttCard || smartlinkCard);

	panelTransport.replaceChildren(
		<div>
			<section class="fttr-device-status-strip" aria-label={_("Transport observations")}>
				<div class="fttr-status-pill-group">
					<span>
						<span class="fttr-pill-label">CWMP:</span> {renderStateBadge(device.management?.state)}
					</span>
					<span>
						<span class="fttr-pill-label">MQTT:</span> {renderStateBadge(device.mqtt?.state)}
					</span>
				</div>
				{renderAcsWake(device.management?.acs_wake)}
				{device.omci_auth ? <OmciAuthDiagnostic auth={device.omci_auth} compact /> : null}
			</section>

			{acsCard}
			{mqttCard}
			{smartlinkCard}

			{!hasTransportCards ? (
				<div class="alert-message info" style="margin-top:12px">
					{_("No additional ACS or MQTT transport redirect rules configured for this sub-gateway.")}
				</div>
			) : null}
		</div>,
	);

	// Objects Panel
	panelObjects.replaceChildren(
		<div>
			<div style="display:flex;gap:16px;flex-wrap:wrap;font-size:90%;margin-bottom:8px">
				<span>
					<span style="color:var(--fttr-muted)">{_("Wi-Fi cleanup policy")}:</span> {text(op.wifi_cleanup)}
				</span>
				<span>
					<span style="color:var(--fttr-muted)">{_("Wi-Fi stage")}:</span> {text(op.wifi_stage)}
				</span>
			</div>
			<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:85%;background:var(--fttr-inset);padding:10px;border-radius:6px;max-height:300px;overflow-y:auto">
				{JSON.stringify(
					{
						wan_objects: op.wan_objects ?? {},
						wifi_objects: op.wifi_objects ?? {},
						...(op.preflight ? { preflight: op.preflight } : {}),
						...(op.checklist ? { checklist: op.checklist } : {}),
					},
					null,
					2,
				)}
			</pre>
		</div>,
	);

	const modalBody = (
		<>
			<div class="sync-detail-modal">
				<ViewStyle styles={[tokensCss, badgeCss, onuDetailsCss, modalCss]} />
				<div class="modal-header-strip">
					<div>
						<h3 style="margin:0;font-size:16px">{device.name || device.optical_sn}</h3>
						<div class="modal-meta-tags">
							{device.group_name ? (
								<span class="fttr-badge fttr-badge-neutral">{device.group_name}</span>
							) : null}
							{device.template_name ? (
								<span class="fttr-badge fttr-badge-neutral">{device.template_name}</span>
							) : null}
							<span class="fttr-badge fttr-badge-neutral">OMCI: {device.omci_adapter}</span>
							<span class="fttr-badge fttr-badge-neutral">
								Provisioning: {device.provisioning_adapter}
							</span>
						</div>
					</div>
					<div style="display:flex;gap:6px">
						{L.hasViewPermission() ? (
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
						) : null}
					</div>
				</div>

				{tabBar}
				{panelProvisioning}
				{panelTransport}
				{panelObjects}
			</div>

			<div class="right" style="margin-top:16px;display:flex;justify-content:flex-end;gap:8px">
				{L.hasViewPermission() ? (
					<button type="button" class="cbi-button cbi-button-negative" onclick={confirmReset}>
						{_("Reset synchronization state")}
					</button>
				) : null}
				<button type="button" class="cbi-button" onclick={() => L.ui.hideModal()}>
					{_("Close")}
				</button>
			</div>
		</>
	);

	L.ui.showModal(_("Sub-gateway details: %s").format(device.name || device.optical_sn), modalBody);
	const modalEl = document.querySelector(".modal:has(.sync-detail-modal)");
	if (modalEl) {
		modalEl.classList.add("modal-wide");
	}
}
