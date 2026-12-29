// SPDX-License-Identifier: Apache-2.0
import type {
	MeasurementEvidence,
	TopologyClient,
	TopologyLink,
	TopologyNode,
	TopologyReply,
	TopologySource,
} from "../../api/generated/types";
import {
	getBusinessBadgeSpec,
	getCwmpBadgeSpec,
	getRegistrationBadgeSpec,
	getWifiSyncBadgeSpec,
} from "../components/badge";
import { formatOffload, formatUptime, hasOffloadData, isSubGatewayRxHigh } from "../components/formatters";
import { TOPOLOGY_ICONS, type TopologyIconName } from "./icons";
import { addressSummary, clientKey, filterClients, linkFor, measurementAge, type Selection } from "./model";
import { type ClientState, MAX_CLIENTS_PER_NODE, type TopologyStore } from "./store";

export type Tone = "success" | "warning" | "info" | "neutral" | "danger";

export function badge(label: string, tone: string = "neutral", title?: string): HTMLElement {
	return (
		<span class={`topo-chip topo-${tone}`} title={title}>
			{label}
		</span>
	);
}

export function num(value: number | null | undefined, unit = "", digits = 1): string {
	return value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(digits)}${unit ? ` ${unit}` : ""}`;
}

export function relationText(client: TopologyClient): string {
	return client.relation === "associated_with"
		? _("Wireless association")
		: client.relation === "learned_behind"
			? _("Learned behind gateway")
			: _("Logical PON link");
}

function observationText(client: TopologyClient, status: "current" | "missing" | "previous"): string {
	if (status === "missing") return _("Not observed in this snapshot");
	if (status === "previous") return _("Previous observation");
	return client.relation === "associated_with" ? _("Wi-Fi associated") : _("Learned from bridge table");
}

function observationTime(seconds: number): string {
	return new Date(seconds * 1000).toLocaleString();
}

export function queryError(error: string): string {
	if (error === "snapshot_expired") return _("Snapshot expired. Refresh the topology to continue.");
	if (error === "node_not_found") return _("This node is no longer in the snapshot.");
	if (error === "invalid_cursor") return _("The continuation is no longer valid. Refresh the topology.");
	if (error === "snapshot_mismatch") return _("The response belongs to another snapshot. Refresh the topology.");
	return error;
}

export function nodeTone(node: TopologyNode, snapshot: TopologyReply): Tone {
	if (snapshot.issues.some((issue) => issue.node_id === node.id)) return "danger";
	const detail = node.detail;
	if (detail.kind === "controller") return detail.fpga_status.toLowerCase() === "ready" ? "info" : "warning";
	if (detail.registration === null) return "neutral";
	if (detail.business?.phase === "rebooting") return "info";
	if (detail.registration !== "o5_operation" || detail.business?.error) return "warning";
	return detail.business?.phase === "verified" ? "success" : "info";
}

export function nodeState(node: TopologyNode): string {
	if (node.detail.kind === "controller") return _("Controller");
	if (node.detail.registration === null) return _("Binding only");
	return getRegistrationBadgeSpec(node.detail.registration, node.detail.business?.phase).label;
}

function nodeStateTitle(node: TopologyNode): string | undefined {
	if (node.detail.kind === "controller") return node.detail.fpga_status;
	const parts = [node.detail.registration ?? "binding_only"];
	if (node.detail.business?.phase !== "offline" && node.detail.business?.error)
		parts.push(node.detail.business.error);
	if (node.detail.binding.pending_restart) parts.push("pending_restart");
	return parts.join(" · ");
}

function bindingLabel(node: TopologyNode): string {
	if (node.detail.kind !== "onu") return "";
	const b = node.detail.binding;
	const active = b.active_onu_id == null ? "—" : String(b.active_onu_id);
	const desired = b.desired_onu_id == null ? "—" : String(b.desired_onu_id);
	return b.state === "none"
		? _("Not pinned")
		: b.state === "effective"
			? `${_("Pinned ONU ID")} ${active}`
			: `${_("ONU ID")} ${active} → ${desired} · ${_("Pending restart")}`;
}

function svgIcon(name: TopologyIconName, className = "topo-inline-icon"): HTMLElement {
	const icon = <span class={className} aria-hidden="true" />;
	icon.innerHTML = TOPOLOGY_ICONS[name];
	return icon;
}

function copyText(value: string): Promise<boolean> {
	if (navigator.clipboard?.writeText) {
		return navigator.clipboard
			.writeText(value)
			.then(() => true)
			.catch(() => fallbackCopy(value));
	}
	return Promise.resolve(fallbackCopy(value));
}

function fallbackCopy(value: string): boolean {
	try {
		const area = (<textarea readOnly style="position:fixed;left:-9999px;opacity:0" />) as HTMLTextAreaElement;
		area.value = value;
		document.body.appendChild(area);
		area.select();
		const ok = document.execCommand("copy");
		area.remove();
		return ok;
	} catch {
		return false;
	}
}

function copyableValue(value: string | null | undefined, mono = true): HTMLElement {
	if (value == null || value === "") {
		return <span class="topo-muted">—</span>;
	}
	let resetTimer = 0;
	const button = (
		<button
			type="button"
			class="topo-copy-btn"
			title={value}
			aria-label={value}
			onclick={(event: Event) => {
				event.stopPropagation();
				void copyText(value).then((ok) => {
					if (!ok) return;
					button.classList.add("is-copied");
					button.title = _("Copied to clipboard");
					button.replaceChildren(svgIcon("check"));
					clearTimeout(resetTimer);
					resetTimer = window.setTimeout(() => {
						button.classList.remove("is-copied");
						button.title = value;
						button.replaceChildren(svgIcon("copy"));
					}, 1500);
				});
			}}
		>
			{svgIcon("copy")}
		</button>
	) as HTMLButtonElement;
	return (
		<span class="topo-copy-wrap">
			<span class={mono ? "topo-mono" : undefined}>{value}</span>
			{button}
		</span>
	);
}

function expandableSummary(label: string, extra?: unknown): HTMLElement {
	return (
		<summary>
			{svgIcon("chevronRight", "topo-chevron")}
			<span>{label}</span>
			{extra ? <span class="topo-summary-extra">{extra}</span> : null}
		</summary>
	);
}

export function nodeCard(
	node: TopologyNode,
	snapshot: TopologyReply,
	overflowFooter?: HTMLElement | null,
): HTMLElement {
	const detail = node.detail;
	const link = linkFor(snapshot, node.id);
	const address = addressSummary(node).primary;
	const highRx = detail.kind === "onu" && isSubGatewayRxHigh(link?.onu_rx_power_dbm);
	const tone = nodeTone(node, snapshot);
	return (
		<div class="topo-card-body">
			<div class="topo-card-main">
				<div class="topo-card-head">
					{svgIcon(detail.kind === "controller" ? "controller" : "onu", "topo-device-icon")}
					<div class="topo-card-title">
						<strong title={node.label}>{node.label}</strong>
						<small class="topo-mono">
							{detail.kind === "controller"
								? (address ?? _("Address unavailable"))
								: `${_("ONU")} ${detail.onu_id ?? "—"}${link?.data_interface ? ` · ${link.data_interface}` : ""}`}
						</small>
					</div>
					{detail.kind === "controller"
						? badge(
								detail.fpga_status.toLowerCase() === "ready" ? _("Ready") : detail.fpga_status,
								detail.fpga_status.toLowerCase() === "ready" ? "success" : "warning",
								detail.fpga_status,
							)
						: badge(nodeState(node), tone, nodeStateTitle(node))}
				</div>
				{detail.kind === "onu" ? (
					<div class="topo-card-address topo-mono" title={address ?? detail.serial_number ?? undefined}>
						{address ?? detail.serial_number ?? _("Address unavailable")}
					</div>
				) : null}
				{detail.kind === "controller" ? (
					<>
						<div class="topo-card-metric">
							<span class="topo-metric-label">{_("Module Tx")}</span>
							<strong class="topo-mono">{num(detail.optical.tx_power_dbm, "dBm", 2)}</strong>
						</div>
						<div class="topo-card-foot">
							<span title={_("Shared downstream capacity")}>{_("Nominal PON capacity")}</span>
							<span class="topo-mono">{num(detail.optical.nominal_downlink_gbps, "Gbps", 3)}</span>
						</div>
					</>
				) : (
					<>
						<div class="topo-card-metric">
							<span class="topo-metric-label">{_("ONU Rx")}</span>
							<strong class={`topo-mono ${highRx ? "is-alert" : ""}`}>
								{num(link?.onu_rx_power_dbm, "dBm", 2)}
							</strong>
							<span class="topo-card-state-sub">
								{detail.business ? getBusinessBadgeSpec(detail.business).label : bindingLabel(node)}
							</span>
						</div>
						<div class="topo-card-foot">
							<span>{detail.model ?? detail.vendor}</span>
							<span>
								{link?.carrier === true
									? _("Carrier up")
									: link?.carrier === false
										? _("Carrier down")
										: "—"}
							</span>
						</div>
					</>
				)}
			</div>
			{overflowFooter ?? null}
		</div>
	);
}

export function clientCard(client: TopologyClient): HTMLElement {
	const title = client.hostname ?? client.mac;
	const monoSub = client.addresses[0] ?? (client.hostname ? client.mac : null);
	const sub = monoSub ?? relationText(client);
	return (
		<div class="topo-client-content" title={`${title} · ${relationText(client)}`}>
			{svgIcon(
				client.relation === "associated_with" ? "wifiClient" : "observedClient",
				"topo-device-icon is-client",
			)}
			<div class="topo-card-title">
				<strong>{title}</strong>
				<small class={monoSub ? "topo-mono" : undefined}>{sub}</small>
			</div>
		</div>
	);
}

function row(label: string, value: unknown): HTMLElement {
	return (
		<div class="topo-detail-row">
			<dt>{label}</dt>
			<dd>{value instanceof Node ? value : value == null || value === "" ? "—" : String(value)}</dd>
		</div>
	);
}

function section(title: string, children: unknown, className = ""): HTMLElement {
	return (
		<section class={`topo-detail-section ${className}`.trim()}>
			<h4>{title}</h4>
			{children}
		</section>
	);
}

function specBadge(spec: { label: string; tone: string; title?: string }): HTMLElement {
	return badge(spec.label, spec.tone, spec.title);
}

function measured(
	snapshot: TopologyReply,
	value: number | null | undefined,
	unit: string,
	evidence?: MeasurementEvidence,
	digits = 2,
	receivedAtMs?: number | null,
	alert = false,
): HTMLElement {
	const age = measurementAge(snapshot, evidence?.age_seconds, Date.now() / 1000, receivedAtMs);
	const metaParts: string[] = [];
	if (evidence?.source) metaParts.push(evidence.source);
	if (age != null) metaParts.push(`${num(age, "s", 0)} ${_("ago")}`);
	if (evidence?.reason) metaParts.push(evidence.reason);
	return (
		<span class="topo-measure" title={evidence?.reason ?? undefined}>
			<span class={`topo-measure-value topo-mono ${alert ? "is-alert" : ""}`}>{num(value, unit, digits)}</span>
			{metaParts.length ? <small class="topo-measure-meta">{metaParts.join(" · ")}</small> : null}
		</span>
	);
}

function opticalDetails(
	n: TopologyNode,
	snapshot: TopologyReply,
	link?: TopologyLink,
	receivedAtMs?: number | null,
): HTMLElement | null {
	if (n.detail.kind === "controller") {
		const o = n.detail.optical;
		return section(
			_("Optical module diagnostics"),
			<dl>
				{row(_("Module"), copyableValue(o.model, true))}
				{row(
					_("Transmit power"),
					measured(snapshot, o.tx_power_dbm, "dBm", o.measurements.tx_power_dbm, 2, receivedAtMs),
				)}
				{row(
					_("Laser bias current"),
					measured(
						snapshot,
						o.laser_bias_current_ma,
						"mA",
						o.measurements.laser_bias_current_ma,
						2,
						receivedAtMs,
					),
				)}
				{row(
					_("Temperature"),
					measured(
						snapshot,
						o.temperature_celsius,
						"°C",
						o.measurements.temperature_celsius,
						2,
						receivedAtMs,
					),
				)}
				{row(
					_("Supply voltage"),
					measured(snapshot, o.vcc_voltage, "V", o.measurements.vcc_voltage, 4, receivedAtMs),
				)}
				{row(_("Transmitter"), o.tx_enabled == null ? null : o.tx_enabled ? _("Enabled") : _("Disabled"))}
				{row(
					_("Tx / Rx wavelength"),
					<span class="topo-mono">{`${o.wavelength_tx_nm} / ${o.wavelength_rx_nm} nm`}</span>,
				)}
				{row(
					_("Nominal downstream / upstream"),
					<span class="topo-mono">{`${num(o.nominal_downlink_gbps, "", 3)} / ${num(o.nominal_uplink_gbps, "", 3)} Gbps`}</span>,
				)}
				<p class="topo-note">{_("Shared nominal PON capacity, not per-device negotiated speed.")}</p>
			</dl>,
		);
	}
	if (!link || n.detail.registration === null) return null;
	const highRx = isSubGatewayRxHigh(link.onu_rx_power_dbm);
	return section(
		_("ONU optical diagnostics"),
		<dl>
			{row(
				_("Receive power (downstream)"),
				measured(
					snapshot,
					link.onu_rx_power_dbm,
					"dBm",
					link.measurements.optical_rx_power_dbm,
					2,
					receivedAtMs,
					highRx,
				),
			)}
			{row(
				_("Transmit power (upstream)"),
				measured(
					snapshot,
					link.onu_tx_power_dbm,
					"dBm",
					link.measurements.optical_tx_power_dbm,
					2,
					receivedAtMs,
				),
			)}
			{row(
				_("Equalization delay"),
				measured(
					snapshot,
					link.equalization_delay_bits,
					"bits",
					link.measurements.equalization_delay_bits,
					0,
					receivedAtMs,
				),
			)}
			{row(_("PON mode"), <span class="topo-mono">{n.detail.pon_mode ?? "—"}</span>)}
			{row(
				_("Upstream PHY rate"),
				<span class="topo-mono">
					{n.detail.upstream_phy_rate_gbps == null
						? "—"
						: `${n.detail.upstream_phy_rate_gbps.toFixed(3)} Gbps`}
				</span>,
			)}
		</dl>,
	);
}

const hexEntity = (value: number): string => `0x${value.toString(16).padStart(4, "0")}`;

function networkDetails(
	node: TopologyNode,
	snapshot: TopologyReply,
	link?: TopologyLink,
	receivedAtMs?: number | null,
): HTMLElement {
	if (node.detail.kind === "controller") {
		const d = node.detail;
		return section(
			_("Interfaces and uplinks"),
			<div>
				{d.uplinks.length ? (
					d.uplinks.map((u) => (
						<div class="topo-inset">
							<div class="topo-inset-head">
								<strong class="topo-mono">
									{u.interface} · {u.protocol ?? "—"}
								</strong>
								{badge(u.up ? _("Interface up") : _("Interface down"), u.up ? "success" : "neutral")}
							</div>
							<p class="topo-mono">{u.addresses.join(", ") || "—"}</p>
						</div>
					))
				) : (
					<p class="topo-note">{_("No default-route uplink reported.")}</p>
				)}
				<details class="topo-disclosure">
					{expandableSummary(_("Local interfaces"), `${d.interfaces.length}`)}
					<div class="topo-disclosure-body">
						{d.interfaces.map((i) => (
							<div class="topo-inset">
								<div class="topo-inset-head">
									<strong class="topo-mono">{i.name}</strong>
									{i.carrier != null
										? badge(i.carrier ? _("Up") : _("Down"), i.carrier ? "success" : "neutral")
										: null}
								</div>
								<dl>
									{row(_("MAC"), copyableValue(i.mac, true))}
									{row(
										_("Addresses"),
										<span class="topo-mono">{i.addresses.join(", ") || "—"}</span>,
									)}
									{i.speed_mbps != null
										? row(
												_("Physical link speed"),
												<span class="topo-mono">{num(i.speed_mbps, "Mbps", 0)}</span>,
											)
										: null}
									{i.duplex ? row(_("Duplex"), i.duplex) : null}
									{i.bridge_members.length
										? row(
												_("Bridge members"),
												<span class="topo-mono">{i.bridge_members.join(", ")}</span>,
											)
										: null}
								</dl>
							</div>
						))}
					</div>
				</details>
				<p class="topo-note">{_("A default route does not prove Internet reachability.")}</p>
			</div>,
		);
	}
	const path = link?.data_path;
	const inventory = path?.onu_inventory;
	return section(
		_("Logical link and traffic"),
		<>
			<dl>
				{row(_("Data interface"), <span class="topo-mono">{link?.data_interface ?? "—"}</span>)}
				{row(_("Carrier"), link?.carrier == null ? null : link.carrier ? _("Up") : _("Down"))}
				{node.detail.binding.state !== "none" ? row(_("Fixed binding"), bindingLabel(node)) : null}
				{path ? (
					<>
						{row(
							_("From ONU (controller RX)"),
							measured(
								snapshot,
								path.current_rx_kbps,
								"kbps",
								path.measurements.current_rx_kbps,
								1,
								receivedAtMs,
							),
						)}
						{row(
							_("To ONU (controller TX)"),
							measured(
								snapshot,
								path.current_tx_kbps,
								"kbps",
								path.measurements.current_tx_kbps,
								1,
								receivedAtMs,
							),
						)}
						{row(
							_("Received bytes"),
							<span class="topo-mono">{path.rx_bytes?.toLocaleString() ?? "—"}</span>,
						)}
						{row(
							_("Transmitted bytes"),
							<span class="topo-mono">{path.tx_bytes?.toLocaleString() ?? "—"}</span>,
						)}
						{hasOffloadData(path.offload) ? row(_("Offload"), formatOffload(path.offload)) : null}
					</>
				) : null}
			</dl>
			{inventory ? (
				<details class="topo-disclosure">
					{expandableSummary(_("Actual OMCI GEM / VLAN inventory"), `${inventory.age_seconds} s`)}
					<div class="topo-disclosure-body">
						<h5 class="topo-subheading">{_("GEM ports")}</h5>
						{inventory.gem_ports.length ? (
							<div class="table-wrapper">
								<table class="table">
									<thead>
										<tr>
											<th>{_("Entity")}</th>
											<th>{_("Port ID")}</th>
										</tr>
									</thead>
									<tbody>
										{inventory.gem_ports.map((gem) => (
											<tr>
												<td class="topo-mono">{hexEntity(gem.entity_id)}</td>
												<td class="topo-mono">{gem.port_id ?? "—"}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						) : (
							<p class="topo-note">{_("No GEM ports reported.")}</p>
						)}
						<h5 class="topo-subheading">{_("VLAN filters")}</h5>
						{inventory.vlan_filters.length ? (
							<div class="table-wrapper">
								<table class="table">
									<thead>
										<tr>
											<th>{_("Entity")}</th>
											<th>{_("Forward operation")}</th>
											<th>{_("Entries")}</th>
											<th>{_("Filter list")}</th>
										</tr>
									</thead>
									<tbody>
										{inventory.vlan_filters.map((filter) => (
											<tr>
												<td class="topo-mono">{hexEntity(filter.entity_id)}</td>
												<td>{filter.forward_operation ?? "—"}</td>
												<td class="topo-mono">{filter.number_of_entries ?? "—"}</td>
												<td>
													<code class="topo-mono">{filter.filter_list_hex ?? "—"}</code>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						) : (
							<p class="topo-note">{_("No VLAN filters reported.")}</p>
						)}
						<h5 class="topo-subheading">{_("VLAN operations")}</h5>
						{inventory.vlan_operations.length ? (
							<div class="table-wrapper">
								<table class="table">
									<thead>
										<tr>
											<th>{_("Entity")}</th>
											<th>{_("Received frame rules")}</th>
											<th>{_("Read error")}</th>
										</tr>
									</thead>
									<tbody>
										{inventory.vlan_operations.map((operation) => (
											<tr>
												<td class="topo-mono">{hexEntity(operation.entity_id)}</td>
												<td>
													<code class="topo-mono">
														{operation.received_frame_rules_hex?.join(" ") ?? "—"}
													</code>
												</td>
												<td>{operation.error ?? "—"}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						) : (
							<p class="topo-note">{_("No VLAN operations reported.")}</p>
						)}
					</div>
				</details>
			) : null}
			<p class="topo-note">
				{_(
					"Logical interface, not a physical splitter port. Counters do not prove current end-to-end connectivity.",
				)}
			</p>
		</>,
	);
}

function nodeDetails(node: TopologyNode, snapshot: TopologyReply, receivedAtMs?: number | null): HTMLElement[] {
	const d = node.detail;
	const hl = d.kind === "onu" ? d.extensions.hl202 : null;
	const link = linkFor(snapshot, node.id);
	const addresses = addressSummary(node);
	const identity = section(
		_("Device identity"),
		<>
			<dl>
				{row(_("Device type"), d.kind === "controller" ? _("Main gateway") : _("Optical sub-gateway"))}
				{row(_("Model"), d.model)}
				{row(_("Firmware"), <span class="topo-mono">{d.firmware_version ?? "—"}</span>)}
				{row(
					_("Addresses"),
					<div class="topo-address-cell">
						{copyableValue(addresses.primary, true)}
						{addresses.others.length ? (
							<details class="topo-address-more">
								<summary title={_("More addresses")}>
									{svgIcon("chevronRight", "topo-chevron")}
									<span>{`+${addresses.others.length}`}</span>
								</summary>
								<div class="topo-address-list">
									{addresses.others.map((addr) => (
										<div class="topo-address-item">{copyableValue(addr, true)}</div>
									))}
								</div>
							</details>
						) : null}
					</div>,
				)}
				{d.kind === "onu" ? (
					<>
						{row(_("ONU ID"), <span class="topo-mono">{d.onu_id ?? "—"}</span>)}
						{hl?.mac ? row(_("Reported MAC"), copyableValue(hl.mac, true)) : null}
					</>
				) : null}
				{row(_("Uptime"), <span class="topo-mono">{formatUptime(d.uptime_seconds)}</span>)}
			</dl>
			{d.kind === "onu" ? (
				<details class="topo-disclosure">
					{expandableSummary(_("More identity information"))}
					<dl class="topo-disclosure-body">
						{row(_("Vendor"), d.vendor)}
						{row(_("Optical serial"), copyableValue(d.serial_number, true))}
						{row(_("Hardware"), d.hardware_version)}
						{row(_("Identity current"), d.identity_current ? _("Yes") : _("No"))}
						{d.identity_age_seconds != null
							? row(
									_("Identity age"),
									<span class="topo-mono">{num(d.identity_age_seconds, "s", 0)}</span>,
								)
							: null}
					</dl>
				</details>
			) : null}
		</>,
	);
	const status = section(
		_("Independent device states"),
		<dl>
			{d.kind === "controller" ? (
				row(
					_("Controller status"),
					d.fpga_status === "ready"
						? badge(_("Ready"), "success", d.fpga_status)
						: badge(d.fpga_status, "warning"),
				)
			) : (
				<>
					{row(
						_("Registration"),
						d.registration
							? specBadge(getRegistrationBadgeSpec(d.registration, d.business?.phase))
							: badge(_("Binding only")),
					)}
					{row(_("Business"), specBadge(getBusinessBadgeSpec(d.business)))}
					{row(_("CWMP"), specBadge(getCwmpBadgeSpec(d.management ?? undefined)))}
					{row(_("Wi-Fi sync"), d.wifi_sync ? specBadge(getWifiSyncBadgeSpec(d.wifi_sync)) : null)}
					{d.binding.pending_restart ? row(_("Binding"), badge(_("Pending restart"), "warning")) : null}
				</>
			)}
		</dl>,
	);
	const result = [identity, status];
	const optical = opticalDetails(node, snapshot, link, receivedAtMs);
	if (optical) result.push(optical);
	result.push(networkDetails(node, snapshot, link, receivedAtMs));
	if (d.kind === "onu") {
		if (hl)
			result.push(
				section(
					_("HL202 report extension"),
					<details class="topo-disclosure">
						{expandableSummary(
							`${_("Report revision")}: ${hl.report_revision ?? "—"}`,
							`${num(hl.age_seconds, "s", 0)}`,
						)}
						<dl class="topo-disclosure-body">
							{row(_("Report age"), <span class="topo-mono">{num(hl.age_seconds, "s", 0)}</span>)}
							{row(_("Reported IP"), copyableValue(hl.ip, true))}
							{row(_("Bridge IP"), copyableValue(hl.bridge_ip, true))}
							{row(
								_("Connection type (raw)"),
								<span class="topo-mono">{hl.connection_type_raw ?? "—"}</span>,
							)}
							{row(_("CPU usage (raw)"), <span class="topo-mono">{hl.cpu_usage_raw ?? "—"}</span>)}
							{row(_("Memory usage (raw)"), <span class="topo-mono">{hl.memory_usage_raw ?? "—"}</span>)}
							{row(
								_("Reported uptime"),
								<span class="topo-mono">{formatUptime(hl.uptime_seconds)}</span>,
							)}
						</dl>
					</details>,
				),
			);
		if (d.services.length || d.ssids.length || d.provisioning)
			result.push(
				section(
					_("Provisioning and synchronization"),
					<>
						{[...d.services, ...d.ssids].map((item) => (
							<div class="topo-inset">
								<div class="topo-inset-head">
									<strong>{item.name ?? item.id}</strong>
									{badge(
										item.state,
										item.state === "verified" || item.state === "ok" ? "success" : "neutral",
									)}
								</div>
								<p class="topo-muted">{item.service_type}</p>
								{item.reason ? <p class="topo-note">{item.reason}</p> : null}
							</div>
						))}
						{d.provisioning ? (
							<details class="topo-disclosure">
								{expandableSummary(_("Provisioning details"))}
								<div class="topo-disclosure-body">
									<pre>{JSON.stringify(d.provisioning, null, 2)}</pre>
								</div>
							</details>
						) : null}
					</>,
				),
			);
	}
	const issues = snapshot.issues.filter((i) => i.node_id === node.id);
	if (issues.length)
		result.push(
			section(
				_("Reported issues"),
				issues.map((issue) => <p class="topo-error topo-mono">{issue.code}</p>),
				"is-alert-section",
			),
		);
	return result;
}

export function clientList(
	parent: string,
	state: ClientState | undefined,
	selected: Selection,
	onSelect: (selection: Selection) => void,
	more: () => void,
	retry: () => void,
	query: string,
	onQuery: (query: string) => void,
	store: TopologyStore,
): HTMLElement {
	const clients = state?.clients ?? [];
	const bridgeAgeing = state?.result?.sources.find((source) => source.id === "bridge.fdb")?.ageing_seconds;
	const clientKeys = new Set(clients.map((client) => clientKey(parent, client)));
	const recent = store.recentMissing(parent).filter((entry) => !clientKeys.has(clientKey(parent, entry.client)));
	const recentByKey = new Map(recent.map((entry) => [clientKey(parent, entry.client), entry]));
	const previousClients = recent.map((entry) => entry.client);
	const results = <div class="topo-client-results" />;
	function showResults(value: string) {
		const matches = filterClients(clients, value);
		const past = filterClients(previousClients, value);
		results.replaceChildren(
			...(value.trim()
				? [
						<p class="topo-note" role="status">
							{_("Matching loaded objects: %d of %d").format(
								matches.length + past.length,
								clients.length + recent.length,
							)}
						</p>,
					]
				: []),
			...[...matches, ...(value.trim() ? past : past.slice(0, 20))].map((client) => {
				const id = clientKey(parent, client);
				const observation = recentByKey.get(id) ?? store.clientObservation(parent, id);
				const status = observation ? store.observationStatus(parent, observation) : "previous";
				return (
					<button
						type="button"
						class={`topo-list-client ${selected.kind === "client" && selected.id === id ? "is-selected" : ""}`}
						data-focus-key={id}
						onclick={() => onSelect({ kind: "client", parent, id })}
					>
						<div class="topo-list-client-head">
							<strong>{client.hostname ?? client.mac}</strong>
							<span class="topo-list-status">{observationText(client, status)}</span>
						</div>
						<small class="topo-mono">{client.addresses.join(", ") || client.mac}</small>
						{observation ? (
							<span class="topo-list-time">{observationTime(observation.sampledAt)}</span>
						) : null}
					</button>
				);
			}),
		);
	}
	showResults(query);
	return section(
		_("Associated and learned objects"),
		<>
			{state?.result ? (
				<div class="topo-client-counts">
					{state.result.associated_client_count != null
						? badge(`${_("Associated")}: ${state.result.associated_client_count}`, "info")
						: null}
					{state.result.learned_host_count != null
						? badge(`${_("Learned")}: ${state.result.learned_host_count}`)
						: null}
					{bridgeAgeing != null && state.result.learned_host_count != null
						? badge(_("Bridge FDB ageing: %d s").format(bridgeAgeing), "info")
						: null}
				</div>
			) : null}
			{clients.length || recent.length || query ? (
				<input
					type="search"
					class="topo-client-search"
					aria-label={_("Filter loaded objects by name, MAC or IP")}
					placeholder={_("Filter loaded objects by name, MAC or IP")}
					data-focus-key="client-search"
					value={query}
					oninput={(event: Event) => {
						const value = (event.currentTarget as HTMLInputElement).value;
						onQuery(value);
						showResults(value);
					}}
				/>
			) : null}
			{results}
			{state?.loading && !state.clients.length && !state.result ? (
				<p class="topo-muted" role="status">
					{_("Loading objects…")}
				</p>
			) : null}
			{state?.error ? (
				<div class="topo-error-box" role="status">
					<p>{queryError(state.error)}</p>
					<button type="button" class="cbi-button" data-focus-key="retry-clients" onclick={retry}>
						{_("Retry")}
					</button>
				</div>
			) : null}
			{state && !state.loading && !state.error && !state.clients.length ? (
				<p class="topo-note">
					{state.result?.associated_client_count === 0 || state.result?.learned_host_count === 0
						? _("No objects observed in this snapshot.")
						: _("Inventory unavailable for this node.")}
				</p>
			) : null}
			{state?.result?.next_cursor && clients.length < MAX_CLIENTS_PER_NODE ? (
				<button
					type="button"
					class="cbi-button topo-more-btn"
					data-focus-key="more-clients"
					disabled={state.loading}
					onclick={more}
				>
					{_("Load more")}
				</button>
			) : null}
			<p class="topo-note">
				{_("Bridge learning shows a device behind this gateway, not direct Ethernet or Wi-Fi attachment.")}
			</p>
		</>,
	);
}

export function sourcesDetails(sources: TopologySource[]): HTMLElement {
	// `not_applicable` is a confirmed property of the platform (no local radio),
	// not a data-source fault: it counts neither toward failures nor warnings.
	const failed = sources.filter((s) => s.state !== "ok" && s.state !== "not_applicable").length;
	const notApplicable = sources.filter((s) => s.state === "not_applicable").length;
	return (
		<details class="topo-sources">
			<summary>
				{svgIcon("chevronRight", "topo-chevron")}
				<span>
					{_("Data sources")} · {failed} {_("partial / unavailable")}
					{notApplicable ? ` · ${notApplicable} ${_("not applicable")}` : ""}
				</span>
			</summary>
			<div class="topo-sources-list">
				{sources.map((source) => (
					<div class="topo-source">
						<div class="topo-source-head">
							<strong class="topo-mono">{source.id}</strong>
							{badge(
								source.state,
								source.state === "ok" || source.state === "not_applicable" ? "info" : "warning",
							)}
						</div>
						<small>
							{new Date(source.sampled_at * 1000).toLocaleTimeString()}
							{source.ageing_seconds != null
								? ` · ${_("Bridge FDB ageing: %d s").format(source.ageing_seconds)}`
								: ""}
							{source.reason ? ` · ${source.reason}` : ""}
						</small>
					</div>
				))}
			</div>
		</details>
	);
}

export function renderDetails(
	store: TopologyStore,
	selected: Selection,
	onSelect: (selection: Selection) => void,
	onQuery: string,
	onQueryChange: (query: string) => void,
	onClose?: () => void,
): HTMLElement {
	const snapshot = store.snapshot;
	if (!snapshot) return <p class="topo-empty">{_("Topology is not available yet.")}</p>;
	const parentId = selected.kind === "node" ? selected.id : selected.parent;
	const parent = snapshot.nodes.find((node) => node.id === parentId);
	if (!parent) return <p class="topo-empty">{_("The selected node is no longer present.")}</p>;
	const clientState = store.clients.get(parentId);
	const observation = selected.kind === "client" ? store.clientObservation(parentId, selected.id) : undefined;
	const client = observation?.client;
	const status = observation ? store.observationStatus(parentId, observation) : null;
	const detailState = store.details.get(parentId);
	const headerTone = selected.kind === "client" ? "info" : nodeTone(parent, snapshot);
	const headerBadge =
		selected.kind === "client"
			? badge(_("Object"), "info")
			: parent.detail.kind === "controller"
				? badge(
						parent.detail.fpga_status.toLowerCase() === "ready" ? _("Ready") : parent.detail.fpga_status,
						parent.detail.fpga_status.toLowerCase() === "ready" ? "success" : "warning",
						parent.detail.fpga_status,
					)
				: badge(nodeState(parent), nodeTone(parent, snapshot), nodeStateTitle(parent));
	return (
		<div class="topo-panel-inner">
			<div class="topo-panel-title">
				<div class="topo-panel-title-main">
					<div class="topo-panel-eyebrow">
						<span class={`topo-dot topo-${headerTone}`} aria-hidden="true" />
						<small>{selected.kind === "client" ? _("Observed object") : _("Node and link details")}</small>
					</div>
					<h3 tabIndex={-1}>
						{selected.kind === "client"
							? (client?.hostname ?? client?.mac ?? _("Loading object…"))
							: parent.label}
					</h3>
				</div>
				<div class="topo-panel-title-actions">
					{headerBadge}
					{onClose ? (
						<button
							type="button"
							class="topo-panel-close"
							title={_("Toggle details panel")}
							aria-label={_("Toggle details panel")}
							onclick={onClose}
						>
							{svgIcon("clear")}
						</button>
					) : null}
				</div>
			</div>
			{detailState?.error ? (
				<p class="topo-error" role="status">
					{queryError(detailState.error)}
				</p>
			) : null}
			{selected.kind === "client" ? (
				<>
					<button type="button" class="topo-back" onclick={() => onSelect({ kind: "node", id: parentId })}>
						← {parent.label}
					</button>
					{client && observation && status ? (
						section(
							_("Observed identity and relationship"),
							<dl>
								{row(_("Name"), client.hostname)}
								{row(_("MAC"), copyableValue(client.mac, true))}
								{row(
									_("Addresses"),
									<span class="topo-mono">{client.addresses.join(", ") || "—"}</span>,
								)}
								{row(_("Observation status"), observationText(client, status))}
								{row(
									status === "current" ? _("Sample time") : _("Last observed"),
									observationTime(observation.sampledAt),
								)}
								{row(_("Relationship"), relationText(client))}
								{row(_("Parent gateway"), parent.label)}
								{row(_("Observation interface"), <span class="topo-mono">{client.interface}</span>)}
								{client.bridge_learning
									? row(
											_("Learning bridge"),
											<span class="topo-mono">{client.bridge_learning.bridge}</span>,
										)
									: null}
								{client.bridge_learning
									? row(
											_("Learning age at sample time"),
											<span class="topo-mono">
												{num(client.bridge_learning.age_seconds, _("s"))}
											</span>,
										)
									: null}
								{client.bridge_learning?.ageing_seconds != null
									? row(
											_("Bridge FDB ageing"),
											<span class="topo-mono">
												{num(client.bridge_learning.ageing_seconds, _("s"), 0)}
											</span>,
										)
									: null}
								{client.wifi ? (
									<>
										{row(_("SSID"), client.wifi.ssid)}
										{row(
											_("Wi-Fi signal"),
											<span class="topo-mono">{num(client.wifi.signal_dbm, "dBm", 0)}</span>,
										)}
										{row(
											_("Wi-Fi frequency"),
											<span class="topo-mono">{num(client.wifi.frequency_mhz, "MHz", 0)}</span>,
										)}
										{row(
											_("AP receive link rate"),
											<span class="topo-mono">
												{num(
													client.wifi.rx_kbps == null ? null : client.wifi.rx_kbps / 1000,
													"Mbps",
												)}
											</span>,
										)}
										{row(
											_("AP transmit link rate"),
											<span class="topo-mono">
												{num(
													client.wifi.tx_kbps == null ? null : client.wifi.tx_kbps / 1000,
													"Mbps",
												)}
											</span>,
										)}
									</>
								) : null}
								{row(_("Source"), <span class="topo-mono">{client.source}</span>)}
							</dl>,
						)
					) : (
						<p class="topo-empty">
							{!clientState?.result && !clientState?.error
								? _("Loading objects for the current snapshot…")
								: _("This object was not observed in the current snapshot.")}
						</p>
					)}
				</>
			) : (
				nodeDetails(parent, snapshot, store.lastSuccess?.getTime() ?? null)
			)}
			{clientList(
				parentId,
				clientState,
				selected,
				onSelect,
				() => void store.loadClients(parentId, true),
				() => void store.loadClients(parentId, Boolean(clientState?.result?.next_cursor)),
				onQuery,
				onQueryChange,
				store,
			)}
			{sourcesDetails(clientState?.result?.sources ?? snapshot.sources)}
		</div>
	);
}
