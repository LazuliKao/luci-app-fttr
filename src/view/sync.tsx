// SPDX-License-Identifier: Apache-2.0

import type { AcsPathMode, AcsRuleScope, LanOrigin, ProvisioningBlocker } from "../api/generated/types";
import { AlertBanner } from "./components/alert-banner";
import alertBannerCss from "./components/alert-banner.scss?inline";
import {
	ACS_BRIDGE_STATE_SPECS,
	ACS_PATH_MODE_SPECS,
	ACS_RULE_SCOPE_LABELS,
	CwmpBadge,
	enumBadge,
	findCwmpChannel,
	LAN_ORIGIN_LABELS,
	MQTT_BRIDGE_DEVICE_STATE_SPECS,
	MQTT_BRIDGE_GLOBAL_STATE_SPECS,
	MQTT_CHANNEL_STATE_SPECS,
	NETWORK_PHASE_SPECS,
	ProvisioningBadge,
	SMART_LINK_GLOBAL_STATE_SPECS,
	WifiDomainBadge,
} from "./components/badge";
import badgeCss from "./components/badge.scss?inline";
import { type Guarded, loadWithDeviceTree, MISSING_NODE, missingNodePage } from "./components/device-tree";
import { formatDate as date, formatAge, text } from "./components/formatters";
import { renderSyncError } from "./components/omci-auth-diagnostic";
import { PageHeader } from "./components/page-header";
import { showSyncDetailModal } from "./components/sync-detail-modal";
import { createTabMenu, type TabItem } from "./components/tabs";
import { ViewStyle } from "./components/view-style";
import { checkConfig, getSync, type SyncAction, sync } from "./contracts/api";
import { requirePage } from "./contracts/capabilities";
import type { ConfigCheck, DeviceSync, SyncStatus } from "./contracts/provisioning";
import tokensCss from "./styles/tokens.scss?inline";
import syncCss from "./sync.scss?inline";

function renderOriginLabel(origin: LanOrigin): string {
	return LAN_ORIGIN_LABELS[origin];
}

function renderReasonLabel(reason?: string): string {
	if (!reason) return "";
	if (reason === "Disabled by configuration") return _("Disabled by configuration");
	return reason;
}

function MetricItem(props: { label: string; children: unknown }): HTMLElement {
	return (
		<div class="fttr-metric-item">
			<span class="fttr-metric-label">{props.label}</span>
			<div class="fttr-metric-value">{props.children}</div>
		</div>
	);
}

function smartlinkGlobalCard(sl: NonNullable<SyncStatus["smartlink"]>): HTMLElement {
	return (
		<div class={sl.enabled ? undefined : "fttr-section-disabled"}>
			<div class="fttr-section-header">
				<h3>{_("SmartLink (HWTC)")}</h3>
				<div class="fttr-section-header-badges">
					{sl.enabled ? (
						enumBadge(SMART_LINK_GLOBAL_STATE_SPECS, sl.state)
					) : (
						<span class="fttr-badge fttr-badge-neutral">{_("Disabled")}</span>
					)}
				</div>
			</div>
			<div class="fttr-metric-grid">
				<MetricItem label={_("Port")}>
					<code>{sl.port}</code>
				</MetricItem>
				<MetricItem label={_("Capability")}>
					<code>{sl.capability}</code>
				</MetricItem>
				<MetricItem label={_("Active sessions")}>
					<strong>{sl.active_sessions}</strong>
				</MetricItem>
			</div>
			{sl.error ? <AlertBanner tone="warning" compact message={sl.error} /> : null}
		</div>
	);
}

export function mqttBridgeGlobalCard(
	mb: NonNullable<SyncStatus["mqtt_bridge"]>,
	devices: DeviceSync[],
	rawRulesOpen = false,
): HTMLElement {
	const rules = mb.rules ?? [];
	const deviceNameFor = (rule: (typeof rules)[number]): string => {
		const matched = devices.find(
			(d) => (rule.device && d.device === rule.device) || (rule.optical_sn && d.optical_sn === rule.optical_sn),
		);
		return matched?.name || rule.device || rule.optical_sn || "—";
	};
	return (
		<div class={mb.enabled ? undefined : "fttr-section-disabled"}>
			<div class="fttr-section-header">
				<h3>{_("Bridge-mode MQTT access")}</h3>
				<div class="fttr-section-header-badges">
					{mb.enabled ? (
						enumBadge(MQTT_BRIDGE_GLOBAL_STATE_SPECS, mb.state)
					) : (
						<span class="fttr-badge fttr-badge-neutral">{_("Disabled")}</span>
					)}
				</div>
			</div>
			{mb.error ? (
				<AlertBanner tone="error" compact message={mb.error} />
			) : mb.reason ? (
				<p class="fttr-section-reason">{renderReasonLabel(mb.reason)}</p>
			) : null}
			<div class="fttr-metric-grid">
				<MetricItem label={_("LAN origin")}>
					<span>{renderOriginLabel(mb.lan_origin)}</span>
				</MetricItem>
				<MetricItem label={_("Broker")}>
					<code>{text(mb.broker_listen)}</code>
				</MetricItem>
				{mb.enabled || mb.active_rules > 0 ? (
					<MetricItem label={_("Active rules")}>
						<strong>{mb.active_rules}</strong>
					</MetricItem>
				) : null}
				{mb.upstream_gateway ? (
					<MetricItem label={_("Upstream gateway")}>
						<code>{mb.upstream_gateway}</code>
					</MetricItem>
				) : null}
			</div>
			{rules.length ? (
				<div style="margin-top:10px">
					<div class="table-wrapper">
						<table class="table" style="font-size:85%">
							<thead>
								<tr>
									<th>{_("Device")}</th>
									<th>{_("Optical port")}</th>
									<th>{_("Client")}</th>
									<th>{_("Redirect target")}</th>
									<th>{_("State")}</th>
								</tr>
							</thead>
							<tbody>
								{rules.map((rule) => {
									const name = deviceNameFor(rule);
									return (
										<tr>
											<td>
												<strong>{name}</strong>
												{rule.optical_sn && rule.optical_sn !== name ? (
													<div style="font-size:85%;color:var(--fttr-muted)">
														<code>{rule.optical_sn}</code>
													</div>
												) : null}
											</td>
											<td>
												<code>{rule.interface}</code>
											</td>
											<td>
												<div>
													<code>{rule.client_ip}</code>
												</div>
												<div style="font-size:85%;color:var(--fttr-muted)">
													<code>{rule.client_mac}</code>
												</div>
											</td>
											<td>
												<div>
													<code>{`${rule.target_gw}:1883 -> ${rule.broker_ip}:1883`}</code>
												</div>
												<div style="font-size:85%;color:var(--fttr-muted)">
													<span>{_("Bridge MAC")}: </span>
													<code>{rule.bridge_mac}</code>
												</div>
											</td>
											<td>
												<div>{enumBadge(MQTT_BRIDGE_DEVICE_STATE_SPECS, rule.state)}</div>
												{rule.binding_source || rule.evidence_source ? (
													<div style="font-size:85%;color:var(--fttr-muted);margin-top:2px">
														<code>
															{[rule.binding_source, rule.evidence_source]
																.filter(Boolean)
																.join(" / ")}
														</code>
													</div>
												) : null}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
					<details open={rawRulesOpen} style="margin-top:8px">
						<summary style="cursor:pointer;user-select:none;font-size:85%;color:var(--fttr-muted)">
							{_("nftables redirect rules")}
						</summary>
						<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:80%;max-height:220px;overflow-y:auto;background:var(--fttr-inset);padding:8px;border-radius:4px;margin-top:6px">
							{`table bridge fttr_mqtt_redirect\n${rules.map((r) => `  ${r.bridge_rule}`).join("\n")}\n\ntable ip fttr_mqtt_redirect\n${rules.map((r) => `  ${r.ip_rule}`).join("\n")}`}
						</pre>
					</details>
				</div>
			) : null}
		</div>
	);
}

function renderAcsPathModeBadge(pathMode: AcsPathMode): HTMLElement {
	return enumBadge(ACS_PATH_MODE_SPECS, pathMode);
}

function renderAcsScopeLabel(scope: AcsRuleScope): string {
	return ACS_RULE_SCOPE_LABELS[scope];
}

export function acsBridgeGlobalCard(
	ab: NonNullable<SyncStatus["acs_bridge"]>,
	devices: DeviceSync[],
	rawRulesOpen = false,
): HTMLElement {
	const rules = ab.rules ?? [];
	const bridgeLines = rules.flatMap((r) => r.bridge_rules ?? []);
	const ipLines = rules.flatMap((r) => r.ip_rules ?? []);
	const deviceNameFor = (rule: (typeof rules)[number]): string | null => {
		if (!rule.device && !rule.optical_sn) return null;
		const matched = devices.find(
			(d) => (rule.device && d.device === rule.device) || (rule.optical_sn && d.optical_sn === rule.optical_sn),
		);
		return matched?.name || rule.device || rule.optical_sn || null;
	};
	return (
		<div class={ab.enabled ? undefined : "fttr-section-disabled"}>
			<div class="fttr-section-header">
				<h3>{_("Arbitrary-IP ACS hijack & redirect")}</h3>
				<div class="fttr-section-header-badges">
					{ab.enabled ? (
						enumBadge(ACS_BRIDGE_STATE_SPECS, ab.state)
					) : (
						<span class="fttr-badge fttr-badge-neutral">{_("Disabled")}</span>
					)}
				</div>
			</div>
			{ab.error ? (
				<AlertBanner tone="error" compact message={ab.error} />
			) : ab.reason ? (
				<p class="fttr-section-reason">{renderReasonLabel(ab.reason)}</p>
			) : null}
			<div class="fttr-metric-grid">
				<MetricItem label={_("LAN origin")}>
					<span>{renderOriginLabel(ab.lan_origin)}</span>
				</MetricItem>
				<MetricItem label={_("CWMP path matching")}>{renderAcsPathModeBadge(ab.path_mode)}</MetricItem>
				<MetricItem label={_("Management gateway (Option 3)")}>
					<span class={`fttr-badge ${ab.management_gateway ? "fttr-badge-success" : "fttr-badge-neutral"}`}>
						{ab.management_gateway ? _("Enabled") : _("Disabled")}
					</span>
				</MetricItem>
				{ab.enabled || ab.active_rules > 0 ? (
					<MetricItem label={_("Active rules")}>
						<strong>{ab.active_rules}</strong>
					</MetricItem>
				) : null}
				{ab.lan_listen ? (
					<MetricItem label={_("LAN ACS listener")}>
						<code>{ab.lan_listen}</code>
					</MetricItem>
				) : null}
				{ab.management_listen ? (
					<MetricItem label={_("Management ACS listener")}>
						<code>{ab.management_listen}</code>
					</MetricItem>
				) : null}
			</div>
			{(ab.accepted_paths ?? []).length ? (
				<div style="font-size:85%;color:var(--fttr-muted);margin-bottom:6px">
					<span class="fttr-pill-label">{_("Accepted CWMP POST paths")}:</span>{" "}
					<code>{ab.accepted_paths.join(", ")}</code>
				</div>
			) : null}
			{rules.length ? (
				<div style="margin-top:10px">
					<div class="table-wrapper">
						<table class="table" style="font-size:85%">
							<thead>
								<tr>
									<th>{_("Rule")}</th>
									<th>{_("Scope & FTTR ONUs")}</th>
									<th>{_("Original ACS target")}</th>
									<th>{_("CWMP path matching")}</th>
									<th>{_("Redirect ACS target")}</th>
									<th>{_("State")}</th>
								</tr>
							</thead>
							<tbody>
								{rules.map((rule) => {
									const devLabel = deviceNameFor(rule);
									const ifaces = rule.interfaces ?? [];
									return (
										<tr>
											<td>
												<strong>{rule.name || rule.id}</strong>
												{rule.name ? (
													<div style="font-size:85%;color:var(--fttr-muted)">
														<code>{rule.id}</code>
													</div>
												) : null}
											</td>
											<td>
												<div>{renderAcsScopeLabel(rule.scope)}</div>
												<div style="font-size:85%;color:var(--fttr-muted);margin-top:2px">
													{devLabel ? (
														<span>
															{devLabel}
															{rule.optical_sn && rule.optical_sn !== devLabel
																? ` (${rule.optical_sn})`
																: ""}
														</span>
													) : (
														<span>{_("All online FTTR ONUs (fttrN / br-tr069)")}</span>
													)}
												</div>
												{ifaces.length ? (
													<div style="font-size:85%;color:var(--fttr-muted);margin-top:2px">
														<code>{ifaces.join(", ")}</code>
													</div>
												) : null}
											</td>
											<td>
												<code>{`${rule.target_ip}:${rule.target_port}`}</code>
											</td>
											<td>
												{rule.path_mode === "wildcard" ? (
													<span class="fttr-badge fttr-badge-info">{_("Wildcard (*)")}</span>
												) : (
													<span>
														<span class="fttr-badge fttr-badge-success">{_("Exact")}</span>{" "}
														<code>{text(rule.path)}</code>
													</span>
												)}
											</td>
											<td>
												<code>{text(rule.acs_target)}</code>
											</td>
											<td>
												<div>{enumBadge(ACS_BRIDGE_STATE_SPECS, rule.state)}</div>
												{rule.reason ? (
													<div style="font-size:85%;color:var(--fttr-muted);margin-top:2px">
														{rule.reason}
													</div>
												) : null}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
					{bridgeLines.length || ipLines.length ? (
						<details open={rawRulesOpen} style="margin-top:8px">
							<summary style="cursor:pointer;user-select:none;font-size:85%;color:var(--fttr-muted)">
								{_("nftables redirect rules")}
							</summary>
							<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:80%;max-height:220px;overflow-y:auto;background:var(--fttr-inset);padding:8px;border-radius:4px;margin-top:6px">
								{[
									bridgeLines.length
										? `table bridge fttr_acs_redirect\n${bridgeLines.map((l) => `  ${l}`).join("\n")}`
										: "",
									ipLines.length
										? `table ip fttr_acs_redirect\n${ipLines.map((l) => `  ${l}`).join("\n")}`
										: "",
								]
									.filter(Boolean)
									.join("\n\n")}
							</pre>
						</details>
					) : null}
				</div>
			) : null}
		</div>
	);
}

function renderGlobalServicesGrid(status: SyncStatus): HTMLElement {
	const mb = status.mqtt_bridge;
	const ab = status.acs_bridge;
	const sl = status.smartlink;
	const host = status.management_network;
	const configuration = host?.desired ?? host?.applied;

	return (
		<div class="fttr-services-grid">
			{mb ? (
				<div class="fttr-service-tile">
					<div class="fttr-service-header">
						<h4>{_("Bridge MQTT Access")}</h4>
						{enumBadge(MQTT_BRIDGE_GLOBAL_STATE_SPECS, mb.state)}
					</div>
					<div class="fttr-service-meta">
						<div>
							<span class="fttr-pill-label">{_("Switch")}:</span>
							<span class={`fttr-badge ${mb.enabled ? "fttr-badge-success" : "fttr-badge-neutral"}`}>
								{mb.enabled ? _("Enabled") : _("Disabled")}
							</span>
						</div>
						<div>
							<span class="fttr-pill-label">{_("Broker")}:</span> <code>{text(mb.broker_listen)}</code>
						</div>
						<div>
							<span class="fttr-pill-label">{_("Active Rules")}:</span> <strong>{mb.active_rules}</strong>
						</div>
					</div>
				</div>
			) : null}

			{ab ? (
				<div class="fttr-service-tile">
					<div class="fttr-service-header">
						<h4>{_("ACS Redirect")}</h4>
						{enumBadge(ACS_BRIDGE_STATE_SPECS, ab.state)}
					</div>
					<div class="fttr-service-meta">
						<div>
							<span class="fttr-pill-label">{_("Switch")}:</span>
							<span class={`fttr-badge ${ab.enabled ? "fttr-badge-success" : "fttr-badge-neutral"}`}>
								{ab.enabled ? _("Enabled") : _("Disabled")}
							</span>
						</div>
						<div>
							<span class="fttr-pill-label">{_("ACS Listener")}:</span>{" "}
							<code>{text(ab.management_listen || ab.lan_listen)}</code>
						</div>
						<div>
							<span class="fttr-pill-label">{_("Active Rules")}:</span> <strong>{ab.active_rules}</strong>
						</div>
					</div>
				</div>
			) : null}

			{sl ? (
				<div class="fttr-service-tile">
					<div class="fttr-service-header">
						<h4>{_("SmartLink Transport")}</h4>
						{enumBadge(SMART_LINK_GLOBAL_STATE_SPECS, sl.state)}
					</div>
					<div class="fttr-service-meta">
						<div>
							<span class="fttr-pill-label">{_("Switch")}:</span>
							<span class={`fttr-badge ${sl.enabled ? "fttr-badge-success" : "fttr-badge-neutral"}`}>
								{sl.enabled ? _("Enabled") : _("Disabled")}
							</span>
						</div>
						<div>
							<span class="fttr-pill-label">{_("Port")}:</span> <code>{sl.port}</code>
						</div>
						<div>
							<span class="fttr-pill-label">{_("Active Sessions")}:</span>{" "}
							<strong>{sl.active_sessions}</strong>
						</div>
					</div>
				</div>
			) : null}

			{host ? (
				<div class="fttr-service-tile">
					<div class="fttr-service-header">
						<h4>{_("TR069 Management")}</h4>
						{enumBadge(NETWORK_PHASE_SPECS, host.state)}
					</div>
					<div class="fttr-service-meta">
						<div>
							<span class="fttr-pill-label">{_("Interface")}:</span> <code>br-tr069</code>
						</div>
						<div>
							<span class="fttr-pill-label">{_("VLAN")}:</span>{" "}
							<span>{configuration?.vlan?.length ? `VLAN ${configuration.vlan.join(", ")}` : "—"}</span>
						</div>
						<div>
							<span class="fttr-pill-label">{_("Service IP")}:</span>{" "}
							<code>{text(configuration?.address)}</code>
						</div>
					</div>
				</div>
			) : null}
		</div>
	);
}

export interface SyncIssueSummary {
	title: string;
	reasons: string[];
	overflowCount: number;
}

const MAX_POPOVER_REASONS = 4;

function formatBlockerReason(blocker: ProvisioningBlocker): string {
	switch (blocker.code) {
		case "global_provisioning_disabled":
			return _("Global provisioning is disabled.");
		case "config_reload_pending":
			return _("Configuration reload is pending.");
		case "recovery_storage_blocked":
			return blocker.error;
		case "optical_offline":
			return _("Sub-gateway optical link is offline.");
		case "omci_auth_not_authorized":
			return _("OMCI authentication is not authorized (%s).").format(blocker.auth_state);
		case "reset_pending":
			return blocker.reason;
		case "transport_not_ready":
			return blocker.detail;
		case "management_network_not_ready":
			return _("Management network is not ready.");
		case "unresolved_prior_write":
			return _("Unresolved prior write operation #%d.").format(blocker.operation_id);
		case "write_admission_required":
			return _("Explicit apply is required before automatic writes.");
		case "openwrt_template_missing":
			return _("OpenWrt OMCI template is missing.");
		case "openwrt_management_disabled":
			return _("OpenWrt OMCI management is disabled.");
	}
}

export function collectSyncIssueSummary(op: DeviceSync["provisioning"]): SyncIssueSummary | null {
	if (op.status !== "enabled") return null;
	const active = op.execution.active;
	if (active && active.stage !== "interrupted") return null;

	const state = op.compliance.state;
	const wifiState = op.domains.find((d) => d.domain === "wifi")?.state;
	const last = op.execution.last;
	const isSevere =
		active?.stage === "interrupted" ||
		state === "blocked" ||
		state === "uncertain" ||
		wifiState === "blocked" ||
		wifiState === "uncertain" ||
		last?.outcome === "blocked" ||
		last?.outcome === "interrupted" ||
		last?.outcome === "uncertain" ||
		Boolean(last?.error);
	if (!isSevere) return null;

	const allReasons: string[] = [];
	const pushUnique = (textValue: string) => {
		const trimmed = textValue.trim();
		if (trimmed && !allReasons.includes(trimmed)) {
			allReasons.push(trimmed);
		}
	};
	if (last?.error) pushUnique(last.error);
	if (last?.reconcile_reason) pushUnique(last.reconcile_reason);
	for (const item of op.items) {
		if (item.state === "blocked" || item.state === "failed" || item.state === "unknown") {
			if (item.reason) {
				pushUnique(`${item.name || item.id}: ${item.reason}`);
			}
		}
	}
	for (const blocker of op.readiness.blockers) {
		pushUnique(formatBlockerReason(blocker));
	}
	if (!allReasons.length) {
		pushUnique(_("Click to view details."));
	}

	const title =
		state === "uncertain" || last?.outcome === "uncertain"
			? _("Synchronization outcome uncertain")
			: active?.stage === "interrupted" || last?.outcome === "interrupted"
				? _("Synchronization interrupted")
				: _("Synchronization blocked");

	const reasons = allReasons.slice(0, MAX_POPOVER_REASONS);
	const overflowCount = Math.max(0, allReasons.length - reasons.length);
	return { title, reasons, overflowCount };
}

export function OverviewDevicesTable(
	devices: DeviceSync[],
	onOpenModal: (device: DeviceSync) => void,
	applyDevice: (device: DeviceSync) => Promise<void>,
	busy: boolean,
): HTMLElement {
	return (
		<div class="cbi-section">
			<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px">
				<h3 style="margin:0">{_("FTTR Sub-gateways Overview")}</h3>
			</div>
			<div class="table-wrapper fttr-overview-table-wrap">
				<table class="table fttr-overview-table">
					<thead>
						<tr>
							<th>{_("Device / SN")}</th>
							<th>{_("Group / Template")}</th>
							<th>{_("Adapters")}</th>
							<th>{_("CWMP / MQTT")}</th>
							<th>{_("Synchronization State")}</th>
							<th>{_("Actions")}</th>
						</tr>
					</thead>
					<tbody>
						{devices.map((device) => {
							const op = device.provisioning;
							const { assignment, adapters, channels, link } = device;
							const isOnline = link.optical_online;
							const cwmp = findCwmpChannel(channels);
							const mqtt = channels.find((channel) => channel.kind === "mqtt");
							const issue = collectSyncIssueSummary(op);
							const badges = (
								<span class="fttr-sync-state-badges">
									<ProvisioningBadge provisioning={op} title={issue ? "" : undefined} />
									<span>
										<span class="fttr-pill-label">Wi-Fi:</span> <WifiDomainBadge sync={op} />
									</span>
								</span>
							);
							return (
								<tr class={isOnline ? undefined : "fttr-offline-row"}>
									<td>
										<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
											<button
												type="button"
												class="cbi-button-link"
												style="font-weight:600"
												onclick={() => onOpenModal(device)}
											>
												{device.name || device.optical_sn}
											</button>
											<span
												class={`fttr-badge ${isOnline ? "fttr-badge-success" : "fttr-badge-neutral"}`}
												style="font-size:75%"
											>
												{isOnline ? _("Online") : _("Offline")}
											</span>
										</div>
										{device.name && device.optical_sn !== device.name ? (
											<div style="font-size:80%;color:var(--fttr-muted)">
												<code>{device.optical_sn}</code>
											</div>
										) : null}
									</td>
									<td>
										<div>{text(assignment?.group_name ?? assignment?.group_id)}</div>
										<div style="font-size:80%;color:var(--fttr-muted)">
											{text(assignment?.template_name ?? assignment?.template_id)}
										</div>
									</td>
									<td>
										<div style="font-size:80%">
											<div>
												OMCI: <code>{adapters.omci}</code>
											</div>
											<div>
												Provisioning: <code>{adapters.provisioning}</code>
											</div>
										</div>
									</td>
									<td>
										<div style="display:flex;gap:4px;flex-wrap:wrap">
											{cwmp ? (
												<span>
													<span class="fttr-pill-label">CWMP:</span>
													<CwmpBadge cwmp={cwmp} />
												</span>
											) : null}
											{mqtt ? (
												<span>
													<span class="fttr-pill-label">MQTT:</span>
													{enumBadge(MQTT_CHANNEL_STATE_SPECS, mqtt.state)}
												</span>
											) : null}
											{!cwmp && !mqtt ? <span>—</span> : null}
										</div>
									</td>
									<td>
										{issue ? (
											<button
												type="button"
												class="fttr-sync-state-trigger"
												aria-label={`${issue.title}: ${issue.reasons.join("; ")}`}
												onclick={() => onOpenModal(device)}
											>
												{badges}
												<span class="fttr-sync-popover" role="tooltip">
													<span class="fttr-sync-popover-title">{issue.title}</span>
													<span class="fttr-sync-popover-list">
														{issue.reasons.map((reason) => (
															<span class="fttr-sync-popover-item">{reason}</span>
														))}
														{issue.overflowCount > 0 ? (
															<span class="fttr-sync-popover-more">
																{_("+%d more reasons").format(issue.overflowCount)}
															</span>
														) : null}
													</span>
													<span class="fttr-sync-popover-hint">
														{_("Click to view details")}
													</span>
												</span>
											</button>
										) : (
											badges
										)}
									</td>
									<td>
										{isOnline ? (
											<div style="display:flex;gap:6px;flex-wrap:wrap">
												<button
													type="button"
													class="cbi-button cbi-button-action"
													style="padding:2px 8px;font-size:85%"
													onclick={() => onOpenModal(device)}
												>
													{_("Details")}
												</button>
												{L.hasViewPermission() ? (
													<button
														type="button"
														class="cbi-button cbi-button-positive"
														style="padding:2px 8px;font-size:85%"
														disabled={
															busy ||
															op.status !== "enabled" ||
															op.execution.active != null ||
															!op.readiness.can_apply
														}
														onclick={() => applyDevice(device)}
													>
														{_("Sync")}
													</button>
												) : null}
											</div>
										) : (
											<span style="font-size:80%;color:var(--fttr-muted)">—</span>
										)}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</div>
	);
}

function matchesSyncTarget(device: DeviceSync, target: string): boolean {
	return (
		target === "all" ||
		device.device === target ||
		(device.assignment != null && target === `group:${device.assignment.group_id}`)
	);
}

export const main = L.view.extend({
	async load(): Promise<Guarded<[SyncStatus, ConfigCheck]>> {
		return loadWithDeviceTree(async () => {
			await requirePage("sync");
			return Promise.all([getSync(), checkConfig()]);
		});
	},
	render(data: Guarded<[SyncStatus, ConfigCheck]>): HTMLElement {
		if (data === MISSING_NODE) return missingNodePage(_("Synchronization"));
		const [initial, initialCheck] = data;
		const heading = <div />;
		const error = <p class="alert-message warning" hidden aria-live="polite" />;
		const result = <div class="fttr-sync-result" aria-live="polite" style="margin:10px 0" />;
		const target = (
			<select class="cbi-input-select">
				<option value="all">{_("All devices")}</option>
			</select>
		) as HTMLSelectElement;
		const content = <div />;
		const managementContent = <div />;
		const mqttBridgeContent = <div />;
		const acsBridgeContent = <div />;
		const smartlinkContent = <div />;
		let current = initial;
		const committed = initialCheck;
		let busy = false;
		const buttons: HTMLButtonElement[] = [];

		const reset = async (device: DeviceSync) => {
			if (busy) return;
			busy = true;
			update(current);
			try {
				await sync("reset_state", device.device);
				result.replaceChildren(
					<div class="alert-message info">
						{_(
							"Synchronization state reset for %s. Preview differences to read the current device state.",
						).format(device.name || device.optical_sn)}
					</div>,
				);
				update(await getSync());
			} catch (failure) {
				result.replaceChildren(renderSyncError(failure));
			} finally {
				busy = false;
				update(current);
			}
		};

		const applyDevice = async (device: DeviceSync) => {
			if (busy) return;
			busy = true;
			update(current);
			try {
				const reply = await sync("apply", device.device);
				const operationIds = "operation_ids" in reply ? reply.operation_ids.join(", ") : "—";
				result.replaceChildren(
					<div class="alert-message info">
						{_("Configuration delivery started for %s. Operation IDs: %s").format(
							device.name || device.optical_sn,
							operationIds || "—",
						)}
					</div>,
				);
				update(await getSync());
			} catch (failure) {
				result.replaceChildren(renderSyncError(failure));
			} finally {
				busy = false;
				update(current);
			}
		};

		const openModalForDevice = (device: DeviceSync) => {
			showSyncDetailModal(
				device,
				reset,
				applyDevice,
				() => run("management_apply"),
				managementApply.disabled,
				busy,
			);
		};

		target.onchange = () => {
			if (target.value !== "all") {
				const matched = current.devices.find(
					(d) => d.provisioning.status === "enabled" && matchesSyncTarget(d, target.value),
				);
				if (matched) {
					openModalForDevice(matched);
				}
			}
		};

		const run = async (action: SyncAction) => {
			if (busy) return;
			busy = true;
			for (const button of buttons) button.disabled = true;
			update(current);
			try {
				const reply = await sync(action, target.value);
				const msg = action.startsWith("management_")
					? _("Management operation started; status is refreshed below.")
					: _("Started: %s").format("operation_ids" in reply ? reply.operation_ids.join(", ") : "—");
				result.replaceChildren(<div class="alert-message info">{msg}</div>);
				update(await getSync());
			} catch (failure) {
				result.replaceChildren(renderSyncError(failure));
			} finally {
				busy = false;
				update(current);
			}
		};

		const plan = (
			<button type="button" class="cbi-button cbi-button-action" onclick={() => run("plan")}>
				{_("Preview differences (read-only)")}
			</button>
		) as HTMLButtonElement;
		const apply = (
			<button type="button" class="cbi-button cbi-button-positive" onclick={() => run("apply")}>
				{_("Apply differences")}
			</button>
		) as HTMLButtonElement;
		const reconcile = (
			<button
				type="button"
				class="cbi-button cbi-button-action"
				title={_("Read current device parameters and auto-verify matching settings without writing to device")}
				onclick={() => run("reconcile")}
			>
				{_("Reconcile (read-only)")}
			</button>
		) as HTMLButtonElement;
		const retry = (
			<button
				type="button"
				class="cbi-button cbi-button-positive"
				title={_("Clear backoff delays and retry safe difference synchronization")}
				onclick={() => run("retry")}
			>
				{_("Self-heal / retry")}
			</button>
		) as HTMLButtonElement;
		buttons.push(plan, apply, reconcile, retry);

		const managementPlan = (
			<button type="button" class="cbi-button cbi-button-action" onclick={() => run("management_plan")}>
				{_("Check management differences (read-only)")}
			</button>
		) as HTMLButtonElement;
		const managementApply = (
			<button type="button" class="cbi-button cbi-button-positive" onclick={() => run("management_apply")}>
				{_("Apply management configuration")}
			</button>
		) as HTMLButtonElement;
		buttons.push(managementPlan, managementApply);

		const managementPanel = (
			<div class="cbi-section">
				{managementContent}
				<div class="fttr-section-footer">
					{managementPlan}
					{managementApply}
				</div>
			</div>
		);

		const mqttBridgePanel = <div class="cbi-section">{mqttBridgeContent}</div>;

		const acsBridgePanel = <div class="cbi-section">{acsBridgeContent}</div>;

		const smartlinkPanel = <div class="cbi-section">{smartlinkContent}</div>;

		const manual = (
			<div class="cbi-section">
				<h3>{_("Manual synchronization")}</h3>
				<div style="display:flex;align-items:center;flex-wrap:wrap;gap:12px">
					{/* biome-ignore lint/a11y/noLabelWithoutControl: The select node is inserted inside this label. */}
					<label style="display:flex;align-items:center;gap:8px">
						<span>{_("Target")}:</span>
						{target}
					</label>
					<div style="display:flex;gap:8px;flex-wrap:wrap">
						{plan}
						{apply}
						{reconcile}
						{retry}
					</div>
				</div>
			</div>
		);

		const globalServicesContainer = <div style="margin-bottom:16px" />;

		type TabId = "overview" | "telemetry";
		let activeTab: TabId = "overview";
		const tabItems = new Map<TabId, HTMLElement>();
		const tabs: readonly TabItem<TabId>[] = [
			{ id: "overview", label: _("Overview & Sub-gateways") },
			{ id: "telemetry", label: _("Advanced Telemetry & Rules") },
		];

		const overviewPane = <div id="tab-overview" />;
		const telemetryPane = <div id="tab-telemetry" hidden />;

		const switchTab = (id: TabId): void => {
			activeTab = id;
			for (const [tId, li] of tabItems) {
				li.className = tId === id ? "cbi-tab" : "cbi-tab-disabled";
			}
			overviewPane.hidden = id !== "overview";
			telemetryPane.hidden = id !== "telemetry";
		};

		const tabMenu = createTabMenu(tabs, activeTab, switchTab, tabItems, "margin-top:10px;margin-bottom:14px");

		overviewPane.replaceChildren(heading, globalServicesContainer, error, manual, result, content);
		telemetryPane.replaceChildren(mqttBridgePanel, acsBridgePanel, smartlinkPanel, managementPanel);

		const root = (
			<div class="cbi-map fttr-view fttr-sync">
				<ViewStyle styles={[tokensCss, badgeCss, alertBannerCss, syncCss]} />
				<PageHeader title={_("FTTR synchronization")} />
				{tabMenu}
				{overviewPane}
				{telemetryPane}
			</div>
		);

		function update(status: SyncStatus): void {
			current = status;
			heading.replaceChildren(
				<div
					data-provisioning-summary="true"
					style="display:flex;align-items:center;flex-wrap:wrap;gap:0.75em;margin-top:.25em;margin-bottom:1.2em;font-size:92%"
				>
					<span>
						<strong style="margin-right:.4em">{_("Provisioning")}:</strong>
						<span class={`fttr-badge ${status.enabled ? "fttr-badge-success" : "fttr-badge-neutral"}`}>
							{status.enabled ? _("Enabled") : _("Disabled")}
						</span>
					</span>
					<span>
						<span style="color:var(--fttr-muted);margin-right:.3em">{_("Mode")}:</span>
						<span class="fttr-badge fttr-badge-info">{text(status.mode)}</span>
					</span>
					<span>
						<span style="color:var(--fttr-muted);margin-right:.3em">{_("Revision")}:</span>
						<code>{text(status.revision)}</code>
					</span>
					{status.config_load ? (
						<span>
							{status.config_load.state === "waiting"
								? _("Saved; waiting to load automatically")
								: _("Configuration loaded; device synchronization is tracked below")}
							{status.config_load.state === "waiting" ? (
								<span>
									{" "}
									<code>{status.config_load.requested_revision}</code>
									{status.config_load.blocking_operations.map((op) => (
										<span style="margin-left:.5em">
											{`${op.device} #${op.operation_id}: ${text(op.state)} (${formatAge(Math.max(0, Date.now() / 1000 - op.started_at))})`}
										</span>
									))}
									{status.config_load.reset_pending ? _("Waiting for device reset recovery") : null}
								</span>
							) : null}
						</span>
					) : null}
					{(status.triggers ?? []).length ? (
						<span>
							<span style="color:var(--fttr-muted);margin-right:.3em">{_("Triggers")}:</span>
							<code>{(status.triggers ?? []).join(", ")}</code>
						</span>
					) : null}
					{status.interval_minutes ? (
						<span>
							<span style="color:var(--fttr-muted);margin-right:.3em">{_("Interval (minutes)")}:</span>
							<span>{status.interval_minutes}</span>
						</span>
					) : null}
				</div>,
			);
			globalServicesContainer.replaceChildren(renderGlobalServicesGrid(status));

			const messages = [
				status.error,
				status.config_error,
				"error" in committed
					? _("Committed configuration is invalid: %s").format(committed.error)
					: committed.revision &&
							committed.revision !== status.revision &&
							!(
								status.config_load?.state === "waiting" &&
								status.config_load.requested_revision === committed.revision
							)
						? _(
								"Committed configuration has not been requested for loading. Apply the configuration to load it.",
							)
						: "",
			].filter(Boolean);
			error.hidden = !messages.length;
			error.textContent = messages.join(" — ");

			const businessDevices = status.devices.filter((d) => d.provisioning.status === "enabled");
			const groups = new Map<string, string>();
			for (const { assignment } of businessDevices) {
				if (assignment)
					groups.set(`group:${assignment.group_id}`, assignment.group_name ?? assignment.group_id);
			}
			const options = new Map([
				["all", _("All devices")],
				...groups,
				...businessDevices.map((d): [string, string] => [d.device, d.name ?? d.device]),
			]);
			const rendered = Array.from(target.options);
			if (
				rendered.length !== options.size ||
				Array.from(options).some(
					([value, label], index) => rendered[index]?.value !== value || rendered[index]?.text !== label,
				)
			) {
				const selected = target.value;
				target.replaceChildren(
					...Array.from(options, ([value, label]) => <option value={value}>{label}</option>),
				);
				target.value = options.has(selected) ? selected : "all";
			}

			manual.hidden = status.mode !== "manual" || !L.hasViewPermission();
			const active = businessDevices.some(
				(d) =>
					matchesSyncTarget(d, target.value) &&
					d.provisioning.status === "enabled" &&
					d.provisioning.execution.active != null,
			);
			plan.disabled =
				busy ||
				active ||
				status.config_load?.state === "waiting" ||
				"error" in committed ||
				(!!committed.revision && committed.revision !== status.revision) ||
				!businessDevices.length;
			apply.disabled = plan.disabled || !status.enabled;

			const mb = status.mqtt_bridge;
			mqttBridgePanel.hidden = !mb;
			if (mb) {
				const rawRulesOpen = Boolean(mqttBridgeContent.querySelector("details[open]"));
				mqttBridgeContent.replaceChildren(mqttBridgeGlobalCard(mb, status.devices, rawRulesOpen));
			}

			const ab = status.acs_bridge;
			acsBridgePanel.hidden = !ab;
			if (ab) {
				const rawRulesOpen = Boolean(acsBridgeContent.querySelector("details[open]"));
				acsBridgeContent.replaceChildren(acsBridgeGlobalCard(ab, status.devices, rawRulesOpen));
			}

			const sl = status.smartlink;
			smartlinkPanel.hidden = !sl;
			if (sl) {
				smartlinkContent.replaceChildren(smartlinkGlobalCard(sl));
			}

			const host = status.management_network;
			managementPlan.disabled =
				busy ||
				status.config_load?.state === "waiting" ||
				!!host?.inflight ||
				"error" in committed ||
				!L.hasViewPermission();
			managementApply.disabled = managementPlan.disabled;

			const configuration = host.desired ?? host.applied;
			const planChanges = host?.plan ?? [];
			const isSync =
				Boolean(host?.applied_version) &&
				Boolean(host?.desired_version) &&
				host?.applied_version === host?.desired_version;

			managementContent.replaceChildren(
				<div>
					<div class="fttr-section-header">
						<h3>{_("Isolated TR069 management network")}</h3>
						<div class="fttr-section-header-badges">
							{host?.state ? enumBadge(NETWORK_PHASE_SPECS, host.state) : null}
							{host?.desired_version || host?.applied_version ? (
								isSync ? (
									<span class="fttr-badge fttr-badge-success">{_("Synchronized")}</span>
								) : (
									<span class="fttr-badge fttr-badge-warning">{_("Pending apply")}</span>
								)
							) : null}
						</div>
					</div>

					<div class="fttr-metric-grid">
						{isSync ? (
							<MetricItem label={_("Configuration version")}>
								<code>{text(host?.applied_version)}</code>
							</MetricItem>
						) : (
							<>
								<MetricItem label={_("Desired version")}>
									<code>{text(host?.desired_version)}</code>
								</MetricItem>
								<MetricItem label={_("Applied version")}>
									<code>{text(host?.applied_version)}</code>
								</MetricItem>
							</>
						)}
						<MetricItem label={_("Management interface")}>
							<code>{configuration ? "br-tr069" : "—"}</code>
						</MetricItem>
						<MetricItem label={_("Management VLAN")}>
							<span>
								VLAN {text(configuration?.vlan.join(", "))} (Prio {text(configuration?.priority)})
							</span>
						</MetricItem>
						<MetricItem label={_("Service IP / Netmask")}>
							<code>{text(configuration?.address)}</code>
						</MetricItem>
						<MetricItem label={_("DHCP service")}>
							{configuration === null ? (
								"—"
							) : configuration.dhcp_enabled ? (
								<span class="fttr-badge fttr-badge-success">{_("Enabled")}</span>
							) : (
								<span class="fttr-badge fttr-badge-neutral">{_("Disabled")}</span>
							)}
						</MetricItem>
						<MetricItem label={_("ACS URL")}>
							<code>{text(configuration?.acs_url)}</code>
						</MetricItem>
						<MetricItem label={_("Mode")}>
							<span>{text(configuration?.mode)}</span>
						</MetricItem>
						<MetricItem label={_("Management DNS desired / applied")}>
							<span>
								{[host?.desired?.dns_redirect, host?.applied?.dns_redirect]
									.map((dns) =>
										dns?.enabled
											? _("%d rules; DHCP DNS %s").format(
													dns.rule_count,
													dns.advertise_dns ? _("enabled") : _("disabled"),
												)
											: _("Inactive or not reported"),
									)
									.join(" / ")}
							</span>
						</MetricItem>
						{host?.next_retry_at ? (
							<MetricItem label={_("Next retry")}>
								<span>{date(host.next_retry_at)}</span>
							</MetricItem>
						) : null}
					</div>

					<p class="fttr-note">
						{_(
							"Configuration status only; clients may need to renew DHCP leases. Verify DNS and CWMP separately.",
						)}{" "}
						{_(
							"Saving in manual mode does not create interfaces, change firewall rules or configure child devices. Apply explicitly to authorize the current management configuration.",
						)}
					</p>

					{planChanges.length ? (
						<div style="margin-top:10px">
							<h5 style="margin-bottom:4px;font-size:90%">{_("Pending configuration changes")}</h5>
							<div class="table-wrapper">
								<table class="table" style="font-size:85%">
									<thead>
										<tr>
											<th>{_("Operation")}</th>
											<th>{_("Configuration item")}</th>
											<th>{_("Reason / desired changes")}</th>
										</tr>
									</thead>
									<tbody>
										{planChanges.map((p) => (
											<tr>
												<td>
													<span class="fttr-badge fttr-badge-info">{p.operation}</span>
												</td>
												<td>
													<code>{p.key}</code>
												</td>
												<td>
													<code>{(p.value ?? []).join(", ")}</code>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</div>
					) : null}

					{host?.error ? <AlertBanner tone="warning" compact message={host.error} /> : null}

					<details style="margin-top:10px">
						<summary style="cursor:pointer;user-select:none;font-size:85%;color:var(--fttr-muted)">
							{_("Advanced diagnostics / Raw configuration (JSON)")}
						</summary>
						<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:80%;max-height:200px;overflow-y:auto;background:var(--fttr-inset);padding:8px;border-radius:4px">
							{JSON.stringify(
								{ desired: host?.desired, applied: host?.applied, plan: host?.plan ?? [] },
								null,
								2,
							)}
						</pre>
					</details>
				</div>,
			);

			content.replaceChildren(OverviewDevicesTable(status.devices, openModalForDevice, applyDevice, busy));
		}

		update(initial);
		return root;
	},
});

export default main;
