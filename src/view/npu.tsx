// SPDX-License-Identifier: Apache-2.0

import { uciDefaults } from "../api/generated/uci-defaults";
import { isPageHidden } from "../visibility";
import badgeCss from "./components/badge.scss?inline";
import { type Guarded, loadWithDeviceTree, MISSING_NODE, missingNodePage } from "./components/device-tree";
import { fttrUrl } from "./components/navigation";
import { PageHeader } from "./components/page-header";
import { ViewStyle } from "./components/view-style";
import { getNetworkDevices, getNpuStatus, getPlatformInfo, setNpu } from "./contracts/api";
import type { NpuStatus } from "./contracts/status";
import npuCss from "./npu.scss?inline";
import {
	directionMaskText,
	enginePathLabel,
	exactCounter,
	maskText,
	resolveEnginePath,
	splitNpuNotices,
} from "./npu-data";
import tokensCss from "./styles/tokens.scss?inline";

function row(label: string, value: string | number | HTMLElement): HTMLElement {
	return (
		<div class="fttr-npu-row">
			<span>{label}</span>
			<strong>{value}</strong>
		</div>
	);
}

function flag(value: boolean, valid: boolean | undefined, yes: string, no: string): HTMLElement {
	return (
		<span class={`fttr-npu-state ${valid === true ? (value ? "ready" : "pending") : ""}`}>
			{valid === true ? (value ? yes : no) : _("Unknown")}
		</span>
	);
}

function renderStatus(npu: NpuStatus): HTMLElement {
	if (!npu.supported)
		return (
			<div class="cbi-section">
				{_("NPU hardware acceleration is not compiled or unsupported on this target.")}
			</div>
		);
	const routed = npu.wan_upstream || npu.wan_downstream;
	const directionOnly = npu.admission_model === "direction_only";
	const admissionMask = routed ? npu.routed_offload_mask : npu.bridge_offload_mask;
	const admissionValid = directionOnly
		? npu.direction_mask_valid === true
		: routed
			? npu.routed_mask_valid
			: npu.mask_valid;
	const admitted = directionOnly ? npu.direction_mask !== 0 : admissionMask !== 0;
	const modes = [];
	if (routed) modes.push(directionOnly ? _("ONU/external offload") : _("WAN routed offload"));
	if (npu.onu_bridge) modes.push(_("ONU bridge offload"));
	const configuredMode = npu.config_valid ? modes.join(" + ") || _("None") : "—";
	const { warnings, cpuDirectCountersDisabled } = splitNpuNotices(npu);
	const resolvedEnginePath = resolveEnginePath(npu.engine_valid, npu.engine_attached, npu.engine_path);
	return (
		<div>
			{npu.sampled_at_ms === undefined ? (
				<p class="alert-message warning">
					{_("Backend reliability metadata is unavailable. Update fttrctl before trusting these readings.")}
				</p>
			) : null}
			{warnings.length ? (
				<div class="alert-message warning">
					<strong>{_("Some data sources are unavailable")}</strong>
					<ul>
						{warnings.map((error) => (
							<li>{error}</li>
						))}
					</ul>
				</div>
			) : null}
			{cpuDirectCountersDisabled ? (
				<div class="alert-message info" style="margin-bottom:14px">
					{_(
						"CPU direct (PPE) mode is active: hardware flow binding and packet forwarding operate directly through the PPE, while per-flow packet and byte counters are disabled in this kernel mode.",
					)}
				</div>
			) : null}
			<div class="fttr-npu-grid">
				<div class="cbi-section">
					<h3>{_("Engine and admission status")}</h3>
					{row(
						_("Saved configuration"),
						flag(npu.bridge_offload_enabled, npu.config_valid, _("Enabled"), _("Disabled")),
					)}
					{row(
						_("NPU engine"),
						flag(
							npu.engine_attached,
							npu.engine_valid,
							npu.engine_path === "cpu_direct" ? _("Initialized") : _("Attached"),
							_("Detached"),
						),
					)}
					{row(
						_("Engine path"),
						resolvedEnginePath ? (
							<span class={`fttr-npu-state ${resolvedEnginePath === "cpu_direct" ? "info" : "ready"}`}>
								{enginePathLabel(resolvedEnginePath)}
							</span>
						) : (
							"—"
						),
					)}
					{row(
						directionOnly ? _("Direction admission") : _("Port admission"),
						flag(admitted, admissionValid, _("Admitted"), _("Not admitted")),
					)}
					{row(_("Configured mode"), configuredMode)}
					{row(_("Managed bridge"), npu.config_valid ? npu.bridge : "—")}
					{directionOnly
						? row(
								_("Direction admission mask"),
								directionMaskText(npu.direction_mask, npu.direction_mask_valid),
							)
						: row(_("Bridge offload mask"), maskText(npu.bridge_offload_mask, npu.mask_valid))}
					{row(
						directionOnly ? _("Eligible ports") : _("Admitted ports"),
						admissionValid && (!directionOnly || npu.config_valid)
							? npu.active_ports.join(", ") || _("None")
							: "—",
					)}
					{row(_("Firewall hooks"), flag(npu.fw4_hooks_ready, npu.hooks_valid, _("Ready"), _("Not ready")))}
					{directionOnly
						? null
						: row(_("Routed offload mask"), maskText(npu.routed_offload_mask, npu.routed_mask_valid))}
					{row(
						directionOnly ? _("PPE debug logging") : _("Driver debug logging"),
						flag(npu.bridge_offload_debug, npu.debug_valid, _("Enabled"), _("Disabled")),
					)}
					<p class="fttr-npu-note">
						{_(
							"Admission allows eligible traffic to bind; it does not prove that packets are currently hardware-forwarded. The switch controls FTTR bridge and WAN admission, not the entire NPU or firewall offloading for other interfaces.",
						)}
					</p>
				</div>
				<div class="cbi-section">
					<h3>{_("PPE flow snapshot")}</h3>
					{row(_("Bound hardware flows"), npu.flows_valid ? npu.bound_entries : "—")}
					{row(_("Current non-empty FOE entries"), npu.entries_valid ? npu.total_entries : "—")}
					{row(_("Current bound-flow packets"), exactCounter(npu.total_packets_exact, npu.counters_valid))}
					{row(_("Current bound-flow bytes"), exactCounter(npu.total_bytes_exact, npu.counters_valid))}
					<p class="fttr-npu-note">
						{_(
							"Source: PPE debugfs bind/entries and driver sysfs. These are global PPE snapshots, not FTTR-only totals or table capacity. Reads are sequential, not atomic.",
						)}
					</p>
					<p class="fttr-npu-note">
						{npu.engine_path === "cpu_direct" && !npu.counters_valid
							? _(
									"Per-flow packet and byte counters are disabled in CPU direct (PPE) mode; bound flow counts and active flow entries still reflect active hardware offload. — means unavailable, not zero.",
								)
							: _(
									"Counters cover only currently bound flows and may decrease when flows expire. Driver-exported zeroes are not proof of no traffic. AN7581 native L2B counters are unavailable; — means unavailable, not zero.",
								)}
					</p>
				</div>
			</div>
			<div class="cbi-section">
				<h3>{_("Active hardware offload flows (PPE FOE Bound)")}</h3>
				{!npu.flows_valid ? (
					<p>{_("Flow table is unavailable. A failed read must not be interpreted as an empty table.")}</p>
				) : npu.bound_flows.length === 0 ? (
					<p>{_("No bound hardware flows in this snapshot.")}</p>
				) : (
					<div style="overflow-x:auto">
						<table class="table fttr-npu-flows">
							<thead>
								<tr>
									{[
										_("Index"),
										_("Type"),
										_("Original endpoints"),
										_("Translated endpoints"),
										_("Ethernet / MAC"),
										_("VLAN"),
										_("Packets"),
										_("Bytes"),
									].map((label) => (
										<th>{label}</th>
									))}
								</tr>
							</thead>
							<tbody>
								{npu.bound_flows.map((flow) => (
									<tr>
										<td>
											<code>{flow.index}</code>
										</td>
										<td>{flow.pkt_type}</td>
										<td>
											<code>{flow.orig_tuple || "—"}</code>
										</td>
										<td>
											<code>{flow.new_tuple || "—"}</code>
										</td>
										<td>
											<code>{flow.eth || "—"}</code>
										</td>
										<td>{flow.vlan || "—"}</td>
										<td>
											{exactCounter(
												flow.packets_exact,
												flow.counters_valid && npu.engine_valid && npu.engine_attached,
											)}
										</td>
										<td>
											{exactCounter(
												flow.bytes_exact,
												flow.counters_valid && npu.engine_valid && npu.engine_attached,
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>
		</div>
	);
}

function renderPage(): HTMLElement {
	let latest: NpuStatus | undefined;
	let busy = false;
	let dirty = false;
	let revision = 0;
	let lastReceived = 0;
	let inFlight: Promise<void> | undefined;
	let uiModule: typeof LuCI.ui | undefined;
	let dropdownWidget: LuCI.ui.Dropdown | undefined;
	const bridgeChoices: Record<string, string> = {
		[uciDefaults.offload.bridge || "br-lan"]: uciDefaults.offload.bridge || "br-lan",
	};
	const enabled = (
		<input
			id="fttr-npu-enabled"
			type="checkbox"
			disabled
			onchange={() => {
				dirty = true;
			}}
		/>
	) as HTMLInputElement;
	const bridge = (
		<input
			id="fttr-npu-bridge"
			type="text"
			class="cbi-input-text"
			placeholder={uciDefaults.offload.bridge}
			maxLength={15}
			disabled
			oninput={() => {
				dirty = true;
			}}
		/>
	) as HTMLInputElement;
	const bridgeWrap = <div class="fttr-npu-input-wrap">{bridge}</div>;

	const updateBridgeChoices = (newDevices?: Record<string, unknown>, currentBridge?: string) => {
		const defaultBridge = uciDefaults.offload.bridge || "br-lan";
		bridgeChoices[defaultBridge] = defaultBridge;
		if (currentBridge) {
			bridgeChoices[currentBridge] = currentBridge;
		}
		if (newDevices) {
			for (const devName of Object.keys(newDevices)) {
				if (devName.startsWith("br-") || devName.includes("br")) {
					bridgeChoices[devName] = devName;
				}
			}
		}
	};

	const setupDropdown = async (currentBridge: string) => {
		if (typeof L.require !== "function") return;
		try {
			uiModule ??= await L.require("ui");
			const [netDevs, networkMod, widgetsMod] = await Promise.all([
				getNetworkDevices().catch(() => undefined),
				L.require("network").catch(() => undefined),
				L.require("tools.widgets").catch(() => undefined),
			]);
			if (networkMod && typeof networkMod.getDevices === "function") {
				const devs = await networkMod.getDevices().catch(() => []);
				for (const dev of devs || []) {
					const devName = typeof dev.getName === "function" ? dev.getName() : (dev as { name?: string }).name;
					if (devName && (devName.startsWith("br-") || devName.includes("br"))) {
						bridgeChoices[devName] = devName;
					}
				}
			}
			const widgetsHelper = widgetsMod as unknown as { getDevices?: (net: unknown) => string[] } | undefined;
			if (widgetsHelper && typeof widgetsHelper.getDevices === "function") {
				const devNames = widgetsHelper.getDevices(networkMod);
				for (const devName of devNames || []) {
					if (devName && (devName.startsWith("br-") || devName.includes("br"))) {
						bridgeChoices[devName] = devName;
					}
				}
			}
			updateBridgeChoices(netDevs, currentBridge);

			if (uiModule?.Dropdown && !dropdownWidget) {
				dropdownWidget = new uiModule.Dropdown(currentBridge || uciDefaults.offload.bridge, bridgeChoices, {
					id: "fttr-npu-bridge",
					create: true,
					optional: false,
					custom_placeholder: _("Custom bridge interface…"),
					select_placeholder: uciDefaults.offload.bridge,
				});
				const renderedNode = dropdownWidget.render() as HTMLElement;
				renderedNode.addEventListener("widget-change", () => {
					dirty = true;
				});
				renderedNode.addEventListener("change", () => {
					dirty = true;
				});
				bridgeWrap.replaceChildren(renderedNode);
			} else if (dropdownWidget) {
				dropdownWidget.clearChoices();
				dropdownWidget.addChoices(Object.keys(bridgeChoices), bridgeChoices);
				dropdownWidget.setValue(currentBridge || uciDefaults.offload.bridge);
			}
		} catch (error) {
			console.warn("Failed to initialize LuCI ui.Dropdown for bridge selection", error);
		}
	};

	const feedback = <p aria-live="polite" class="fttr-npu-feedback" />;
	const direction = (id: string) =>
		(
			<input
				id={id}
				type="checkbox"
				disabled
				onchange={() => {
					dirty = true;
				}}
			/>
		) as HTMLInputElement;
	const wanUpstream = direction("fttr-npu-wan-upstream");
	const wanDownstream = direction("fttr-npu-wan-downstream");
	const onuBridge = direction("fttr-npu-onu-bridge");
	const upstreamLabel = <span class="fttr-npu-label-text" />;
	const downstreamLabel = <span class="fttr-npu-label-text" />;
	const upstreamDescription = <div class="cbi-value-description fttr-npu-card-desc" />;
	const downstreamDescription = <div class="cbi-value-description fttr-npu-card-desc" />;
	const firewallDescription = <span />;
	const showDirectionLabels = (directionOnly: boolean) => {
		upstreamLabel.textContent = directionOnly
			? _("Enable ONU to external offload")
			: _("Enable WAN upstream offload (experimental)");
		downstreamLabel.textContent = directionOnly
			? _("Enable external to ONU offload")
			: _("Enable WAN downstream offload (experimental)");
		upstreamDescription.textContent = directionOnly
			? _("FTTR ONU to a non-FTTR port, including Ethernet on the same bridge")
			: _("FTTR ONU → WAN NAT44 and routed hardware acceleration");
		downstreamDescription.textContent = directionOnly
			? _("A non-FTTR port to an FTTR ONU, including Ethernet on the same bridge")
			: _("WAN → FTTR ONU routed and inbound NAT hardware acceleration");
		firewallDescription.textContent = directionOnly
			? _(
					"Eligible traffic requires hardware flowtable hooks for its path. Saving here does not change firewall settings.",
				)
			: _(
					"WAN directions require software and hardware flow offloading in the firewall settings. Saving here does not change those global settings.",
				);
	};
	showDirectionLabels(false);
	const freshness = <p aria-live="polite">{_("Loading…")}</p>;
	const content = <div />;
	const save = (
		<button type="button" class="cbi-button cbi-button-apply" disabled>
			{_("Save NPU configuration")}
		</button>
	) as HTMLButtonElement;
	const refresh = (
		<button type="button" class="cbi-button cbi-button-action">
			{_("Refresh")}
		</button>
	) as HTMLButtonElement;
	const controls = (): void => {
		const unavailable =
			busy ||
			!L.hasViewPermission() ||
			!latest?.supported ||
			latest.config_valid !== true ||
			!lastReceived ||
			Date.now() - lastReceived > 12000;
		enabled.disabled = bridge.disabled = save.disabled = unavailable;
		wanUpstream.disabled = wanDownstream.disabled = onuBridge.disabled = unavailable;
		refresh.disabled = busy || !!inFlight;

		if (typeof bridgeWrap?.querySelectorAll === "function") {
			bridgeWrap.querySelectorAll<HTMLInputElement>("input, select, button").forEach((el) => {
				el.disabled = unavailable;
			});
		}
	};
	const fetchStatus = async (): Promise<void> => {
		if (inFlight || busy) return inFlight;
		const token = revision;
		inFlight = (async () => {
			try {
				// A timed-out/late response can never overwrite a newer operation.
				let timer: ReturnType<typeof setTimeout> | undefined;
				const npu = await Promise.race([
					getNpuStatus(),
					new Promise<never>((_resolve, reject) => {
						timer = setTimeout(() => reject(new Error(_("NPU status request timed out"))), 10000);
					}),
				]).finally(() => clearTimeout(timer));
				if (token !== revision || busy) return;
				latest = npu;
				showDirectionLabels(npu.admission_model === "direction_only");
				lastReceived = Date.now();
				if (!dirty && npu.config_valid) {
					enabled.checked = npu.bridge_offload_enabled;
					bridge.value = npu.bridge;
					if (dropdownWidget) {
						dropdownWidget.setValue(npu.bridge);
					}
					wanUpstream.checked = npu.wan_upstream;
					wanDownstream.checked = npu.wan_downstream;
					onuBridge.checked = npu.onu_bridge;
				}
				void setupDropdown(npu.bridge);
				content.replaceChildren(renderStatus(npu));
				freshness.textContent = `${_("Last successful sample")}: ${npu.sampled_at_ms ? new Date(npu.sampled_at_ms).toLocaleString() : _("Unknown")} · ${_("Refresh interval: 3 seconds")}`;
			} catch (error) {
				if (token !== revision || busy) return;
				lastReceived = 0;
				// Remove old figures instead of leaving stale green indicators visible.
				content.replaceChildren(
					<p class="alert-message warning">
						{_("Live NPU data is unavailable. Previous readings are stale.")}
					</p>,
				);
				freshness.textContent = `${_("Refresh failed")}: ${String(error)}`;
			} finally {
				inFlight = undefined;
				controls();
			}
		})();
		controls();
		return inFlight;
	};
	refresh.onclick = () => {
		void fetchStatus();
	};
	save.onclick = async () => {
		if (save.disabled || busy) return;
		let name = bridge.value.trim();
		if (dropdownWidget) {
			const val = dropdownWidget.getValue();
			const raw = Array.isArray(val) ? val[0] : val;
			name = String(raw || "").trim();
		}
		const requestedEnabled = enabled.checked;
		const requestedUpstream = wanUpstream.checked;
		const requestedDownstream = wanDownstream.checked;
		const requestedOnuBridge = onuBridge.checked;
		let saved = false;
		if (!/^[a-zA-Z0-9_.-]{1,15}$/.test(name)) {
			feedback.textContent = _(
				"Use a bridge interface name of 1–15 letters, digits, dots, underscores or hyphens.",
			);
			return;
		}
		busy = true;
		revision++;
		controls();
		feedback.textContent = _("Saving…");
		try {
			const reply = await setNpu({
				enabled: requestedEnabled,
				bridge: name,
				wan_upstream: requestedUpstream,
				wan_downstream: requestedDownstream,
				onu_bridge: requestedOnuBridge,
			});
			if (reply.status !== "success") throw new Error(reply.error || _("Failed to save NPU configuration"));
			dirty = false;
			saved = true;
			feedback.textContent = _(
				"Configuration saved. Waiting for driver admission readback; enabling may take several seconds and requires eligible ports and firewall policy.",
			);
		} catch (error) {
			feedback.textContent = `${_("NPU configuration failed")}: ${String(error)}`;
		} finally {
			await inFlight;
			busy = false;
			await fetchStatus();
			if (
				saved &&
				(!lastReceived ||
					!latest?.config_valid ||
					latest.bridge !== name ||
					latest.bridge_offload_enabled !== requestedEnabled ||
					latest.wan_upstream !== requestedUpstream ||
					latest.wan_downstream !== requestedDownstream ||
					latest.onu_bridge !== requestedOnuBridge)
			) {
				feedback.textContent = _(
					"Save returned success, but configuration readback could not be confirmed. Refresh before retrying.",
				);
			}
			controls();
		}
	};
	const root = (
		<div class="cbi-map fttr-view fttr-npu">
			<ViewStyle styles={[tokensCss, badgeCss, npuCss]} />
			<PageHeader title={_("NPU hardware acceleration")} />
			<div class="cbi-section">
				<h3>{_("NPU configuration")}</h3>

				<div class="fttr-npu-card">
					<div class="fttr-npu-field-row">
						<div>
							<label class="fttr-npu-checkbox-label" htmlFor="fttr-npu-enabled">
								{enabled}
								<span class="fttr-npu-label-text">{_("Enable FTTR hardware offload")}</span>
							</label>
							<div class="cbi-value-description fttr-npu-card-desc">
								{_("Master switch for FTTR port NPU hardware acceleration admission")}
							</div>
						</div>
					</div>
					<div class="fttr-npu-field-row fttr-npu-bridge-row">
						<label class="fttr-npu-label-text" htmlFor="fttr-npu-bridge">
							<span>{_("Bridge interface")}</span>
							<div class="cbi-value-description" style="font-weight:normal;margin-top:2px">
								{_("Managed bridge interface for FTTR logical devices (default: %s)").replace(
									"%s",
									uciDefaults.offload.bridge,
								)}
							</div>
						</label>
						{bridgeWrap}
					</div>
				</div>

				<div class="fttr-npu-dir-header">
					<h4>{_("Directional offload modes")}</h4>
				</div>
				<div class="fttr-npu-dir-grid">
					<div class="fttr-npu-dir-card">
						<label class="fttr-npu-checkbox-label" htmlFor="fttr-npu-wan-upstream">
							{wanUpstream}
							{upstreamLabel}
						</label>
						{upstreamDescription}
					</div>
					<div class="fttr-npu-dir-card">
						<label class="fttr-npu-checkbox-label" htmlFor="fttr-npu-wan-downstream">
							{wanDownstream}
							{downstreamLabel}
						</label>
						{downstreamDescription}
					</div>
					<div class="fttr-npu-dir-card">
						<label class="fttr-npu-checkbox-label" htmlFor="fttr-npu-onu-bridge">
							{onuBridge}
							<span class="fttr-npu-label-text">{_("Enable ONU bridge offload")}</span>
						</label>
						<div class="cbi-value-description fttr-npu-card-desc">
							{_("Layer 2 hardware bridging between FTTR ONUs on the same bridge")}
						</div>
					</div>
				</div>

				<div class="fttr-npu-notes-box">
					<p class="fttr-npu-note">
						<strong>{_("Firewall requirements")}: </strong>
						{firewallDescription}
					</p>
				</div>

				<div class="fttr-npu-actions">
					{save} {refresh}
				</div>
				{feedback}
			</div>
			{freshness}
			{content}
		</div>
	);
	void fetchStatus();
	L.Poll.add(async () => {
		if (!root.isConnected || isPageHidden()) return;
		if (lastReceived && Date.now() - lastReceived > 12000) {
			lastReceived = 0;
			content.replaceChildren(
				<p class="alert-message warning">{_("Live NPU data is unavailable. Previous readings are stale.")}</p>,
			);
			controls();
		}
		await fetchStatus();
	}, 3);
	return root;
}

const main = L.view.extend({
	async load(): Promise<Guarded<{ supported: boolean; platformId: string | null }>> {
		return loadWithDeviceTree(async () => {
			const platform = await getPlatformInfo();
			return { supported: platform.operations.npu_offload, platformId: platform.platform_id };
		});
	},
	render(data: Guarded<boolean | { supported: boolean; platformId: string | null }>): HTMLElement {
		if (data === MISSING_NODE) return missingNodePage(_("NPU"));
		const supported = typeof data === "boolean" ? data : data.supported;
		const platformId = typeof data === "boolean" ? null : data.platformId;
		if (!supported)
			return (
				<div class="cbi-map fttr-view fttr-npu">
					<ViewStyle styles={[tokensCss, badgeCss, npuCss]} />
					<PageHeader title={_("NPU")} />
					<div class="cbi-section">
						<p class="fttr-muted">
							{platformId === "tianyi-tyfza1"
								? _(
										"Airoha NPU acceleration does not apply to Realtek RTL9617C. Inspect RTL9617C L3FE flow offload and Taroko PE coprocessor status under Hardware status.",
									)
								: _("NPU hardware acceleration is not compiled or unsupported on this target.")}
						</p>
						{platformId === "tianyi-tyfza1" ? (
							<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
								<a class="cbi-button cbi-button-action" href={fttrUrl("hardware")}>
									{_("Open FTTR hardware status")}
								</a>
								<a class="cbi-button" href={L.url("admin", "network", "rtl9617c_pe")}>
									{_("Open PE Coprocessor Dashboard")}
								</a>
							</div>
						) : null}
					</div>
				</div>
			);
		return renderPage();
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,
});

export { main };
