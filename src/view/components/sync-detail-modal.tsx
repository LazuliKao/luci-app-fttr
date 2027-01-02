// SPDX-License-Identifier: Apache-2.0

import type {
	AcsWakeStatus,
	BackendTelemetry,
	CwmpContract,
	DeviceMqttBridgeStatus,
	LanOrigin,
	OpenwrtBearerReply,
	OperationKind,
	TransportChannel,
} from "../../api/generated/types";
import type { AcsBootstrap, DeviceProvisioning, DeviceSync, Lifecycle, SyncItem } from "../contracts/provisioning";
import tokensCss from "../styles/tokens.scss?inline";
import { AlertBanner } from "./alert-banner";
import alertBannerCss from "./alert-banner.scss?inline";
import {
	BOOTSTRAP_STATE_SPECS,
	CwmpBadge,
	enumBadge,
	findCwmpChannel,
	getComplianceBadgeSpec,
	LAN_ORIGIN_LABELS,
	MQTT_CHANNEL_STATE_SPECS,
	OMCI_CHANNEL_STATE_SPECS,
	OPERATION_OUTCOME_SPECS,
	ProvisioningBadge,
	PUBLICATION_STATE_SPECS,
	RECOVERY_STATE_SPECS,
	REMOTE_EXECUTION_STATE_SPECS,
	SMART_LINK_CHANNEL_STATE_SPECS,
	SYNC_ITEM_STATE_SPECS,
	WifiDomainBadge,
	WRITE_ADMISSION_SPECS,
} from "./badge";
import badgeCss from "./badge.scss?inline";
import { formatDate as date, text } from "./formatters";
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
	optical_offline: { label: _("Optical offline"), type: "warning" },
	ambiguous_or_unavailable: { label: _("Ambiguous or unavailable"), type: "warning" },
	waiting_identity: { label: _("Waiting identity"), type: "warning" },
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
	drifted: { label: _("Drifted"), type: "warning" },
	unverified: { label: _("Unverified"), type: "warning" },
	uncertain: { label: _("Uncertain"), type: "danger" },
	blocked: { label: _("Blocked"), type: "danger" },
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
	approved: { label: _("Approved"), type: "success" },
	management_disabled: { label: _("Management disabled"), type: "neutral" },
};

const OPERATION_LABELS: Record<OperationKind, string> = {
	plan: _("Plan"),
	apply: _("Apply"),
	observe: _("Observe"),
	recover: _("Recover"),
	recover_reboot: _("Recover after reboot"),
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

function renderAcsWake(status: AcsWakeStatus | undefined): HTMLElement | null {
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

function renderFreshness(currentRev?: boolean, mgmtFresh?: boolean): HTMLElement {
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

function buildLifecycleItems(backend: Extract<BackendTelemetry, { kind: "acs" }>): ItemRow[] {
	return [
		...Object.entries(backend.wan_lifecycle).map(([id, item]) => ({
			...item,
			id: `WAN ${id}`,
			kind: "wan_activation",
			service_type: "wan",
		})),
		...Object.entries(backend.wifi_lifecycle).map(([id, item]) => ({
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

function Metric(props: { label: string; children: unknown }): HTMLElement {
	return (
		<div class="fttr-metric">
			<span class="fttr-metric-label">{props.label}</span>
			<span class="fttr-metric-value">{props.children}</span>
		</div>
	);
}

function Revision(props: { value: string }): HTMLElement {
	return <code title={props.value}>{props.value.length > 12 ? `${props.value.slice(0, 12)}…` : props.value}</code>;
}

function renderSyncOverviewCard(op: DeviceProvisioning): HTMLElement {
	const execution = op.status === "enabled" ? op.execution : null;
	const { active, last, retry, recovery } = execution ?? {};
	const backend = op.status === "enabled" ? op.backend : null;

	return (
		<div class="fttr-card">
			<div class="fttr-card-header">
				<h4 class="fttr-card-title">{_("Synchronization overview")}</h4>
				<div class="fttr-card-badges">
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">{_("Synchronization")}</span>
						<ProvisioningBadge provisioning={op} />
					</span>
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">Wi-Fi</span>
						<WifiDomainBadge sync={op} />
					</span>
				</div>
			</div>
			<div class="fttr-card-body">
				{op.status === "disabled" ? (
					<div class="fttr-card-note">{op.reason}</div>
				) : (
					<div class="fttr-overview-grid">
						<Metric label={_("Compliance")}>{getComplianceBadgeSpec(op.compliance.state).label}</Metric>
						<Metric label={_("Desired revision")}>
							<Revision value={op.desired_revision} />
						</Metric>
						{op.compliance.verified_revision ? (
							<Metric label={_("Verified revision")}>
								<Revision value={op.compliance.verified_revision} />
							</Metric>
						) : null}
						{active ? (
							<>
								<Metric label={_("Active operation")}>
									#{active.operation_id} ({OPERATION_LABELS[active.kind]})
								</Metric>
								<Metric label={_("Started")}>{date(active.started_at)}</Metric>
								<Metric label={_("Operation revision")}>
									<Revision value={active.revision} />
								</Metric>
							</>
						) : null}
						{last ? (
							<>
								<Metric label={_("Last operation")}>
									#{last.operation_id} ({OPERATION_LABELS[last.kind]})
								</Metric>
								<Metric label={_("Outcome")}>{enumBadge(OPERATION_OUTCOME_SPECS, last.outcome)}</Metric>
								<Metric label={_("Completed")}>{date(last.completed_at)}</Metric>
								{last.error_stage ? (
									<Metric label={_("Failed stage")}>{last.error_stage}</Metric>
								) : null}
							</>
						) : null}
						<Metric label={_("Automatic writes")}>
							{enumBadge(WRITE_ADMISSION_SPECS, op.readiness.write_admission)}
						</Metric>
						{op.readiness.blockers.length ? (
							<Metric label={_("Readiness blockers")}>
								{op.readiness.blockers.map((blocker) => text(blocker.code)).join(", ")}
							</Metric>
						) : null}
						{recovery ? (
							<Metric label={_("Recovery")}>{enumBadge(RECOVERY_STATE_SPECS, recovery.state)}</Metric>
						) : null}
						{recovery?.manual_action ? (
							<Metric label={_("Manual action")}>{recovery.manual_action}</Metric>
						) : null}
						{retry ? <Metric label={_("Next retry")}>{date(retry.next_retry_at)}</Metric> : null}
						{backend?.kind === "command" && backend.publication_state ? (
							<Metric label={_("Publication")}>
								{enumBadge(PUBLICATION_STATE_SPECS, backend.publication_state)}
							</Metric>
						) : null}
						{backend?.kind === "command" && backend.remote_execution_state ? (
							<Metric label={_("Remote execution")}>
								{enumBadge(REMOTE_EXECUTION_STATE_SPECS, backend.remote_execution_state)}
							</Metric>
						) : null}
					</div>
				)}
			</div>
		</div>
	);
}

function renderCwmpContractCard(contract?: CwmpContract | null): HTMLElement | null {
	if (!contract) return null;
	return (
		<div class="fttr-card">
			<div class="fttr-card-header">
				<h4 class="fttr-card-title">{_("CWMP contract")}</h4>
				<div class="fttr-card-badges">{renderStateBadge(contract.state)}</div>
			</div>
			<div class="fttr-card-body">
				<div class="fttr-overview-grid">
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Contract")}</span>
						<span class="fttr-metric-value">
							<span>{contract.requested}</span> → <code>{text(contract.contract)}</code>
						</span>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">WAN</span>
						<span class="fttr-metric-value">{renderStateBadge(contract.capabilities?.wan)}</span>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">WLAN</span>
						<span class="fttr-metric-value">{renderStateBadge(contract.capabilities?.wlan)}</span>
					</div>
					<div class="fttr-metric">
						<span class="fttr-metric-label">{_("Bindings")}</span>
						<span class="fttr-metric-value">{renderStateBadge(contract.capabilities?.binding)}</span>
					</div>
				</div>
			</div>
		</div>
	);
}

function itemTable(items: ItemRow[]): HTMLElement {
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
								<td>{enumBadge(SYNC_ITEM_STATE_SPECS, item.state)}</td>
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

function renderOriginLabel(origin: LanOrigin): string {
	return LAN_ORIGIN_LABELS[origin];
}

function mqttBridgeDeviceCard(bridge?: DeviceMqttBridgeStatus | null): HTMLElement | null {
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

function smartlinkDeviceCard(
	sl: Extract<TransportChannel, { kind: "smart_link" }>,
	opticalOnline: boolean,
): HTMLElement {
	return (
		<div class="fttr-card">
			<div class="fttr-card-header">
				<h4 class="fttr-card-title">{_("SmartLink transport")}</h4>
				<div class="fttr-card-badges">
					{enumBadge(SMART_LINK_CHANNEL_STATE_SPECS, sl.state)}
					<span class={`fttr-badge ${opticalOnline ? "fttr-badge-success" : "fttr-badge-warning"}`}>
						{opticalOnline ? _("Optical O5") : _("Optical offline")}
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

function bootstrapCard(
	bootstrap: AcsBootstrap | null | undefined,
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
					<div class="fttr-card-badges">{enumBadge(BOOTSTRAP_STATE_SPECS, bootstrap.state)}</div>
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
						{enumBadge(BOOTSTRAP_STATE_SPECS, bootstrap.state)}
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
					<AlertBanner tone="warning" compact message={message} />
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

function renderBearers(bearers?: OpenwrtBearerReply | null): HTMLElement | null {
	if (!bearers) return null;
	return (
		<div class="fttr-card">
			<div class="fttr-card-header">
				<h4 class="fttr-card-title">{_("OpenWrt OMCI bearers")}</h4>
				<div class="fttr-card-badges">
					{renderStateBadge(bearers.status)}
					{renderStateBadge(bearers.verified ? "verified" : "pending")}
				</div>
			</div>
			{bearers.bearers.length ? (
				<div class="fttr-card-body table-wrapper">
					<table class="table">
						<thead>
							<tr>
								<th>{_("Service")}</th>
								<th>{_("VLAN")}</th>
								<th>{_("Scope")}</th>
								<th>{_("Bridge")}</th>
								<th>VPORT</th>
								<th>GEM</th>
								<th>{_("Verified")}</th>
							</tr>
						</thead>
						<tbody>
							{bearers.bearers.map((bearer) => (
								<tr>
									<td>{bearer.service_id}</td>
									<td>{bearer.vid}</td>
									<td>{bearer.scope}</td>
									<td>{bearer.bridge}</td>
									<td>{bearer.vport}</td>
									<td>{bearer.gem_id}</td>
									<td>{bearer.verified ? _("Yes") : _("No")}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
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
	applyManagement: () => Promise<void>,
	managementApplyDisabled: boolean,
	busy: boolean,
): void {
	const op = device.provisioning;
	const backend = op.status === "enabled" ? op.backend : null;
	const acs = backend?.kind === "acs" ? backend : null;
	const lifecycle = acs ? buildLifecycleItems(acs) : [];
	const last = op.status === "enabled" ? op.execution.last : null;
	const { assignment, adapters, channels, link, bootstrap, omci_management: omciManagement } = device;
	const cwmp = findCwmpChannel(channels);
	const mqtt = channels.find((channel) => channel.kind === "mqtt");
	const smartlink = channels.find((channel) => channel.kind === "smart_link");
	const omci = channels.find((channel) => channel.kind === "openwrt_omci");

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
	const lastErrorTitle =
		last?.outcome === "uncertain"
			? _("Synchronization outcome uncertain")
			: last?.outcome === "interrupted"
				? _("Synchronization interrupted")
				: last?.outcome === "blocked"
					? _("Synchronization blocked")
					: _("Synchronization error");

	panelProvisioning.replaceChildren(
		<div>
			{renderSyncOverviewCard(op)}

			{last?.error ? <AlertBanner tone="error" title={lastErrorTitle} message={last.error} /> : null}
			{last?.reconcile_reason ? <AlertBanner tone="info" compact message={last.reconcile_reason} /> : null}

			{op.status === "enabled" ? (
				<div class="fttr-card">
					<div class="fttr-card-header">
						<h4 class="fttr-card-title">{_("Configuration Items")}</h4>
						<div class="fttr-card-badges">
							<span class="fttr-badge fttr-badge-neutral">{op.items.length}</span>
						</div>
					</div>
					<div class="fttr-card-body">{itemTable(op.items)}</div>
				</div>
			) : null}

			{renderCwmpContractCard(acs?.contract)}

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
	const transportEntries = [
		{ state: smartlink?.state, node: smartlink ? smartlinkDeviceCard(smartlink, link.optical_online) : null },
		{ state: bootstrap?.state, node: bootstrapCard(bootstrap, applyManagement, managementApplyDisabled) },
		{ state: mqtt?.bridge?.state, node: mqttBridgeDeviceCard(mqtt?.bridge) },
	].sort((a, b) => transportCardPriority(a.state) - transportCardPriority(b.state));

	panelTransport.replaceChildren(
		<div>
			<section class="fttr-device-status-strip" aria-label={_("Transport observations")}>
				<div class="fttr-status-pill-group">
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">{_("Optical link")}:</span>
						{enumBadge(OMCI_CHANNEL_STATE_SPECS, link.optical_online ? "online" : "optical_offline")}
					</span>
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">CWMP:</span>
						<CwmpBadge cwmp={cwmp} />
					</span>
					<span class="fttr-status-pill">
						<span class="fttr-pill-label">MQTT:</span>
						{enumBadge(MQTT_CHANNEL_STATE_SPECS, mqtt?.state)}
					</span>
					{omci ? (
						<span class="fttr-status-pill">
							<span class="fttr-pill-label">OpenWrt OMCI:</span>
							{enumBadge(OMCI_CHANNEL_STATE_SPECS, omci.state)}
						</span>
					) : null}
				</div>
				{renderAcsWake(cwmp?.acs_wake)}
				<OmciAuthDiagnostic auth={link.omci_auth} compact />
				{link.reset ? <AlertBanner tone="warning" compact message={link.reset.reason} /> : null}
				{omciManagement ? (
					<p>
						{_("OMCI ACS association")}: {renderStateBadge(omciManagement.state)} {omciManagement.reason}
					</p>
				) : null}
			</section>

			{transportEntries.map((entry) => entry.node)}

			{!transportEntries.some((entry) => entry.node) ? (
				<AlertBanner
					tone="info"
					compact
					message={_("No additional ACS or MQTT transport redirect rules configured for this sub-gateway.")}
				/>
			) : null}
		</div>,
	);

	// Objects Panel
	panelObjects.replaceChildren(backend ? renderObjectsPanel(backend) : <p>{_("No managed objects to display.")}</p>);

	const modalBody = (
		<>
			<div class="sync-detail-modal">
				<ViewStyle styles={[tokensCss, badgeCss, alertBannerCss, onuDetailsCss, modalCss]} />
				<div class="modal-header-strip">
					<div class="modal-meta-tags">
						{assignment ? (
							<>
								<MetaTag label={_("Group")} value={assignment.group_name ?? assignment.group_id} />
								<MetaTag
									label={_("Template")}
									value={assignment.template_name ?? assignment.template_id}
								/>
							</>
						) : null}
						<MetaTag label="OMCI" value={adapters.omci} />
						<MetaTag label={_("ACS bootstrap")} value={adapters.bootstrap} />
						<MetaTag label={_("Provisioning")} value={adapters.provisioning} />
					</div>
					{L.hasViewPermission() ? (
						<div class="modal-header-actions">
							<button
								type="button"
								class="cbi-button cbi-button-positive"
								disabled={
									busy ||
									op.status !== "enabled" ||
									op.execution.active != null ||
									!op.readiness.can_apply
								}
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
							disabled={busy}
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
	document.querySelector(".modal:has(.sync-detail-modal)")?.classList.add("modal-wide");
}

function MetaTag(props: { label: string; value: string }): HTMLElement {
	return (
		<span class="modal-meta-item">
			<span class="modal-meta-label">{props.label}:</span>
			<span class="fttr-badge fttr-badge-neutral">{props.value}</span>
		</span>
	);
}

function renderObjectsPanel(backend: BackendTelemetry): HTMLElement {
	const rawJson = JSON.stringify(backend, null, 2);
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

	return (
		<div>
			<div class="fttr-card">
				<div class="fttr-card-header">
					<h4 class="fttr-card-title">{_("Objects summary")}</h4>
				</div>
				<div class="fttr-card-body">
					<div class="fttr-overview-grid">
						{backend.kind === "acs" ? (
							<>
								<Metric label={_("WAN stage")}>{text(backend.wan_stage)}</Metric>
								<Metric label={_("WAN objects")}>{Object.keys(backend.wan_objects).length}</Metric>
								<Metric label={_("Wi-Fi cleanup policy")}>{text(backend.wifi_cleanup)}</Metric>
								<Metric label={_("Wi-Fi stage")}>{text(backend.wifi_stage)}</Metric>
								<Metric label={_("Owned Wi-Fi")}>{backend.wifi_objects?.owned.length ?? 0}</Metric>
								<Metric label={_("Pending Wi-Fi")}>{text(backend.wifi_objects?.pending)}</Metric>
							</>
						) : backend.kind === "command" ? (
							<Metric label={_("Owned WAN objects")}>
								{Object.keys(backend.native_ownership).length}
							</Metric>
						) : (
							<>
								<Metric label={_("Managed")}>{backend.managed ? _("Yes") : _("No")}</Metric>
								<Metric label={_("Pending cleanup")}>
									{backend.pending_cleanup ? _("Yes") : _("No")}
								</Metric>
							</>
						)}
					</div>
				</div>
			</div>
			{backend.kind === "openwrt_omci" ? renderBearers(backend.bearers) : null}

			<div class="fttr-card">
				<div class="fttr-card-header">
					<h4 class="fttr-card-title">{_("Raw state JSON")}</h4>
					<div class="fttr-card-badges">{copyBtn}</div>
				</div>
				<div class="fttr-card-body">
					<pre class="fttr-json-pre">{rawJson}</pre>
				</div>
			</div>
		</div>
	);
}
