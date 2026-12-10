// SPDX-License-Identifier: Apache-2.0

import { uciDefaults, uciPresets } from "../api/generated/uci-defaults";
import badgeCss from "./components/badge.scss?inline";
import { type Guarded, loadWithDeviceTree, MISSING_NODE, missingNodePage } from "./components/device-tree";
import { PageHeader } from "./components/page-header";
import { ViewStyle } from "./components/view-style";
import { addAuth } from "./config/auth";
import { addBasic } from "./config/basic";
import { addDevices } from "./config/devices";
import { openRecovery } from "./config/recovery";
import { saveConfiguration } from "./config/save";
import { addServices } from "./config/services";
import type { PlatformInfoReply } from "./contracts/api";
import { checkConfig, getPlatformInfo, getStatus, reloadConfig, restartService } from "./contracts/api";
import { type Capabilities, getCapabilities } from "./contracts/capabilities";
import type { ConfigCheck } from "./contracts/provisioning";
import type { FttrStatus, SubGateway } from "./contracts/status";
import tokensCss from "./styles/tokens.scss?inline";

const view = L.view;
const uci = L.uci;
const form = L.form;

function addMissingSection(type: string, values: Record<string, string | readonly string[]>, id = type): void {
	if (uci.sections("fttr", type).length) return;
	uci.add("fttr", type, id);
	for (const [key, value] of Object.entries(values)) {
		uci.set("fttr", id, key, typeof value === "string" ? value : [...value]);
	}
}

async function command<T>(
	fn: () => Promise<T>,
	output: HTMLElement,
	onResult?: (result: T | { error: string }) => void,
): Promise<void> {
	try {
		const result = await fn();
		output.hidden = false;
		output.textContent = JSON.stringify(result, null, 2);
		onResult?.(result);
	} catch (error) {
		output.hidden = false;
		output.textContent = String(error);
		onResult?.({ error: String(error) });
	}
}

type InitialCheck = {
	error?: string;
	connectedDevices: SubGateway[];
	pinning?: FttrStatus["onu_pinning"];
	downstream?: FttrStatus["downstream"];
	npu?: FttrStatus["npu"];
	capabilities?: Capabilities;
	platform: PlatformInfoReply;
};

const fallbackPlatform: PlatformInfoReply = {
	schema_version: 1,
	selection: "selected",
	platform_id: "unknown",
	vendor: "Unknown",
	model: "Unknown",
	onus: [],
	operations: {
		optical_control: false,
		transceiver_telemetry: false,
		fpga_diagnostics: false,
		bosa_diagnostics: false,
		calibration_profile: null,
		npu_offload: false,
		omci_mib: false,
		downstream_fec: false,
	},
};

const main = view.extend({
	async load(): Promise<Guarded<InitialCheck>> {
		return loadWithDeviceTree(async () => {
			let capabilities: Capabilities | undefined;
			let capabilityError: string | undefined;
			try {
				capabilities = await getCapabilities();
			} catch (error) {
				capabilityError = String(error instanceof Error ? error.message : error);
			}
			if (capabilities && !capabilities.pages.config) {
				throw new Error(_("This page is not supported by the installed FTTR build."));
			}
			const [platformResult] = await Promise.all([
				getPlatformInfo().catch((error: unknown) => ({
					error: String(error instanceof Error ? error.message : error),
				})),
				uci.load("fttr"),
			]);
			const platform = "error" in platformResult ? fallbackPlatform : platformResult;
			addMissingSection("acs", uciPresets.acs);
			if (platform.platform_id === "fiberhome-an4475-g2") addMissingSection("fiberhome", uciDefaults.fiberhome);
			addMissingSection("provisioning", uciPresets.provisioning);
			addMissingSection("management", uciPresets.management);
			addMissingSection("mqtt_bridge", uciDefaults.mqtt_bridge);
			addMissingSection("acs_bridge", uciDefaults.acs_bridge);
			addMissingSection("omci_auth", uciPresets.omci_auth, "omci_auth_global");
			const [check, status] = capabilityError
				? [{ error: capabilityError }, { sub_gateways: [] as SubGateway[] }]
				: await Promise.all([
						checkConfig().catch((error: unknown) => ({ error: String(error) })),
						getStatus().catch((error: unknown) => ({ error: String(error), sub_gateways: [] })),
					]);
			return {
				error:
					capabilityError ||
					("error" in platformResult ? platformResult.error : undefined) ||
					("error" in check ? check.error : undefined) ||
					("error" in status ? status.error : undefined),
				connectedDevices: status.sub_gateways,
				pinning: "onu_pinning" in status ? status.onu_pinning : undefined,
				downstream: "downstream" in status ? status.downstream : undefined,
				npu: "npu" in status ? status.npu : undefined,
				capabilities,
				platform,
			};
		});
	},
	async render(initialCheck: Guarded<InitialCheck>): Promise<Node> {
		if (initialCheck === MISSING_NODE) {
			this.handleSaveApply = null;
			this.handleSave = null;
			this.handleReset = null;
			return missingNodePage(_("FTTR configuration"));
		}
		const map = new form.Map("fttr");
		const section = map.section(form.NamedSection, "acs", "acs");
		section.addremove = false;
		section.anonymous = false;

		const globalId = uci.sections("fttr", "provisioning")[0]?.[".name"] ?? "provisioning";
		addBasic(section, _("Basic"), globalId, initialCheck.platform, initialCheck.capabilities, initialCheck);
		addAuth(section);
		addDevices(
			section,
			initialCheck.connectedDevices ?? [],
			initialCheck.platform,
			initialCheck.pinning,
			initialCheck.capabilities,
		);
		addServices(section);
		// The inherited Save & Apply handler calls this explicit page-save entry.
		this.handleSave = () => saveConfiguration(map, initialCheck.platform);

		const output = <pre class="fttr-code-block" aria-live="polite" hidden />;
		let checkNotification: Node | null = null;
		let backendError: string | undefined;
		const showCheck = (result: ConfigCheck | { error?: string }, notifySuccess = false): void => {
			backendError = "error" in result ? result.error : undefined;
			checkNotification?.parentNode?.removeChild(checkNotification);
			checkNotification = null;
			if (backendError) {
				checkNotification = L.ui.addNotification(
					_("FTTR configuration check failed"),
					<div>
						<p>{backendError}</p>
						<button
							class="cbi-button cbi-button-action"
							type="button"
							onclick={() => openRecovery(section, backendError)}
						>
							{_("Review and repair configuration")}
						</button>
					</div>,
					"error",
				);
			} else if (notifySuccess) {
				checkNotification = L.ui.addNotification(
					_("FTTR configuration check passed"),
					<p>{_("The applied FTTR configuration passed backend validation.")}</p>,
					"info",
				);
			}
		};
		showCheck(initialCheck);
		const actions = (
			<div class="cbi-section" style="margin-bottom:16px">
				<div style="display:flex;flex-wrap:wrap;gap:8px;margin:12px 0">
					<button
						class="cbi-button cbi-button-action"
						type="button"
						onclick={() => openRecovery(section, backendError)}
					>
						{_("Review and repair configuration")}
					</button>
					<button
						class="cbi-button cbi-button-action"
						type="button"
						onclick={() => command<ConfigCheck>(checkConfig, output, (result) => showCheck(result, true))}
					>
						{_("Check")}
					</button>
					<button
						class="cbi-button cbi-button-action"
						type="button"
						disabled={!L.hasViewPermission()}
						onclick={() =>
							command<ConfigCheck>(
								async () => {
									await reloadConfig();
									return await checkConfig();
								},
								output,
								(result) => showCheck(result, true),
							)
						}
					>
						{_("Reload")}
					</button>
					<button
						class="cbi-button cbi-button-negative"
						type="button"
						disabled={!L.hasViewPermission()}
						onclick={() => command(restartService, output)}
					>
						{_("Restart")}
					</button>
				</div>
				{output}
			</div>
		);
		const renderedMap = await map.render();
		return (
			<div class="cbi-map fttr-view fttr-config">
				<ViewStyle styles={[tokensCss, badgeCss]} />
				<PageHeader title={_("FTTR configuration")} />
				{actions}
				{renderedMap}
			</div>
		);
	},
});

export { main };
