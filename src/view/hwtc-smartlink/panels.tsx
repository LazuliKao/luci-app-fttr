// SPDX-License-Identifier: Apache-2.0

import type {
	SubGatewayAdvancedStatus,
	SubGatewayCapabilityField,
	SubGatewayEthernetPort,
	SubGatewaySmartLinkSnapshot,
	SubGatewayUdmTelemetry,
	SubGatewayWlanSlot,
} from "../../api/generated/types";
import { date, formatUptime, renderBadge, text } from "../subgateway/dom";
import { createRemoteAccessPanel, type SmartLinkTarget } from "./remote-access";
import { querySmartlink } from "./rpc";

const CAPABILITY_LABELS: Record<string, string> = {
	NewSupportedRFBand: _("Supported RF bands"),
	NewSupportedWorkingMode: _("Supported working modes"),
	NewSupportedSSIDNumber: _("Supported SSID number"),
	NewTransmitPowerSupported: _("Supported transmit power"),
	NewSupportedUplinkType: _("Supported uplink types"),
	NewSupportedUniPorts: _("Supported UNI ports"),
	NewSupportedProtocols: _("Supported protocols"),
	NewTxAntennaNumber2G4: _("TX antennas (2.4G)"),
	NewRxAntennaNumber2G4: _("RX antennas (2.4G)"),
	NewMimoCapability2G4: _("MIMO capability (2.4G)"),
	NewMIMOParameter2G4: _("MIMO parameters (2.4G)"),
	NewTxAntennaNumber5G: _("TX antennas (5G)"),
	NewRxAntennaNumber5G: _("RX antennas (5G)"),
	NewMimoCapability5G: _("MIMO capability (5G)"),
	NewMIMOParameter5G: _("MIMO parameters (5G)"),
	NewSupportedFeatures: _("Supported features"),
	NewSupportedRj11PortNum: _("RJ11 ports"),
	NewSupportediFitStats: _("iFit statistics capability"),
	NewEthLanNum: _("Ethernet LAN ports"),
	ScnCapability: _("SCN capability"),
	WifiDebugCap: _("Wi-Fi debug capability"),
	BgScanCap: _("Background scan capability"),
	NewUsbNum: _("USB ports"),
	FttrEdgeOnt: _("FTTR edge ONT"),
	SupportAutoDown: _("Auto down support"),
	SupportWlDS: _("Wireless distribution support"),
	SupportThreeModeAnt: _("Three-mode antenna support"),
	AntMode: _("Antenna mode"),
	SupportedAPLock: _("AP lock support"),
	SupportApWiFiModify: _("AP Wi-Fi modify support"),
	SupportApCfgBackup: _("AP config backup support"),
	SupportScanMultiList: _("Scan multi-list support"),
};

function formatCount(raw: string | null | undefined): string {
	if (!raw) return "—";
	if (!/^\d+$/.test(raw)) return text(raw);
	return raw.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatBytes(raw: string | null | undefined): string {
	if (!raw) return "—";
	if (!/^\d+$/.test(raw)) return text(raw);
	const value = Number(raw);
	if (!Number.isFinite(value)) return raw;
	const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
	let scaled = value;
	let unit = 0;
	while (scaled >= 1024 && unit < units.length - 1) {
		scaled /= 1024;
		unit++;
	}
	const fixed = unit === 0 ? String(Math.round(scaled)) : scaled >= 100 ? scaled.toFixed(1) : scaled.toFixed(2);
	return `${fixed} ${units[unit]}`;
}

function capabilityLabel(field: SubGatewayCapabilityField): string {
	return CAPABILITY_LABELS[field.name] ?? field.name;
}

function kvRow(label: string, value: string): HTMLElement {
	return (
		<div class="smartlink-kv-row">
			<span class="smartlink-kv-label">{label}</span>
			<span>{value}</span>
		</div>
	);
}

function chipList(items: readonly string[]): HTMLElement {
	if (items.length === 0) return <span style="color:var(--fttr-muted)">—</span>;
	return (
		<div class="smartlink-chip-list">
			{items.map((item) => (
				<code class="smartlink-chip">{text(item)}</code>
			))}
		</div>
	);
}

function warningNodes(errors: readonly string[]): HTMLElement[] {
	return errors.map((message) => <div class="alert-message warning">{text(message)}</div>);
}

function renderDeviceInfo(info: NonNullable<SubGatewaySmartLinkSnapshot["device_info"]>): HTMLElement {
	const version = info.protocol_version != null ? String(info.protocol_version) : "—";
	const syncCode = info.sync_code != null ? String(info.sync_code) : "—";
	const nonWifiSync = info.non_wifi_sync_code != null ? String(info.non_wifi_sync_code) : "—";
	const updateCert = info.update_cert_cap != null ? String(info.update_cert_cap) : "—";
	return (
		<div class="smartlink-card">
			<h4 style="margin:0 0 8px">{_("Device info (GetDeviceInfo)")}</h4>
			<div class="smartlink-grid-2">
				<div>
					{kvRow(_("Protocol version"), version)}
					{kvRow(_("Uptime"), info.uptime_seconds != null ? formatUptime(info.uptime_seconds) : "—")}
					{kvRow(_("Network sync code"), syncCode)}
				</div>
				<div>
					{kvRow(_("Non-Wi-Fi sync code"), nonWifiSync)}
					{kvRow(_("Certificate update capability"), updateCert)}
					{kvRow(_("Wi-Fi bands"), text(info.wifi_bands))}
				</div>
			</div>
			<div>
				{kvRow(_("Standard capability"), text(info.standard_capability))}
				{kvRow(_("Reported fields"), String(info.leaf_tags.length))}
			</div>
		</div>
	);
}

function renderProtocolCapability(
	capability: NonNullable<SubGatewaySmartLinkSnapshot["protocol_capability"]>,
): HTMLElement {
	return (
		<div class="smartlink-card">
			<h4 style="margin:0 0 8px">{_("Protocol capability (GetProtocolCapability)")}</h4>
			<div class="smartlink-kv-row" style="align-items:flex-start">
				<span class="smartlink-kv-label">
					{_("Supported actions")} ({capability.supported_actions.length})
				</span>
				{chipList(capability.supported_actions)}
			</div>
			<div class="smartlink-kv-row" style="align-items:flex-start;border-bottom:none">
				<span class="smartlink-kv-label">
					{_("Supported events")} ({capability.supported_events.length})
				</span>
				{chipList(capability.supported_events)}
			</div>
		</div>
	);
}

function renderAdvancedStatus(status: SubGatewayAdvancedStatus): HTMLElement {
	return (
		<div class="smartlink-card">
			<h4 style="margin:0 0 8px">{_("Advanced status (UDM)")}</h4>
			<div class="smartlink-grid-2">
				<div>
					{kvRow(_("Equipment ID"), text(status.equipment_id))}
					{kvRow(_("Main version"), text(status.main_ver))}
					{kvRow(_("AP mode"), text(status.ap_mode))}
					{kvRow(_("Alias name"), text(status.alias_name))}
				</div>
				<div>
					{kvRow(_("CPU usage"), status.cpu_occupy == null ? "—" : `${status.cpu_occupy}%`)}
					{kvRow(_("Memory usage"), status.mem_occupy == null ? "—" : `${status.mem_occupy}%`)}
					{kvRow(_("Temperature (raw)"), status.temperature == null ? "—" : String(status.temperature))}
					{kvRow(
						_("Uptime (raw ticks)"),
						status.uptime_ticks == null ? "—" : formatCount(String(status.uptime_ticks)),
					)}
				</div>
			</div>
			<div>{kvRow(_("Listen port"), text(status.listen_port))}</div>
		</div>
	);
}

function renderUdmTelemetry(telemetry: SubGatewayUdmTelemetry): HTMLElement {
	const temperature = (value: number | null) => (value == null ? "—" : `${value} (raw)`);
	const stat = (value: number | null) => (value == null ? "—" : String(value));
	return (
		<div class="smartlink-card">
			<h4 style="margin:0 0 8px">{_("UDM telemetry")}</h4>
			<div class="smartlink-grid-2">
				<div>
					{kvRow(_("SoC temperature"), temperature(telemetry.soc_temperature))}
					{kvRow(_("Optic temperature"), temperature(telemetry.optic_temperature))}
					{kvRow(_("Wi-Fi 2.4G temperature"), temperature(telemetry.wifi_2g_temperature))}
					{kvRow(_("Wi-Fi 5G temperature"), temperature(telemetry.wifi_5g_temperature))}
				</div>
				<div>
					{kvRow(
						_("UNI port status"),
						[telemetry.eth1_stat, telemetry.eth2_stat, telemetry.eth3_stat, telemetry.eth4_stat]
							.map(stat)
							.join(" / "),
					)}
					{kvRow(_("PON upstream speed (raw)"), text(telemetry.pon_up_speed))}
					{kvRow(_("PON downstream speed (raw)"), text(telemetry.pon_down_speed))}
					{kvRow(_("PON bytes sent"), formatBytes(telemetry.pon_bytes_sent))}
				</div>
			</div>
			<div>
				{kvRow(_("PON bytes received"), formatBytes(telemetry.pon_bytes_received))}
				{kvRow(_("PON packets sent"), formatCount(telemetry.pon_packets_sent))}
				{kvRow(_("PON packets received"), formatCount(telemetry.pon_packets_received))}
			</div>
		</div>
	);
}

function renderDeviceCapability(fields: readonly SubGatewayCapabilityField[]): HTMLElement {
	if (fields.length === 0) {
		return (
			<p style="font-size:85%;color:var(--fttr-muted);margin:6px 0">
				{_("No device capability fields were reported.")}
			</p>
		);
	}
	return (
		<div class="smartlink-card">
			<h4 style="margin:0 0 8px">{_("Device capability (GetDeviceCapability)")}</h4>
			<div class="smartlink-table-wrap">
				<table class="table" style="font-size:90%">
					<thead>
						<tr>
							<th>{_("Capability")}</th>
							<th>{_("Value")}</th>
						</tr>
					</thead>
					<tbody>
						{fields.map((field) => (
							<tr>
								<td title={field.name}>{text(capabilityLabel(field))}</td>
								<td>
									<strong>{text(field.value)}</strong>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}

function renderCapabilities(container: HTMLElement, snapshot: SubGatewaySmartLinkSnapshot | null): void {
	if (!snapshot) {
		container.replaceChildren(
			<p style="font-size:88%;color:var(--fttr-muted);margin:4px 0">
				{_("No live SmartLink data has been loaded. Use “Query live SmartLink data”.")}
			</p>,
		);
		return;
	}
	const nodes: HTMLElement[] = [];
	nodes.push(...warningNodes(snapshot.errors));
	if (snapshot.device_info) nodes.push(renderDeviceInfo(snapshot.device_info));
	else {
		nodes.push(
			<p style="font-size:85%;color:var(--fttr-muted);margin:6px 0">{_("Device info is unavailable.")}</p>,
		);
	}
	if (snapshot.protocol_capability) nodes.push(renderProtocolCapability(snapshot.protocol_capability));
	else {
		nodes.push(
			<p style="font-size:85%;color:var(--fttr-muted);margin:6px 0">
				{_("Protocol capability is unavailable.")}
			</p>,
		);
	}
	if (snapshot.advanced_status) nodes.push(renderAdvancedStatus(snapshot.advanced_status));
	if (snapshot.udm_telemetry) nodes.push(renderUdmTelemetry(snapshot.udm_telemetry));
	nodes.push(renderDeviceCapability(snapshot.device_capability));
	container.replaceChildren(...nodes);
}

function linkStateBadge(status: string | null): HTMLElement {
	if (!status) return renderBadge("neutral", "—");
	const normalized = status.trim().toLowerCase();
	const up = ["up", "linkup", "connected", "1", "true", "enabled"].includes(normalized);
	return renderBadge(up ? "success" : "neutral", text(status));
}

function renderEthernetRow(port: SubGatewayEthernetPort): HTMLElement {
	const enabled = port.enabled == null ? "—" : port.enabled ? _("Yes") : _("No");
	const rate = port.bit_rate != null ? String(port.bit_rate) : "—";
	const maxRate = port.max_bit_rate != null ? String(port.max_bit_rate) : "—";
	const bytesSent = port.bytes_sent ?? null;
	const bytesReceived = port.bytes_received ?? null;
	const packetsSent = port.packets_sent ?? null;
	const packetsReceived = port.packets_received ?? null;
	return (
		<tr>
			<td>
				<strong>{String(port.port_id)}</strong>
			</td>
			<td>{text(port.if_name)}</td>
			<td>{linkStateBadge(port.status)}</td>
			<td>{enabled}</td>
			<td>{text(port.duplex_mode)}</td>
			<td>{rate}</td>
			<td>{maxRate}</td>
			<td>
				<code>{text(port.mac)}</code>
			</td>
			<td title={bytesSent ?? undefined}>
				{bytesSent != null ? `${formatBytes(bytesSent)} (${formatCount(bytesSent)})` : "—"}
			</td>
			<td title={bytesReceived ?? undefined}>
				{bytesReceived != null ? `${formatBytes(bytesReceived)} (${formatCount(bytesReceived)})` : "—"}
			</td>
			<td title={packetsSent ?? undefined}>{formatCount(packetsSent)}</td>
			<td title={packetsReceived ?? undefined}>{formatCount(packetsReceived)}</td>
		</tr>
	);
}

function renderEthernet(container: HTMLElement, snapshot: SubGatewaySmartLinkSnapshot | null): void {
	if (!snapshot) {
		container.replaceChildren(
			<p style="font-size:88%;color:var(--fttr-muted);margin:4px 0">
				{_("No live SmartLink data has been loaded. Use “Query live SmartLink data”.")}
			</p>,
		);
		return;
	}
	const relevant = snapshot.errors.filter((message) => message.toLowerCase().includes("ethernet"));
	const nodes: HTMLElement[] = warningNodes(relevant);
	if (snapshot.ethernet_ports.length === 0) {
		nodes.push(
			<p style="font-size:85%;color:var(--fttr-muted);margin:6px 0">
				{_("No ethernet port data was reported.")}
			</p>,
		);
	} else {
		nodes.push(
			<div class="smartlink-table-wrap">
				<table class="table" style="font-size:88%">
					<thead>
						<tr>
							<th>{_("Port")}</th>
							<th>{_("Interface")}</th>
							<th>{_("Link")}</th>
							<th>{_("Enabled")}</th>
							<th>{_("Duplex")}</th>
							<th>{_("Bit rate")}</th>
							<th>{_("Max bit rate")}</th>
							<th>{_("MAC")}</th>
							<th>{_("TX bytes")}</th>
							<th>{_("RX bytes")}</th>
							<th>{_("TX packets")}</th>
							<th>{_("RX packets")}</th>
						</tr>
					</thead>
					<tbody>{snapshot.ethernet_ports.map((port) => renderEthernetRow(port))}</tbody>
				</table>
			</div>,
		);
	}
	container.replaceChildren(...nodes);
}

function renderWlanRow(slot: SubGatewayWlanSlot): HTMLElement {
	const status = slot.status;
	const normalized = status?.trim().toLowerCase();
	const badge = renderBadge(normalized === "up" || normalized === "enabled" ? "success" : "neutral", text(status));
	return (
		<tr>
			<td>
				<strong>{slot.wl_inst != null ? String(slot.wl_inst) : "—"}</strong>
			</td>
			<td>{badge}</td>
			<td>{slot.ssid_length != null ? String(slot.ssid_length) : "—"}</td>
			<td>{slot.has_bssid ? _("Yes") : _("No")}</td>
		</tr>
	);
}

function renderWlanSlots(container: HTMLElement, snapshot: SubGatewaySmartLinkSnapshot | null): void {
	if (!snapshot) {
		container.replaceChildren(
			<p style="font-size:88%;color:var(--fttr-muted);margin:4px 0">
				{_("No live SmartLink data has been loaded. Use “Query live SmartLink data”.")}
			</p>,
		);
		return;
	}
	const relevant = snapshot.errors.filter((message) => message.toLowerCase().includes("wlan"));
	const nodes: HTMLElement[] = warningNodes(relevant);
	if (snapshot.wlan_slots.length === 0) {
		nodes.push(
			<p style="font-size:85%;color:var(--fttr-muted);margin:6px 0">{_("No WLAN slot data was reported.")}</p>,
		);
	} else {
		nodes.push(
			<div class="smartlink-table-wrap">
				<table class="table" style="font-size:90%">
					<thead>
						<tr>
							<th>{_("WLAN instance")}</th>
							<th>{_("Status")}</th>
							<th>{_("SSID length")}</th>
							<th>{_("BSSID reported")}</th>
						</tr>
					</thead>
					<tbody>{snapshot.wlan_slots.map((slot) => renderWlanRow(slot))}</tbody>
				</table>
			</div>,
		);
	}
	container.replaceChildren(...nodes);
}

export function createSmartLinkPanels(onOperationsChange: () => void) {
	let target: SmartLinkTarget | null = null;
	let requestToken = 0;
	let querying = false;

	const refreshBtn = (
		<button type="button" class="cbi-button cbi-button-action">
			{_("Query live SmartLink data")}
		</button>
	) as HTMLButtonElement;
	const liveStatus = <div style="font-size:88%;color:var(--fttr-muted)" aria-live="polite" />;
	const actionBar = (
		<div class="smartlink-live-actions" hidden>
			<div style="display:flex;align-items:center;flex-wrap:wrap;gap:10px">
				<strong>{_("Live SmartLink query")}:</strong>
				{refreshBtn}
				{liveStatus}
			</div>
			<p style="font-size:82%;color:var(--fttr-muted);margin:4px 0 0">
				{_("Fetched on demand over the active SmartLink session; values are not cached by the backend.")}
			</p>
		</div>
	);

	const capabilitiesBody = <div />;
	const ethernetBody = <div />;
	const wlanBody = <div />;

	const capabilitiesPanel = (
		<div class="cbi-section" hidden>
			<h3 style="margin:0 0 8px">{_("SmartLink capabilities")}</h3>
			{capabilitiesBody}
		</div>
	);
	const ethernetPanel = (
		<div class="cbi-section" hidden>
			<h3 style="margin:0 0 8px">{_("Ethernet ports (SmartLink)")}</h3>
			{ethernetBody}
		</div>
	);
	const wlanPanel = (
		<div class="cbi-section" hidden>
			<h3 style="margin:0 0 8px">{_("WLAN slots (SmartLink)")}</h3>
			{wlanBody}
		</div>
	);

	const renderAll = (snapshot: SubGatewaySmartLinkSnapshot | null): void => {
		renderCapabilities(capabilitiesBody, snapshot);
		renderEthernet(ethernetBody, snapshot);
		renderWlanSlots(wlanBody, snapshot);
	};
	const remoteAccess = createRemoteAccessPanel(onOperationsChange, () => syncRefresh());
	const syncRefresh = (): void => {
		refreshBtn.disabled = !target?.online || querying || remoteAccess.busy;
	};

	const refresh = async (): Promise<void> => {
		if (!target?.online || querying || remoteAccess.busy) return;
		const sn = target.opticalSn;
		const token = ++requestToken;
		querying = true;
		remoteAccess.setSnapshot(null);
		syncRefresh();
		liveStatus.textContent = _("Querying live SmartLink data…");
		renderAll(null);
		try {
			const snapshot = await querySmartlink(sn, (partial, progress) => {
				if (token !== requestToken) return;
				renderAll(partial);
				remoteAccess.setSnapshot(partial);
				if (progress?.expected != null) {
					liveStatus.textContent = `${_("Querying live SmartLink data…")} (${progress.received} / ${progress.expected})`;
				} else if (progress) {
					liveStatus.textContent = `${_("Querying live SmartLink data…")} (${progress.received})`;
				}
			});
			if (token !== requestToken) return;
			renderAll(snapshot);
			remoteAccess.setSnapshot(snapshot);
			const parts = [`${_("Last live query")}: ${date(snapshot.sampled_at)}`];
			if (snapshot.generation != null) {
				parts.push(`${_("generation")}: ${snapshot.generation}`);
			}
			if (snapshot.errors.length > 0) {
				parts.push(`${snapshot.errors.length} ${_("warning(s)")}`);
			}
			liveStatus.textContent = parts.join(" · ");
		} catch (cause: unknown) {
			if (token !== requestToken) return;
			renderAll(null);
			liveStatus.textContent = cause instanceof Error ? cause.message : _("Request failed");
		} finally {
			if (token === requestToken) {
				querying = false;
				syncRefresh();
			}
		}
	};

	refreshBtn.addEventListener("click", () => {
		void refresh();
	});

	return {
		actionBar,
		capabilitiesPanel,
		ethernetPanel,
		wlanPanel,
		remoteAccess,
		setTarget(next: SmartLinkTarget | null) {
			const changed =
				target?.opticalSn !== next?.opticalSn ||
				target?.model !== next?.model ||
				target?.online !== next?.online ||
				target?.listedGeneration !== next?.listedGeneration;
			if (!changed) return;
			target = next;
			remoteAccess.setTarget(next);
			requestToken++;
			querying = false;
			actionBar.hidden = next === null;
			syncRefresh();
			liveStatus.textContent = "";
			renderAll(null);
			if (next?.online) void refresh();
		},
	};
}
