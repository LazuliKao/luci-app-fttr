// SPDX-License-Identifier: Apache-2.0

import type {
	PlatformInfoReply,
	TemperatureCompensationReply,
	TemperatureCompensationStatus,
} from "../api/generated/types";
import { isPageHidden } from "../visibility";
import calibrationCss from "./calibration.scss?inline";
import { RegistrationBadge } from "./components/badge";
import badgeCss from "./components/badge.scss?inline";
import { createCalibrationPanel } from "./components/calibration-panel";
import { type Guarded, loadWithDeviceTree, MISSING_NODE, missingNodePage } from "./components/device-tree";
import { createFecMonitor } from "./components/fec-monitor";
import {
	formatAge,
	formatDate,
	formatFirmware,
	formatPower,
	formatSubGatewayRxWarning,
	isSubGatewayRxHigh,
	text,
} from "./components/formatters";
import { createFpgaDiagnostics } from "./components/fpga-diagnostics";
import { createNpuPanel } from "./components/npu-panel";
import { PageHeader } from "./components/page-header";
import { capturePanelState } from "./components/panel-state";
import { createRtl9617cOffloadPanel } from "./components/rtl9617c-offload";
import { createTabMenu } from "./components/tabs";
import { ViewStyle } from "./components/view-style";
import { getPlatformInfo, getStatus, getTemperatureCompensation } from "./contracts/api";
import { eqdText, type FttrStatus as FttrHardwareStatus, type SubGateway } from "./contracts/status";
import hardwareCss from "./hardware.scss?inline";
import npuCss from "./npu.scss?inline";
import tokensCss from "./styles/tokens.scss?inline";

const view = L.view;

function formatTempCompReason(reason: string): string {
	switch (reason) {
		case "updated":
			return _("Updated");
		case "unchanged":
			return _("In sync");
		case "awaiting_first_check":
			return _("Awaiting first check");
		case "table_disabled":
			return _("Disabled by calibration");
		case "owner_not_enabled":
			return _("Standby");
		case "no_valid_factory_table":
			return _("No valid calibration table");
		case "adc_read_failed":
			return _("Temperature read failed");
		case "code_read_failed":
			return _("Register read failed");
		case "write_failed":
		case "write_failed_retry":
			return _("Write failed (retrying)");
		case "temperature_index_out_of_range":
			return _("Temperature out of range");
		case "invalid_temperature":
			return _("Invalid temperature");
		default:
			return reason || "—";
	}
}

function formatRegPair(regBase: number): string {
	const hex = (v: number) => `0x${(v & 0xff).toString(16).padStart(2, "0")}`;
	return `${hex(regBase)}/${hex(regBase + 1)}`;
}

function createTempCompCard(tc: TemperatureCompensationStatus): HTMLElement {
	const badgeClass = tc.error ? "fttr-badge-danger" : tc.enabled ? "fttr-badge-success" : "fttr-badge-neutral";
	const indexText =
		tc.table_index == null
			? "—"
			: tc.raw_temperature == null
				? String(tc.table_index)
				: `${tc.table_index} (0x${tc.raw_temperature.toString(16).padStart(4, "0")})`;
	const channels = tc.channels ?? [];

	return (
		<div class="fttr-card fttr-temp-comp-card">
			<div class="fttr-card-header" style="margin-bottom:8px">
				<h4 style="margin:0;font-size:95%">{_("Temperature compensation")}</h4>
				<span class={`fttr-badge ${badgeClass}`} title={tc.reason}>
					{formatTempCompReason(tc.reason)}
				</span>
			</div>
			<div class="fttr-grid-3">
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("LUT index")}</span>
					<code>{indexText}</code>
				</div>
				{!channels.length ? (
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Target code")}</span>
						<code>{tc.target_code == null ? "—" : String(tc.target_code)}</code>
					</div>
				) : null}
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Last check")}</span>
					<span>{formatDate(tc.last_check_unix)}</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Last write")}</span>
					<span>{formatDate(tc.last_write_unix)}</span>
				</div>
			</div>
			{tc.error ? <p class="alert-message warning">{tc.error}</p> : null}
			{channels.length ? (
				<div class="table-wrapper fttr-temp-comp-table-wrap">
					<table class="table cbi-section-table">
						<thead>
							<tr class="tr table-titles">
								<th class="th">{_("Channel")}</th>
								<th class="th">{_("Registers")}</th>
								<th class="th">{_("Status")}</th>
								<th class="th">{_("Target")}</th>
								<th class="th">{_("Current")}</th>
								<th class="th">{_("Sync")}</th>
								<th class="th">{_("Last write")}</th>
							</tr>
						</thead>
						<tbody>
							{channels.map((ch) => (
								<tr class="tr">
									<td class="td">
										<code>{ch.channel}</code>
									</td>
									<td class="td">
										<code>{formatRegPair(ch.reg_base)}</code>
									</td>
									<td class="td">
										<span
											class={`fttr-badge ${ch.enabled ? "fttr-badge-success" : "fttr-badge-neutral"}`}
										>
											{ch.enabled ? _("Enabled") : _("Disabled")}
										</span>
									</td>
									<td class="td">
										<code>{ch.target_code == null ? "—" : String(ch.target_code)}</code>
									</td>
									<td class="td">
										<code>{ch.current_code == null ? "—" : String(ch.current_code)}</code>
									</td>
									<td class="td">
										{ch.in_sync == null ? (
											"—"
										) : (
											<span
												class={`fttr-badge ${ch.in_sync ? "fttr-badge-success" : "fttr-badge-warning"}`}
											>
												{ch.in_sync ? _("In sync") : _("Mismatch")}
											</span>
										)}
										{ch.error ? (
											<span class="fttr-muted" style="margin-left:6px;font-size:85%">
												{ch.error}
											</span>
										) : null}
									</td>
									<td class="td">{formatDate(ch.last_write_unix)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
		</div>
	);
}

export function createControllerPanel(
	status: FttrHardwareStatus,
	platform: PlatformInfoReply,
	tempComp?: TemperatureCompensationReply | null,
): HTMLElement {
	const optical = status.optical_transceiver;
	const mac = status.pon_mac;
	const fpgaStatusNode = (
		<span
			class={`fttr-badge ${status.fpga_status === "ready" ? "fttr-badge-success" : "fttr-badge-neutral"}`}
			style="font-size:95%"
		>
			{status.fpga_status === "ready" ? _("Ready") : text(status.fpga_status)}
		</span>
	);

	const cards: HTMLElement[] = [];
	if (platform.selection === "selected") {
		cards.push(
			<div class="fttr-card">
				<h4 style="margin-top:0;margin-bottom:8px;font-size:95%">{_("Controller status")}</h4>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Platform")}</span>
					<strong>{platform.model}</strong>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("GPON TX control register")}</span>
					<code>
						{mac?.register == null ? _("Unknown") : `0x${mac.register.toString(16).padStart(8, "0")}`}
					</code>
				</div>
				{mac?.error ? <p class="alert-message warning">{mac.error}</p> : null}
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Controller status")}</span>
					<span>{fpgaStatusNode}</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("GPON downstream transmission")}</span>
					<span>
						{mac?.tx_enabled == null ? _("Unknown") : mac.tx_enabled ? _("Enabled") : _("Disabled")}
					</span>
				</div>
				{platform.operations.downstream_fec ? (
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("GPON downstream FEC encoding")}</span>
						<span>
							{mac?.fec_enabled == null ? _("Unknown") : mac.fec_enabled ? _("Enabled") : _("Disabled")}
						</span>
					</div>
				) : null}
			</div>,
		);
	}
	if (optical.model && optical.model !== "Unknown") {
		cards.push(
			<div class="fttr-card">
				<h4 style="margin-top:0;margin-bottom:8px;font-size:95%">{_("Optical transceiver")}</h4>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Module model")}</span>
					<strong>{text(optical.model)}</strong>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("TX wavelength")}</span>
					<span>{optical.wavelength_tx_nm ? `${optical.wavelength_tx_nm} nm` : "—"}</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("RX wavelength")}</span>
					<span>{optical.wavelength_rx_nm ? `${optical.wavelength_rx_nm} nm` : "—"}</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Calibration")}</span>
					<span>
						{optical.calibration_applied
							? _("Applied by hardware owner")
							: platform.operations.calibration_profile === "factory" &&
									platform.platform_id === "zte-g7615av5"
								? _("Read-only (not applied by fttrd)")
								: _("Not applied")}
					</span>
				</div>
			</div>,
		);
		cards.push(
			<div class="fttr-card">
				<h4 style="margin-top:0;margin-bottom:8px;font-size:95%">{_("Physical rates and diagnostics")}</h4>
				{!platform.operations.transceiver_telemetry ? (
					<p class="cbi-value-description">
						{_(
							"Live transceiver measurements are not supported by this platform. Module identity and PHY rates remain available.",
						)}
					</p>
				) : null}
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Downlink PHY rate")}</span>
					<span>
						{optical.phy_rate_downlink_gbps
							? `${Number(optical.phy_rate_downlink_gbps.toFixed(3))} Gbps`
							: "—"}
					</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Uplink PHY rate")}</span>
					<span>
						{optical.phy_rate_uplink_gbps ? `${Number(optical.phy_rate_uplink_gbps.toFixed(3))} Gbps` : "—"}
					</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Temperature")}</span>
					<span>
						{optical.temperature_celsius == null ? "—" : `${optical.temperature_celsius.toFixed(2)} °C`}
					</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("TX power")}</span>
					<span>{formatPower(optical.tx_power_dbm)}</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Voltage")}</span>
					<span>{optical.vcc_voltage == null ? "—" : `${optical.vcc_voltage.toFixed(4)} V`}</span>
				</div>
				<div class="fttr-kv-row">
					<span class="fttr-kv-label">{_("Bias current")}</span>
					<span>
						{optical.laser_bias_current_ma == null ? "—" : `${optical.laser_bias_current_ma.toFixed(3)} mA`}
					</span>
				</div>
			</div>,
		);
	}

	return (
		<div class="cbi-section">
			<h3 style="margin-bottom:12px">{_("Controller hardware")}</h3>
			{cards.length ? (
				<div class="fttr-grid-3">{cards}</div>
			) : (
				<p>{_("No controller diagnostics are reported by the selected platform.")}</p>
			)}
			{tempComp?.supported && tempComp.status ? createTempCompCard(tempComp.status) : null}
		</div>
	);
}

function createSubgatewaysPanel(onus: SubGateway[]): HTMLElement {
	if (!onus.length) {
		return (
			<div class="cbi-section fttr-panel-subgateways">
				<p class="fttr-muted" style="text-align:center;padding:2em 0">
					{_("No sub-gateways are currently registered.")}
				</p>
			</div>
		);
	}

	const highRxDevices = onus
		.filter((onu) => isSubGatewayRxHigh(onu.optical_rx_power_dbm))
		.map((onu) => ({
			label: `${_("ONU")} ${onu.onu_id} (${onu.serial_number})`,
			rxPower: onu.optical_rx_power_dbm as number,
		}));
	const rxWarning = formatSubGatewayRxWarning(highRxDevices);

	return (
		<div class="fttr-panel-subgateways">
			{rxWarning ? (
				<p class="alert-message warning" role="status">
					{rxWarning}
				</p>
			) : null}
			{onus.map((onu) => {
				const identity = onu.identity;
				const softwareImages = identity?.software_images ?? [];
				const fw = formatFirmware(onu.firmware_version);
				const freshness = onu.identity
					? onu.identity_current
						? _("Current registration")
						: _("Cached identity")
					: _("Not collected");

				const freshnessBadge = (
					<span
						class={`fttr-badge ${onu.identity_current ? "fttr-badge-info" : "fttr-badge-neutral"}`}
						style="font-size:80%"
					>
						{freshness}
					</span>
				);

				return (
					<div class="cbi-section fttr-onu-card">
						<div class="fttr-card-header">
							<div class="fttr-card-title-group">
								<h3 style="margin:0">
									{_("Sub-gateway %s — %s").format(String(onu.onu_id), text(onu.model))}
								</h3>
								<div class="fttr-card-meta-tags">
									<span class="fttr-badge fttr-badge-neutral">{onu.vendor}</span>
									<code>{onu.serial_number}</code>
									<RegistrationBadge
										state={onu.state}
										phase={onu.business_status?.phase}
										loss={onu.optical_loss_pending}
									/>
									{freshnessBadge}
								</div>
							</div>
						</div>

						<div class="fttr-grid-2">
							<div class="fttr-card">
								<h4 class="fttr-muted" style="margin-top:0;margin-bottom:6px;font-size:92%">
									{_("Optical physical layer and link parameters")}
								</h4>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Optical RX power")}</span>
									<strong>
										{formatPower(onu.optical_rx_power_dbm)}
										{isSubGatewayRxHigh(onu.optical_rx_power_dbm) ? (
											<>
												{" "}
												<span class="fttr-badge fttr-badge-warning">{_("High RX power")}</span>
											</>
										) : null}
									</strong>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Optical TX power")}</span>
									<strong>{formatPower(onu.optical_tx_power_dbm)}</strong>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Equalization delay (EQD)")}</span>
									<span>{eqdText(onu.equalization_delay_bits)}</span>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Data interface")}</span>
									<code>{text(onu.data_path?.interface)}</code>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Identity age")}</span>
									<span>{formatAge(onu.identity_age_seconds) ?? "—"}</span>
								</div>
							</div>

							<div class="fttr-card">
								<h4 class="fttr-muted" style="margin-top:0;margin-bottom:6px;font-size:92%">
									{_("Hardware specifications and firmware images")}
								</h4>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Equipment ID")}</span>
									<span>{text(identity?.equipment_id ?? onu.model)}</span>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Hardware version")}</span>
									<code>{text(identity?.hardware_version ?? onu.hardware_version)}</code>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Firmware version")}</span>
									<span title={fw.full || fw.display}>
										<strong>{fw.display}</strong>
									</span>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("OMCC version")}</span>
									<span>
										{identity?.omcc_version != null
											? `0x${identity.omcc_version.toString(16).padStart(2, "0")} (${identity.omcc_version})`
											: "—"}
									</span>
								</div>
								{identity?.errors.length ? (
									<div class="fttr-kv-row fttr-danger-text">
										<span class="fttr-kv-label">{_("Identity read errors")}</span>
										<span>{identity.errors.join("; ")}</span>
									</div>
								) : null}
								{softwareImages.length > 1 ? (
									<div class="fttr-kv-row fttr-muted" style="font-size:80%">
										<span class="fttr-kv-label">{_("Software images")}</span>
										<span>{softwareImages.join(" · ")}</span>
									</div>
								) : null}
							</div>
						</div>
					</div>
				);
			})}
		</div>
	);
}

function renderHardwarePage(
	initialStatus: FttrHardwareStatus,
	platform: PlatformInfoReply,
	initialTempComp: TemperatureCompensationReply,
): HTMLElement {
	type TabId = "controller" | "subgateways" | "npu" | "offload" | "calibration" | "fec" | "fpga";
	let activeTab: TabId = "controller";

	// Module state survives LuCI view remounts; clear a stuck in-flight flag
	// from a previous mount whose rpcd reply may never settle after unload.

	const isTyfza1 = platform.platform_id === "tianyi-tyfza1";
	const hasNpu = platform.operations.npu_offload;
	const hasCalibration =
		platform.operations.calibration_profile === "editable" || platform.operations.calibration_profile === "factory";
	const tabs: Array<{ id: TabId; label: string }> = [
		{ id: "controller", label: _("Controller & optical transceiver") },
		{ id: "subgateways", label: _("Sub-gateways & optical links") },
	];
	if (hasNpu) tabs.push({ id: "npu", label: _("NPU") });
	if (isTyfza1) tabs.push({ id: "offload", label: _("RTL9617C hardware offload") });
	if (hasCalibration) tabs.push({ id: "calibration", label: _("Optical calibration") });
	if (platform.operations.downstream_fec) tabs.push({ id: "fec", label: _("ONU FEC monitoring") });
	if (platform.operations.fpga_diagnostics) tabs.push({ id: "fpga", label: _("FPGA diagnostics") });

	const tabItems = new Map<TabId, HTMLElement>();

	let controllerPanel = createControllerPanel(initialStatus, platform, initialTempComp);
	let subgatewaysPanel = createSubgatewaysPanel(initialStatus.sub_gateways ?? []);
	const npuPanel = hasNpu ? createNpuPanel() : undefined;
	const offloadPanel = isTyfza1 ? createRtl9617cOffloadPanel(initialStatus) : undefined;
	const calibrationPanel = hasCalibration ? createCalibrationPanel(platform) : undefined;
	const fecMonitor = platform.operations.downstream_fec ? createFecMonitor(initialStatus) : undefined;
	const fecPanel = fecMonitor?.element;
	const fpgaMonitor = platform.operations.fpga_diagnostics ? createFpgaDiagnostics(platform) : undefined;
	const staleNotice = (
		<p class="alert-message warning" role="status" hidden>
			{_("Live hardware status is unavailable. The displayed data may be stale.")}
		</p>
	);
	let lastSuccess = Date.now();

	const switchTab = (id: TabId): void => {
		activeTab = id;
		for (const [tId, li] of tabItems) {
			li.className = tId === id ? "cbi-tab" : "cbi-tab-disabled";
		}
		controllerPanel.hidden = id !== "controller";
		subgatewaysPanel.hidden = id !== "subgateways";
		npuPanel?.setActive(id === "npu");
		offloadPanel?.setActive(id === "offload");
		calibrationPanel?.setActive(id === "calibration");
		if (fecPanel) fecPanel.hidden = id !== "fec";
		fpgaMonitor?.setActive(id === "fpga");
		window.dispatchEvent(new Event("resize"));
	};

	const tabMenu = createTabMenu(tabs, activeTab, switchTab, tabItems);

	controllerPanel.hidden = false;
	subgatewaysPanel.hidden = true;
	if (fecPanel) fecPanel.hidden = true;

	const panelsContainer = (
		<div id="fttr-panels-container">
			{controllerPanel}
			{subgatewaysPanel}
			{npuPanel?.element ?? null}
			{offloadPanel?.element ?? null}
			{calibrationPanel?.element ?? null}
			{fecPanel ?? null}
			{fpgaMonitor?.element ?? null}
		</div>
	);

	const root = (
		<div class="cbi-map fttr-view fttr-hardware">
			<ViewStyle styles={[tokensCss, badgeCss, hardwareCss, npuCss, calibrationCss]} />
			<PageHeader title={_("FTTR hardware status")} />
			{staleNotice}
			{tabMenu}
			{panelsContainer}
		</div>
	);

	let updating = false;
	let lastSnapshot = JSON.stringify([initialStatus, initialTempComp]);
	L.Poll.add(async () => {
		if (!root.isConnected || isPageHidden() || updating) return;
		updating = true;
		try {
			const [latest, latestTempComp] = await Promise.all([getStatus(), getTemperatureCompensation()]);
			offloadPanel?.updateStatus(latest);
			fecMonitor?.update(latest);
			const snapshot = JSON.stringify([latest, latestTempComp]);
			if (snapshot !== lastSnapshot) {
				lastSnapshot = snapshot;
				const restore = capturePanelState(panelsContainer);
				const newController = createControllerPanel(latest, platform, latestTempComp);
				const newSubgateways = createSubgatewaysPanel(latest.sub_gateways ?? []);
				newController.hidden = activeTab !== "controller";
				newSubgateways.hidden = activeTab !== "subgateways";
				controllerPanel.replaceWith(newController);
				subgatewaysPanel.replaceWith(newSubgateways);
				controllerPanel = newController;
				subgatewaysPanel = newSubgateways;
				restore();
			}
			lastSuccess = Date.now();
			staleNotice.hidden = true;
		} catch (error) {
			console.error("Failed to refresh hardware status", error);
			staleNotice.hidden = Date.now() - lastSuccess <= 30000;
		} finally {
			updating = false;
		}
	}, 10);

	return root;
}

const main = view.extend({
	async load(): Promise<
		Guarded<{
			status: FttrHardwareStatus;
			platform: PlatformInfoReply;
			tempComp: TemperatureCompensationReply;
		}>
	> {
		return loadWithDeviceTree(async () => {
			const [status, platform, tempComp] = await Promise.all([
				getStatus(),
				getPlatformInfo(),
				getTemperatureCompensation(),
			]);
			return { status, platform, tempComp };
		});
	},
	render(
		data: Guarded<{
			status: FttrHardwareStatus;
			platform: PlatformInfoReply;
			tempComp: TemperatureCompensationReply;
		}>,
	): HTMLElement {
		if (data === MISSING_NODE) return missingNodePage(_("FTTR hardware status"));
		return renderHardwarePage(data.status, data.platform, data.tempComp);
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,
});

export { main };
