// SPDX-License-Identifier: Apache-2.0

import { isPageHidden } from "../visibility";
import badgeCss from "./components/badge.scss?inline";
import { type Guarded, loadWithDeviceTree, MISSING_NODE, missingNodePage } from "./components/device-tree";
import { fttrUrl } from "./components/navigation";
import { PageHeader } from "./components/page-header";
import { createTabMenu } from "./components/tabs";
import { ViewStyle } from "./components/view-style";
import { requirePage } from "./contracts/capabilities";
import type { SubGatewayDevice } from "./contracts/hl202";
import { type Hl202BadgeTone, setHl202Badge, text } from "./hl202/dom";
import { createAccountsPanel, createConsolePanel, createReportPanel, isBusy } from "./hl202/panels";
import { listSubGateways, type Target } from "./hl202/rpc";
import { createSmartLinkPanels } from "./hl202/smartlink";
import hl202Css from "./hl202.scss?inline";
import tokensCss from "./styles/tokens.scss?inline";

function smartlinkStateDisplay(smartlink: SubGatewayDevice["smartlink"]): { label: string; tone: Hl202BadgeTone } {
	if (!smartlink) return { label: _("SmartLink unavailable"), tone: "warning" };
	switch (smartlink.state) {
		case "online":
			return { label: _("SmartLink online"), tone: "success" };
		case "waiting_optical":
			return { label: _("Waiting for optical"), tone: "warning" };
		case "waiting_transport":
			return { label: _("Waiting for SmartLink transport"), tone: "warning" };
		case "ambiguous_or_unavailable":
			return { label: _("SmartLink identity ambiguous"), tone: "danger" };
		default:
			return { label: `SmartLink: ${text(smartlink.state)}`, tone: "warning" };
	}
}

function deviceKey(device: SubGatewayDevice): string {
	return `${device.adapter}:${device.optical_sn}`;
}

function deviceSummary(device: SubGatewayDevice): string {
	const optical = device.optical_online ? _("Optical online") : _("Optical offline");
	if (device.adapter === "hl202-mqtt") {
		const mqtt = device.can_execute ? _("MQTT ready") : _("MQTT unavailable");
		return `${mqtt}; ${optical}`;
	}
	return `${smartlinkStateDisplay(device.smartlink).label}; ${optical}`;
}

function renderPage(): HTMLElement {
	const select = (
		<select
			id="hl202-device"
			class="cbi-input-select"
			aria-label={_("Sub-gateway device")}
			style="min-width:320px"
		/>
	) as HTMLSelectElement;

	const refresh = (
		<button type="button" class="cbi-button cbi-button-action">
			{_("Refresh devices")}
		</button>
	) as HTMLButtonElement;

	const status = <div style="font-size:88%;color:var(--fttr-muted);margin:6px 0" aria-live="polite" />;

	// Top Device Status Card elements
	const summaryNameNode = <strong>—</strong>;
	const summaryModelNode = (
		<span class="hl202-badge hl202-badge-neutral" style="font-size:80%">
			—
		</span>
	);
	const summaryOpticalNode = <span class="hl202-badge hl202-badge-neutral">—</span>;
	const summaryMqttNode = <span class="hl202-badge hl202-badge-neutral">—</span>;
	const summaryGenNode = (
		<span class="hl202-badge hl202-badge-info" style="font-size:80%">
			—
		</span>
	);
	const deviceWarning = (
		<div class="alert-message warning" style="margin-top:8px" hidden>
			—
		</div>
	);

	const deviceOverviewCard = (
		<div class="cbi-section hl202-device-card" style="margin-bottom:0">
			<div class="hl202-card-header">
				<div class="hl202-device-title">
					{summaryNameNode}
					{summaryModelNode}
				</div>
				<div class="hl202-device-badges">
					{summaryOpticalNode}
					{summaryMqttNode}
					{summaryGenNode}
				</div>
				<div class="hl202-device-links">
					<a href={fttrUrl("hardware")} class="fttr-btn-subtle">
						{_("Open optical status and ONU/MIB details")} →
					</a>
				</div>
			</div>
			{deviceWarning}
		</div>
	);

	// HL202 panels (unchanged legacy view)
	const reportCtrl = createReportPanel();
	const accountsCtrl = createAccountsPanel();
	const consoleCtrl = createConsolePanel();
	// SmartLink live capability / traffic panels (on-demand query)
	const smartlinkCtrl = createSmartLinkPanels();

	// Diagnostic Panel: Sources
	const sourceSelect = (
		<select
			id="hl202-source"
			class="cbi-input-select"
			aria-label={_("Read-only MQTT source")}
			style="min-width:240px"
		/>
	) as HTMLSelectElement;
	const sourceRead = (
		<button type="button" class="cbi-button cbi-button-action" style="margin-left:8px">
			{_("Inspect source report (read-only)")}
		</button>
	) as HTMLButtonElement;
	const sourceDetails = <div style="margin-top:10px" />;
	let sourceTargets: readonly { readonly mqtt_mac: string; readonly binding_generation: string }[] = [];
	const sourcesPre = (
		<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:80%;max-height:200px;overflow-y:auto" />
	);

	const sourcesPanel = (
		<div class="cbi-section hl202-panel-sources">
			<h3 style="margin-bottom:4px">{_("MQTT source identity")}</h3>
			<p style="font-size:85%;color:var(--fttr-muted);margin-top:0;margin-bottom:8px">
				{_("Inspect read-only MQTT source reports and diagnostics for unbound or unselected devices.")}
			</p>
			<div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
				<label htmlFor="hl202-source">
					{_("Read-only MQTT source")}: {sourceSelect}
				</label>
				{sourceRead}
			</div>
			{sourceDetails}
			<details style="margin-top:10px">
				<summary style="cursor:pointer;font-size:85%;color:var(--fttr-muted);font-weight:600">
					{_("Raw source observations (JSON)")}
				</summary>
				<div style="margin-top:6px">{sourcesPre}</div>
			</details>
		</div>
	);

	type Hl202TabId = "report" | "accounts" | "console" | "sources";
	type SmartLinkTabId = "capabilities" | "ethernet" | "wlan";
	type TabId = Hl202TabId | SmartLinkTabId;

	const hl202Tabs = (): readonly { id: TabId; label: string }[] => [
		{ id: "report", label: _("MQTT report") },
		{ id: "accounts", label: _("User management") },
		{ id: "console", label: _("Raw command console") },
		{ id: "sources", label: _("MQTT source identity") },
	];
	const smartlinkTabs = (): readonly { id: TabId; label: string }[] => [
		{ id: "capabilities", label: _("SmartLink capabilities") },
		{ id: "ethernet", label: _("Ethernet traffic") },
		{ id: "wlan", label: _("WLAN slots") },
	];

	let activeTab: TabId = "report";
	let tabKind: SubGatewayDevice["adapter"] | null = null;
	const tabItems = new Map<TabId, HTMLElement>();
	const tabHost = <div id="hl202-tab-host" />;

	const panelsContainer = (
		<div id="hl202-panels-container">
			{reportCtrl.element}
			{accountsCtrl.element}
			{consoleCtrl.element}
			{sourcesPanel}
			{smartlinkCtrl.capabilitiesPanel}
			{smartlinkCtrl.ethernetPanel}
			{smartlinkCtrl.wlanPanel}
		</div>
	);

	const applyTabVisibility = (): void => {
		const isHl202 = tabKind === null || tabKind === "hl202-mqtt";
		reportCtrl.element.hidden = !(isHl202 && activeTab === "report");
		accountsCtrl.element.hidden = !(isHl202 && activeTab === "accounts");
		consoleCtrl.element.hidden = !(isHl202 && activeTab === "console");
		sourcesPanel.hidden = !(isHl202 && activeTab === "sources");
		smartlinkCtrl.capabilitiesPanel.hidden =
			tabKind === "hl202-mqtt" || tabKind === null || activeTab !== "capabilities";
		smartlinkCtrl.ethernetPanel.hidden = tabKind === "hl202-mqtt" || tabKind === null || activeTab !== "ethernet";
		smartlinkCtrl.wlanPanel.hidden = tabKind === "hl202-mqtt" || tabKind === null || activeTab !== "wlan";
	};

	const switchTab = (id: TabId): void => {
		activeTab = id;
		for (const [tabId, li] of tabItems) {
			li.className = tabId === id ? "cbi-tab" : "cbi-tab-disabled";
		}
		applyTabVisibility();
		window.dispatchEvent(new Event("resize"));
	};

	const rebuildTabs = (kind: SubGatewayDevice["adapter"]): void => {
		if (tabKind === kind) {
			applyTabVisibility();
			return;
		}
		tabKind = kind;
		tabItems.clear();
		const tabs = kind === "hl202-mqtt" ? hl202Tabs() : smartlinkTabs();
		activeTab = tabs[0]?.id ?? "report";
		tabHost.replaceChildren(createTabMenu(tabs, activeTab, switchTab, tabItems));
		applyTabVisibility();
	};

	let currentDevices: SubGatewayDevice[] = [];
	let previousDeviceFingerprint = "";
	let reportRevision = "";

	const show = (): void => {
		const selectedKey = select.value;
		const device = currentDevices.find((candidate) => deviceKey(candidate) === selectedKey);

		if (!device) {
			summaryNameNode.textContent = _("No sub-gateway devices were found.");
			summaryModelNode.textContent = "—";
			summaryOpticalNode.textContent = "—";
			setHl202Badge(summaryMqttNode, "neutral", "—");
			summaryGenNode.textContent = "—";
			summaryGenNode.hidden = true;
			deviceWarning.hidden = true;
			reportCtrl.setTarget(null);
			accountsCtrl.setTarget(null);
			consoleCtrl.setTarget(null);
			smartlinkCtrl.setTarget(null);
			rebuildTabs("hl202-mqtt");
			return;
		}

		rebuildTabs(device.adapter);
		summaryNameNode.textContent = `${device.optical_sn} (ONU ${device.onu_id})`;
		summaryModelNode.textContent = device.model || (device.adapter === "hl202-mqtt" ? "HL202" : "K155");

		if (device.optical_online) {
			setHl202Badge(summaryOpticalNode, "success", _("Optical online"));
		} else {
			setHl202Badge(summaryOpticalNode, "danger", _("Optical offline"));
		}

		if (device.adapter === "hl202-mqtt") {
			smartlinkCtrl.setTarget(null);
			if (device.can_execute && device.mqtt) {
				setHl202Badge(summaryMqttNode, "success", _("MQTT ready"));
				summaryGenNode.textContent = `gen: ${device.mqtt.binding_generation}`;
				summaryGenNode.hidden = false;
				deviceWarning.hidden = true;

				const target: Target = {
					optical_sn: device.optical_sn,
					onu_id: device.onu_id,
					binding_generation: device.mqtt.binding_generation,
				};

				reportCtrl.setTarget(target);
				accountsCtrl.setTarget(target);
				consoleCtrl.setTarget(target);
			} else {
				setHl202Badge(summaryMqttNode, "warning", _("MQTT unavailable"));
				summaryGenNode.hidden = true;
				deviceWarning.textContent = _(
					"This optical device has no fresh, unambiguous MQTT binding. Commands are unavailable.",
				);
				deviceWarning.hidden = false;

				reportCtrl.setTarget(null);
				accountsCtrl.setTarget(null);
				consoleCtrl.setTarget(null);
			}
			applyTabVisibility();
			return;
		}

		// SmartLink-backed sub-gateway (e.g. K155-11)
		reportCtrl.setTarget(null);
		accountsCtrl.setTarget(null);
		consoleCtrl.setTarget(null);
		smartlinkCtrl.setTarget(device.optical_sn, device.smartlink?.state === "online");

		const link = smartlinkStateDisplay(device.smartlink);
		setHl202Badge(summaryMqttNode, link.tone, link.label);
		if (device.smartlink?.generation != null) {
			summaryGenNode.textContent = `gen: ${device.smartlink.generation}`;
			summaryGenNode.hidden = false;
		} else {
			summaryGenNode.hidden = true;
		}
		if (device.smartlink?.state === "online") {
			deviceWarning.hidden = true;
		} else {
			const reason = device.smartlink?.reason ? ` ${device.smartlink.reason}` : "";
			deviceWarning.textContent = `${_("SmartLink session is not online. Live capability queries are unavailable until the link is established.")}${reason}`;
			deviceWarning.hidden = false;
		}
		applyTabVisibility();
	};

	const reload = async (showLoading = true): Promise<void> => {
		refresh.disabled = true;
		if (showLoading) status.textContent = _("Loading devices…");
		try {
			const response = await listSubGateways();
			const parsedDevices = response.devices;

			currentDevices = parsedDevices;

			// Compare fingerprint before rebuilding select options to avoid destroying open menu
			const fingerprint = parsedDevices
				.map(
					(d) =>
						`${d.adapter}:${d.optical_sn}:${d.onu_id}:${d.model}:${d.optical_online}:${d.can_execute}:${d.report_revision}:${d.mqtt?.binding_generation}:${d.smartlink?.state}:${d.smartlink?.generation}:${d.name ?? ""}`,
				)
				.join("|");

			if (fingerprint !== previousDeviceFingerprint) {
				previousDeviceFingerprint = fingerprint;
				const previousVal = select.value;
				select.replaceChildren(
					...parsedDevices.map((d) => (
						<option value={deviceKey(d)}>
							{text(`${d.model} / ${d.optical_sn} / ONU ${d.onu_id} — ${deviceSummary(d)}`)}
						</option>
					)),
				);
				const firstDevice = parsedDevices[0];
				if (firstDevice) {
					select.value = parsedDevices.some((d) => deviceKey(d) === previousVal)
						? previousVal
						: deviceKey(firstDevice);
				}
			}

			status.textContent = parsedDevices.length
				? _("Select a device to inspect reports, capabilities and operations.")
				: _("No sub-gateway devices were found.");

			// Update diagnostics sources
			sourcesPre.textContent = JSON.stringify(response.sources, null, 2);
			const previousSource = sourceSelect.value;
			const observations: { mqtt_mac: string; binding_generation: string }[] = [];
			sourceSelect.replaceChildren();
			for (const src of response.sources) {
				observations.push({ mqtt_mac: src.mqtt_mac, binding_generation: src.binding_generation });
				sourceSelect.append(
					<option value={src.mqtt_mac}>{text(`${src.mqtt_mac} — ${String(src.reason)}`)}</option>,
				);
			}
			sourceTargets = observations;
			if (observations.some((s) => s.mqtt_mac === previousSource)) {
				sourceSelect.value = previousSource;
			}
			sourceRead.disabled = observations.length === 0;

			show();

			// Auto refresh report if revision changed (HL202 MQTT devices only)
			const selectedDev = parsedDevices.find((d) => deviceKey(d) === select.value);
			if (
				selectedDev?.adapter === "hl202-mqtt" &&
				selectedDev.can_execute &&
				selectedDev.mqtt &&
				selectedDev.report_revision !== null &&
				`${selectedDev.optical_sn}:${selectedDev.mqtt.binding_generation}:${selectedDev.report_revision}` !==
					reportRevision &&
				!isBusy()
			) {
				reportRevision = `${selectedDev.optical_sn}:${selectedDev.mqtt.binding_generation}:${selectedDev.report_revision}`;
				void reportCtrl.refresh();
			}
		} catch (cause: unknown) {
			currentDevices = [];
			show();
			status.textContent = cause instanceof Error ? cause.message : _("Request failed");
		} finally {
			refresh.disabled = false;
		}
	};

	select.addEventListener("change", show);

	sourceRead.addEventListener("click", () => {
		const target = sourceTargets.find((s) => s.mqtt_mac === sourceSelect.value);
		sourceDetails.replaceChildren();
		if (target) {
			const panel = createReportPanel();
			panel.setTarget(target);
			sourceDetails.append(panel.element);
			void panel.refresh(target);
		}
	});

	refresh.addEventListener("click", () => {
		void reload();
	});

	void reload();

	const root = (
		<div class="cbi-map fttr-view hl202-management">
			<ViewStyle styles={[tokensCss, badgeCss, hl202Css]} />
			<PageHeader title={_("Sub-gateway extended capability management")} />
			<div class="cbi-section">
				<div style="display:flex;align-items:center;flex-wrap:wrap;gap:10px">
					<label htmlFor="hl202-device" style="display:flex;align-items:center;gap:8px">
						<strong>{_("Sub-gateway device")}:</strong>
						{select}
					</label>
					{refresh}
				</div>
				{status}
				{deviceOverviewCard}
				{smartlinkCtrl.actionBar}
			</div>
			{tabHost}
			{panelsContainer}
		</div>
	);

	// Self-terminating chain: once the view is detached no further timer is
	// scheduled, so no L.Poll.remove teardown is needed (this view has no destroy hook).
	const tick = async (): Promise<void> => {
		if (!root.isConnected) return;
		if (!isPageHidden()) await reload(false);
		if (root.isConnected) window.setTimeout(() => void tick(), 5000);
	};

	window.setTimeout(() => void tick(), 5000);
	return root;
}

const view = L.view;
if (!("extend" in view) || typeof view.extend !== "function") throw new Error("LuCI view extension is unavailable");
const main: unknown = Reflect.apply(view.extend, view, [
	{
		load: () => loadWithDeviceTree(() => requirePage("hl202")),
		render: (data: Guarded<void>) =>
			data === MISSING_NODE ? missingNodePage(_("Sub-gateway extended capability management")) : renderPage(),
		handleSave: null,
		handleSaveApply: null,
		handleReset: null,
	},
]);

export { main };
