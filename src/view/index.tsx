// SPDX-License-Identifier: Apache-2.0

import { isPageHidden } from "../visibility";
import {
	Badge,
	findCwmpChannel,
	getCwmpBadgeSpec,
	getProvisioningBadgeSpec,
	getRegistrationBadgeSpec,
	getWifiDomainBadgeSpec,
	updateBadge,
} from "./components/badge";
import badgeCss from "./components/badge.scss?inline";
import { createBusinessStatusCell } from "./components/business-popover";
import businessPopoverCss from "./components/business-popover.scss?inline";
import { type Guarded, loadWithDeviceTree, MISSING_NODE, missingNodePage } from "./components/device-tree";
import {
	formatAge,
	formatBytes,
	formatFirmware,
	formatLinkSpeed,
	formatPackets,
	formatPower,
	formatSubGatewayRxWarning,
	isSubGatewayRxHigh,
	text,
} from "./components/formatters";
import { fttrUrl } from "./components/navigation";
import { showOnuDetails } from "./components/onu-details";
import { confirmOnuPin } from "./components/onu-pin";
import { createOnuRebootAction } from "./components/onu-reboot";
import { createOpticalControl } from "./components/optical-control";
import { PageHeader } from "./components/page-header";
import { ViewStyle } from "./components/view-style";
import type { PlatformInfoReply } from "./contracts/api";
import { getNetworkDevices, getPlatformInfo, getStatus } from "./contracts/api";
import type { FttrStatus, NetworkDevices, SubGateway, SwitchPortStatus } from "./contracts/status";
import indexCss from "./index.scss?inline";
import tokensCss from "./styles/tokens.scss?inline";

const view = L.view;
const poll = L.Poll;

interface PortCard {
	element: HTMLElement;
	update(status: FttrStatus, devices: NetworkDevices, lookups?: PortLookups): void;
}

/// Per-poll lookup tables: a 128-port platform makes the per-card linear scans
/// quadratic across every status refresh.
interface PortLookups {
	ports: Map<number, SwitchPortStatus>;
	gateways: Map<number | undefined, SubGateway>;
}

function createPortCard(number: number): PortCard {
	const ifnameNode = <span />;
	const speedNode = (
		<span style="display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:90%">
			{_("Unknown")}
		</span>
	);
	const iconNode = <img src="/luci-static/resources/icons/port_down.svg" alt="" aria-hidden="true" />;
	const linkBarNode = <div class="fttr-port-bar" />;
	const portStateNode = <span />;
	const onuNode = <span />;
	const macNode = <span />;
	const txSummaryNode = <span />;
	const rxSummaryNode = <span />;
	const rxBytesNode = <span />;
	const rxPacketsNode = <span />;
	const rxMulticastNode = <span />;
	const rxErrorsNode = <span />;
	const rxDroppedNode = <span />;
	const txBytesNode = <span />;
	const txPacketsNode = <span />;
	const txErrorsNode = <span />;
	const txDroppedNode = <span />;

	const element = (
		<div
			class="ifacebox fttr-port-card"
			data-fttr-port={String(number)}
			style="box-sizing:border-box;margin:0;cursor:pointer"
		>
			<div class="ifacebox-head fttr-port-name" style="font-weight:bold">
				{ifnameNode}
			</div>
			<div class="ifacebox-body fttr-port-identity">
				{iconNode}
				{speedNode}
			</div>
			<div class="ifacebox-head cbi-tooltip-container" style="display:flex">
				{linkBarNode}
				<span class="cbi-tooltip left">
					<strong>{_("Port status")}: </strong>
					{portStateNode}
					<br />
					<strong>{_("ONU")}: </strong>
					{onuNode}
					<br />
					<strong>{_("MAC address")}: </strong>
					{macNode}
				</span>
			</div>
			<div class="ifacebox-body">
				<div
					class="cbi-tooltip-container fttr-port-stats"
					style="display:flex;flex-direction:column;align-items:center;font-size:80%;line-height:1.4;cursor:pointer;width:100%"
				>
					<div style="display:flex;flex-direction:column;align-items:center">
						<div style="white-space:nowrap">▲ {txSummaryNode}</div>
						<div style="white-space:nowrap">▼ {rxSummaryNode}</div>
					</div>
					<span class="cbi-tooltip">
						<span>
							<span class="nowrap">
								<strong>{_("Received bytes")}: </strong>
								{rxBytesNode}
							</span>
							<br />
							<span class="nowrap">
								<strong>{_("Received packets")}: </strong>
								{rxPacketsNode}
							</span>
							<br />
							<span class="nowrap">
								<strong>{_("Received multicast")}: </strong>
								{rxMulticastNode}
							</span>
							<br />
							<span class="nowrap">
								<strong>{_("Receive errors")}: </strong>
								{rxErrorsNode}
							</span>
							<br />
							<span class="nowrap">
								<strong>{_("Receive dropped")}: </strong>
								{rxDroppedNode}
							</span>
							<br />
							<span class="nowrap">
								<strong>{_("Transmitted bytes")}: </strong>
								{txBytesNode}
							</span>
							<br />
							<span class="nowrap">
								<strong>{_("Transmitted packets")}: </strong>
								{txPacketsNode}
							</span>
							<br />
							<span class="nowrap">
								<strong>{_("Transmit errors")}: </strong>
								{txErrorsNode}
							</span>
							<br />
							<span class="nowrap">
								<strong>{_("Transmit dropped")}: </strong>
								{txDroppedNode}
							</span>
						</span>
					</span>
				</div>
			</div>
		</div>
	);

	element.addEventListener("mouseenter", () => {
		const currentOnuId = element.getAttribute("data-active-onu-id");
		if (currentOnuId) {
			const targetRow = document.querySelector(`[data-fttr-onu-id="${currentOnuId}"]`);
			targetRow?.classList.add("fttr-row-highlight");
		}
	});

	element.addEventListener("mouseleave", () => {
		document.querySelectorAll(".fttr-row-highlight").forEach((el) => {
			el.classList.remove("fttr-row-highlight");
		});
	});

	element.addEventListener("click", () => {
		const currentOnuId = element.getAttribute("data-active-onu-id");
		if (currentOnuId) {
			const targetRow = document.querySelector(`[data-fttr-onu-id="${currentOnuId}"]`);
			if (targetRow) {
				targetRow.scrollIntoView({ behavior: "smooth", block: "nearest" });
				targetRow.classList.add("fttr-row-highlight");
				window.setTimeout(() => targetRow.classList.remove("fttr-row-highlight"), 1500);
			}
		}
	});

	return {
		element,
		update(status, devices, lookups?) {
			const port = lookups?.ports.get(number) ?? (status.switch_ports ?? []).find((item) => item.port === number);
			const ifname = port?.interface;
			const device = ifname ? devices[ifname] : undefined;
			const stats = device?.stats;
			const carrier = port?.carrier ?? device?.carrier ?? (device?.link?.speed !== undefined ? true : undefined);
			const onu =
				lookups?.gateways.get(port?.onu_id) ??
				(status.sub_gateways ?? []).find((item) => item.onu_id === port?.onu_id);
			const connected = carrier === true;
			const rxBytes = stats?.rx_bytes;
			const txBytes = stats?.tx_bytes;

			if (port?.onu_id !== undefined) {
				element.setAttribute("data-active-onu-id", String(port.onu_id));
			} else {
				element.removeAttribute("data-active-onu-id");
			}

			if (connected) {
				element.classList.add("port-up");
				element.classList.remove("port-down");
			} else {
				element.classList.add("port-down");
				element.classList.remove("port-up");
			}

			ifnameNode.textContent = text(ifname);
			iconNode.setAttribute("src", `/luci-static/resources/icons/${connected ? "port_up.svg" : "port_down.svg"}`);
			speedNode.textContent = connected
				? device?.link?.speed !== undefined
					? formatLinkSpeed(device.link.speed)
					: _("Connected")
				: carrier === false
					? _("Disconnected")
					: _("Unknown");
			speedNode.setAttribute(
				"title",
				_("Speed: %s Mbit/s, Duplex: %s").format(text(device?.link?.speed), text(device?.link?.duplex)),
			);
			portStateNode.textContent = text(
				(port?.reserved_sn && port.onu_id === undefined ? _("Reserved (offline)") : port?.link_state) ??
					port?.status ??
					(device ? (carrier ? _("Link up") : _("Link down")) : _("Unavailable")),
			);
			if (port?.reserved_sn && port.onu_id !== undefined)
				portStateNode.textContent += ` · ${_("Fixed interface")}`;
			const downstream = status.downstream?.ports.find((item) => item.number === number);
			if (downstream) {
				const membership = downstream.master
					? `${downstream.interface} → ${downstream.master}${downstream.managed ? "" : ` (${_("External")})`}`
					: downstream.selected
						? _("Bridge pending")
						: _("Not selected for bridging");
				portStateNode.textContent += ` · ${membership}${downstream.error ? ` · ${downstream.error}` : ""}`;
			}
			onuNode.textContent = text(port?.onu_sn ?? onu?.serial_number ?? port?.reserved_sn ?? port?.onu_id);
			element.title = port?.reserved_sn ? `${_("Reserved")}: ${port.reserved_sn}` : "";
			macNode.textContent = text(device?.mac);

			txSummaryNode.textContent = !connected && !txBytes ? "—" : formatBytes(txBytes);
			rxSummaryNode.textContent = !connected && !rxBytes ? "—" : formatBytes(rxBytes);
			rxBytesNode.textContent = formatBytes(rxBytes);
			rxPacketsNode.textContent = formatPackets(stats?.rx_packets);
			rxMulticastNode.textContent = formatPackets(stats?.rx_multicast ?? stats?.multicast);
			rxErrorsNode.textContent = formatPackets(stats?.rx_errors);
			rxDroppedNode.textContent = formatPackets(stats?.rx_dropped);
			txBytesNode.textContent = formatBytes(txBytes);
			txPacketsNode.textContent = formatPackets(stats?.tx_packets);
			txErrorsNode.textContent = formatPackets(stats?.tx_errors);
			txDroppedNode.textContent = formatPackets(stats?.tx_dropped);
		},
	};
}

interface OnuRow {
	element: HTMLElement;
	update(
		onu: SubGateway,
		pinning: FttrStatus["onu_pinning"],
		switchPorts: SwitchPortStatus[],
		configured: boolean,
	): void;
	dispose(): void;
}

function createOnuRow(onu: SubGateway, platform: PlatformInfoReply, onSaved: (status: FttrStatus) => void): OnuRow {
	let current = onu;
	let currentPinning: FttrStatus["onu_pinning"];
	const currentPorts: SwitchPortStatus[] = [];
	const pinButton = (
		<button
			type="button"
			class="cbi-button cbi-button-neutral"
			style="padding:0 .4em;min-height:1.5em;font-size:85%;margin-left:.5em"
			onclick={() => confirmOnuPin(current, currentPinning, platform, onSaved)}
		/>
	) as HTMLButtonElement;
	const onuIdNode = <span />;
	const rebootAction = createOnuRebootAction(() => current, platform);
	const configureLink = (
		<a
			class="cbi-button cbi-button-action"
			style="margin-right:.4em"
			href={`${fttrUrl("config")}#device=${encodeURIComponent(onu.serial_number)}`}
		>
			{_("Configure")}
		</a>
	) as HTMLAnchorElement;
	const vendorNode = <span />;
	const modelNode = <span />;
	const serialNode = <code style="font-size:90%" />;
	const registrationNode = <span class="fttr-badge" />;
	const businessCell = createBusinessStatusCell(onu, (target) => showOnuDetails(target));
	const firmwareNode = <span style="font-size:90%" />;
	const dataInterfaceNode = <code style="font-size:90%" />;
	const ponModeNode = <div style="font-size:85%" />;
	const cwmpNode = <span class="fttr-badge" />;
	const provisioningNode = <span class="fttr-badge" />;
	const wifiSyncNode = <span class="fttr-badge" />;

	const element = (
		<tr data-fttr-onu-id={String(onu.onu_id)}>
			<td>
				{onuIdNode}
				{pinButton}
			</td>
			<td>{vendorNode}</td>
			<td>{modelNode}</td>
			<td>{serialNode}</td>
			<td>{registrationNode}</td>
			<td>{businessCell.element}</td>
			<td>{firmwareNode}</td>
			<td>
				{dataInterfaceNode}
				{ponModeNode}
			</td>
			<td>{cwmpNode}</td>
			<td>{provisioningNode}</td>
			<td>{wifiSyncNode}</td>
			<td>{rebootAction.button}</td>
			<td style="text-align:right;white-space:nowrap">
				{configureLink}
				<button type="button" class="cbi-button cbi-button-neutral" onclick={() => showOnuDetails(current)}>
					{_("Details")}
				</button>
			</td>
		</tr>
	);

	element.addEventListener("mouseenter", () => {
		const ifname = current.data_path?.interface;
		const port = currentPorts.find((item) => item.interface === ifname);
		if (port) document.querySelector(`[data-fttr-port="${port.port}"]`)?.classList.add("fttr-port-highlight");
	});

	element.addEventListener("mouseleave", () => {
		document.querySelectorAll(".fttr-port-highlight").forEach((el) => {
			el.classList.remove("fttr-port-highlight");
		});
	});

	const row: OnuRow = {
		element,
		update(value, pinning, _switchPorts, isConfigured) {
			current = value;
			currentPinning = pinning;
			rebootAction.update(value);
			const serial = value.serial_number.toUpperCase();
			const desired = pinning?.desired[serial];
			pinButton.textContent = desired !== undefined ? _("Unpin") : _("Pin");
			pinButton.hidden = !pinning;
			pinButton.disabled = !L.hasViewPermission();
			pinButton.title =
				desired !== pinning?.active[serial]
					? _("Pending restart")
					: desired !== undefined
						? _("Fixed interface")
						: _("Pin interface");
			element.setAttribute("data-fttr-onu-id", String(value.onu_id));
			configureLink.href = `${fttrUrl("config")}#device=${encodeURIComponent(value.serial_number)}`;
			configureLink.textContent = isConfigured ? _("Edit") : _("Setup");
			configureLink.className = isConfigured ? "cbi-button cbi-button-neutral" : "cbi-button cbi-button-action";
			onuIdNode.textContent = String(value.onu_id);
			vendorNode.textContent = text(value.vendor);
			modelNode.textContent = text(value.identity?.equipment_id ?? value.model);
			serialNode.textContent = text(value.serial_number);

			const regSpec = getRegistrationBadgeSpec(
				value.state,
				value.business_status.phase,
				value.optical_loss_pending,
			);
			updateBadge(registrationNode, regSpec.tone, regSpec.label, regSpec.title);

			businessCell.update(value);

			const fw = formatFirmware(value.firmware_version || value.identity?.software_images?.join("; "));
			firmwareNode.textContent = fw.display;
			if (fw.full) {
				firmwareNode.setAttribute("title", fw.full);
			} else {
				firmwareNode.removeAttribute("title");
			}

			dataInterfaceNode.textContent = text(value.data_path?.interface);
			const ponParts: string[] = [];
			if (value.pon_mode) ponParts.push(value.pon_mode);
			if (value.upstream_phy_rate_gbps != null) {
				ponParts.push(`↑ ${value.upstream_phy_rate_gbps.toFixed(3)} Gbps`);
			}
			ponModeNode.textContent = ponParts.join(" · ");

			const cwmpSpec = getCwmpBadgeSpec(findCwmpChannel(value.sync?.channels));
			updateBadge(cwmpNode, cwmpSpec.tone, cwmpSpec.label, cwmpSpec.title);

			const provSpec = getProvisioningBadgeSpec(value.sync);
			updateBadge(provisioningNode, provSpec.tone, provSpec.label, provSpec.title);

			const wifiSpec = getWifiDomainBadgeSpec(value.sync);
			updateBadge(wifiSyncNode, wifiSpec.tone, wifiSpec.label, wifiSpec.title);
		},
		dispose() {
			businessCell.dispose();
		},
	};
	row.update(onu, undefined, [], false);
	return row;
}

interface OnuTable {
	element: HTMLElement;
	update(
		onus: SubGateway[],
		offline: FttrStatus["recent_offline_onus"],
		pinning: FttrStatus["onu_pinning"],
		switchPorts: SwitchPortStatus[],
		configuredSerials: Set<string>,
	): void;
}

function createOnuTable(
	onus: SubGateway[],
	platform: PlatformInfoReply,
	onSaved: (status: FttrStatus) => void,
): OnuTable {
	const rows = new Map<string, OnuRow>();
	for (const onu of onus) rows.set(onu.serial_number, createOnuRow(onu, platform, onSaved));
	const emptyRow = (
		<tr>
			<td colSpan={13}>{_("No registered sub-gateways.")}</td>
		</tr>
	);
	let showingEmpty = onus.length === 0;
	const body = <tbody>{showingEmpty ? emptyRow : [...rows.values()].map((row) => row.element)}</tbody>;
	const offlineBody = <tbody />;
	const element = (
		<div class="table-wrapper">
			<table class="table">
				<thead>
					<tr>
						<th>{_("ONU ID")}</th>
						<th>{_("Vendor")}</th>
						<th>{_("Model")}</th>
						<th>{_("Optical serial")}</th>
						<th>{_("Registration")}</th>
						<th>{_("Business")}</th>
						<th>{_("Firmware")}</th>
						<th>{_("Data interface")}</th>
						<th>{_("CWMP")}</th>
						<th>{_("Synchronization")}</th>
						<th>{_("Wi-Fi sync")}</th>
						<th>{_("Reboot")}</th>
						<th style="text-align:right">{_("Details")}</th>
					</tr>
				</thead>
				{body}
				{offlineBody}
			</table>
		</div>
	);

	return {
		element,
		update(nextOnus, offline, pinning, switchPorts, configuredSerials) {
			offlineBody.replaceChildren(
				...(offline ?? []).map((onu) => (
					<tr>
						<td title={`${_("Last ONU ID")}: ${onu.last_onu_id}`}>—</td>
						<td>{text(onu.vendor)}</td>
						<td>{text(onu.model)}</td>
						<td>
							<code>{onu.serial_number}</code>
						</td>
						<td>
							<Badge tone="warning">{_("Offline")}</Badge>
						</td>
						<td>{formatAge(onu.offline_seconds)}</td>
						<td>{formatFirmware(onu.firmware_version).display}</td>
						<td colSpan={6}>—</td>
					</tr>
				)),
			);
			const nextSerials = new Set(nextOnus.map((onu) => onu.serial_number));
			for (const [serial, row] of rows) {
				if (!nextSerials.has(serial)) {
					row.dispose();
					row.element.remove();
					rows.delete(serial);
				}
			}

			if (nextOnus.length === 0 && !offline?.length) {
				if (!showingEmpty) body.append(emptyRow);
				showingEmpty = true;
				return;
			}

			if (showingEmpty) {
				emptyRow.remove();
				showingEmpty = false;
			}

			for (const [index, onu] of nextOnus.entries()) {
				let row = rows.get(onu.serial_number);
				if (!row) {
					row = createOnuRow(onu, platform, onSaved);
					rows.set(onu.serial_number, row);
				}
				row.update(onu, pinning, switchPorts, configuredSerials.has(onu.serial_number.toUpperCase()));
				const current = body.children.item(index);
				if (current !== row.element) body.insertBefore(row.element, current);
			}
		},
	};
}

interface StatusView {
	element: HTMLElement;
	update(status: FttrStatus, devices: NetworkDevices): void;
	setStale(stale: boolean): void;
}

function createStatusView(
	initialStatus: FttrStatus,
	initialDevices: NetworkDevices,
	platform: PlatformInfoReply,
): StatusView {
	const initialOptical = initialStatus.optical_transceiver ?? {};
	let currentDevices = initialDevices;
	const onuTable = createOnuTable(initialStatus.sub_gateways ?? [], platform, (status) =>
		update(status, currentDevices),
	);
	const ports = new Map<number, PortCard>();
	const portsGrid = <div class="fttr-ports-grid" />;
	const noPortsNode = <p>{_("No downstream ports are reported by the selected platform.")}</p>;

	const fpgaNode = <span class="fttr-badge" />;
	const opticalNode = <span>{text(initialOptical.model)}</span>;
	const temperatureNode = <span />;
	const voltageNode = <span />;
	const biasNode = <span />;
	const txPowerNode = <span />;
	const pinningNode = <p class="fttr-pinning-notice" role="status" />;
	const staleNotice = (
		<p class="alert-message warning" role="status" hidden>
			{_("Live status is unavailable. The displayed data may be stale.")}
		</p>
	);
	const rxWarningNotice = <p class="alert-message warning" role="status" hidden />;
	const opticalControl = createOpticalControl(platform);
	poll.add(async () => {
		if (!isPageHidden() && opticalControl.element.isConnected) await opticalControl.refresh();
	}, 2);

	const element = (
		<div class="cbi-map fttr-view fttr-overview">
			<ViewStyle styles={[tokensCss, badgeCss, businessPopoverCss, indexCss]} />
			<PageHeader title={_("FTTR overview")} />
			{staleNotice}
			{opticalControl.element}
			{pinningNode}
			<div class="cbi-section">
				<h3>{_("Controller")}</h3>
				<table class="table">
					<tbody>
						<tr>
							<th style="width:15%">{_("Controller status")}</th>
							<td style="width:35%">{fpgaNode}</td>
							<th style="width:15%">{_("Optical module")}</th>
							<td style="width:35%">{opticalNode}</td>
						</tr>
						<tr>
							<th>{_("Temperature")}</th>
							<td>{temperatureNode}</td>
							<th>{_("Voltage")}</th>
							<td>{voltageNode}</td>
						</tr>
						<tr>
							<th>{_("Bias current")}</th>
							<td>{biasNode}</td>
							<th>{_("TX power")}</th>
							<td>{txPowerNode}</td>
						</tr>
					</tbody>
				</table>
			</div>
			<div class="cbi-section">
				<h3>{_("Sub-gateways")}</h3>
				{rxWarningNotice}
				{onuTable.element}
			</div>
			<div class="cbi-section">
				<h3>{_("Downstream ports")}</h3>
				{noPortsNode}
				{portsGrid}
			</div>
		</div>
	);

	const update = (status: FttrStatus, devices: NetworkDevices) => {
		currentDevices = devices;
		const optical = status.optical_transceiver;
		const pinning = status.onu_pinning;
		const pinningMessage = pinning
			? [
					pinning.allocation_blocked ? _("ONU allocation blocked by invalid startup configuration.") : "",
					pinning.pending_restart ? _("Fixed interface changes pending FTTR restart.") : "",
					pinning.startup_error || pinning.config_error || "",
				]
					.filter(Boolean)
					.join(" ")
			: "";
		if (pinningMessage && (pinning?.allocation_blocked || pinning?.config_error)) {
			pinningNode.replaceChildren(pinningMessage, " ", <a href={fttrUrl("config")}>{_("Open configuration")}</a>);
		} else {
			pinningNode.textContent = pinningMessage;
		}
		pinningNode.hidden = !pinningMessage;

		if (status.fpga_status === "ready") {
			updateBadge(fpgaNode, "success", _("Ready"));
		} else if (status.fpga_status) {
			updateBadge(fpgaNode, "neutral", text(status.fpga_status));
		} else {
			updateBadge(fpgaNode, "none", "—");
		}

		opticalNode.textContent = text(optical.model);

		temperatureNode.textContent =
			optical.temperature_celsius == null ? "—" : `${optical.temperature_celsius.toFixed(2)} °C`;
		voltageNode.textContent = optical.vcc_voltage == null ? "—" : `${optical.vcc_voltage.toFixed(4)} V`;
		biasNode.textContent =
			optical.laser_bias_current_ma == null ? "—" : `${optical.laser_bias_current_ma.toFixed(3)} mA`;
		txPowerNode.textContent = formatPower(optical.tx_power_dbm);

		const highRxDevices = (status.sub_gateways ?? [])
			.filter((onu) => isSubGatewayRxHigh(onu.optical_rx_power_dbm))
			.map((onu) => ({
				label: `${_("ONU")} ${onu.onu_id} (${onu.serial_number})`,
				rxPower: onu.optical_rx_power_dbm as number,
			}));
		const rxWarning = formatSubGatewayRxWarning(highRxDevices);
		rxWarningNotice.textContent = rxWarning ?? "";
		rxWarningNotice.hidden = !rxWarning;

		const configuredSerials = new Set(
			(status.provisioning?.devices ?? []).map((device) => device.optical_sn.toUpperCase()),
		);
		onuTable.update(
			status.sub_gateways ?? [],
			status.recent_offline_onus,
			status.onu_pinning,
			status.switch_ports ?? [],
			configuredSerials,
		);
		const lookups: PortLookups = {
			// Map keeps the last duplicate key; switch_ports.port and
			// sub_gateways.onu_id are unique per backend contract, so this
			// matches the previous first-match lookup.
			ports: new Map((status.switch_ports ?? []).map((item) => [item.port, item])),
			gateways: new Map((status.sub_gateways ?? []).map((item) => [item.onu_id, item])),
		};
		const currentPorts = new Set<number>();
		for (const [index, portStatus] of (status.switch_ports ?? []).entries()) {
			if (currentPorts.has(portStatus.port)) continue;
			currentPorts.add(portStatus.port);
			let port = ports.get(portStatus.port);
			if (!port) {
				port = createPortCard(portStatus.port);
				ports.set(portStatus.port, port);
			}
			port.update(status, devices, lookups);
			const current = portsGrid.children.item(index);
			if (current !== port.element) portsGrid.insertBefore(port.element, current);
		}
		for (const [portNumber, port] of ports) {
			if (!currentPorts.has(portNumber)) {
				port.element.remove();
				ports.delete(portNumber);
			}
		}
		noPortsNode.hidden = currentPorts.size > 0;
	};

	update(initialStatus, initialDevices);
	return {
		element,
		update,
		setStale: (stale) => {
			staleNotice.hidden = !stale;
		},
	};
}

let pageRoot: HTMLElement | null = null;
let pageView: StatusView | null = null;
let refreshing = false;
let lastSuccess = Date.now();

type LoadResult = { status: FttrStatus; devices: NetworkDevices; platform: PlatformInfoReply } | { error: string };

export const main = view.extend({
	async load(): Promise<Guarded<LoadResult>> {
		return loadWithDeviceTree(async () => {
			try {
				const [status, deviceResult, platform] = await Promise.all([
					getStatus(),
					getNetworkDevices().catch((error) => {
						console.warn("Failed to load network device details", error);
						return {};
					}),
					getPlatformInfo(),
				]);
				return { status, devices: deviceResult, platform };
			} catch (error) {
				return { error: String(error instanceof Error ? error.message : error) };
			}
		});
	},
	render(data: Guarded<LoadResult>): HTMLElement {
		if (data === MISSING_NODE) return missingNodePage(_("FTTR overview"));
		if ("error" in data) {
			return (
				<div class="cbi-map fttr-view fttr-overview">
					<ViewStyle styles={[tokensCss, badgeCss, indexCss]} />
					<PageHeader title={_("FTTR overview")} />
					<div class="alert-message error" role="alert">
						<p>
							<strong>{_("FTTR backend service is currently unavailable.")}</strong>
						</p>
						<p>{data.error}</p>
						<p>
							<a class="cbi-button cbi-button-action" href={fttrUrl("config")}>
								{_("Open configuration")}
							</a>{" "}
							<button class="cbi-button" type="button" onclick={() => location.reload()}>
								{_("Retry")}
							</button>
						</p>
					</div>
				</div>
			);
		}
		pageView = createStatusView(data.status, data.devices, data.platform);
		pageRoot = pageView.element;
		const interval = data.platform.platform_id === "zte-g7615av5" ? 2 : 10;
		let devices = data.devices;
		let refreshingDevices = false;
		let lastDevicesRefresh = Date.now();
		lastSuccess = Date.now();
		poll.add(async () => {
			if (refreshing || isPageHidden() || !pageRoot?.isConnected || !pageView) return;
			const activeView = pageView;
			refreshing = true;
			try {
				if (!refreshingDevices && Date.now() - lastDevicesRefresh >= 10000) {
					refreshingDevices = true;
					lastDevicesRefresh = Date.now();
					void getNetworkDevices()
						.then((result) => {
							devices = result;
						})
						.catch(() => {})
						.finally(() => {
							refreshingDevices = false;
						});
				}
				const status = await getStatus();
				if (pageView === activeView && activeView.element.isConnected) activeView.update(status, devices);
				lastSuccess = Date.now();
				activeView.setStale(false);
			} catch (error) {
				console.error("Failed to refresh FTTR status", error);
				activeView.setStale(Date.now() - lastSuccess > 30000);
			} finally {
				refreshing = false;
			}
		}, interval);
		return pageRoot;
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,
});
