// SPDX-License-Identifier: Apache-2.0

import { getFttrClient } from "../api/client";
import type { DeviceMacHint, DeviceSync } from "../api/generated/types";
import badgeCss from "./components/badge.scss?inline";
import { type Guarded, loadWithDeviceTree, MISSING_NODE, missingNodePage } from "./components/device-tree";
import { PageHeader } from "./components/page-header";
import { ViewStyle } from "./components/view-style";
import { addAuth } from "./config/auth";
import { addBasic } from "./config/basic";
import { addDevices, type DeviceMacHintsBySn, type HostHints } from "./config/devices";
import { createDraft, isolatedUci } from "./config/draft";
import { openRecovery } from "./config/recovery";
import { saveConfiguration } from "./config/save";
import { addServices } from "./config/services";
import templatesCss from "./config/templates.scss?inline";
import type { PlatformInfoReply } from "./contracts/api";
import { checkConfig, getPlatformInfo, getStatus, reloadConfig, restartService } from "./contracts/api";
import { type Capabilities, getCapabilities } from "./contracts/capabilities";
import type { ConfigCheck } from "./contracts/provisioning";
import type { FttrStatus, SubGateway } from "./contracts/status";
import tokensCss from "./styles/tokens.scss?inline";

const view = L.view;
const form = L.form;

const canWriteConfig = L.rpc.declare<boolean, [string, string, string]>({
	object: "session",
	method: "access",
	params: ["scope", "object", "function"],
	expect: { access: false },
});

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

/** Prefetch topology-observed MAC hints for each connected ONU serial. */
async function loadDeviceMacHints(devices: SubGateway[]): Promise<DeviceMacHintsBySn> {
	const serials = [...new Set(devices.map((device) => device.serial_number.trim().toUpperCase()).filter(Boolean))];
	const entries = await Promise.all(
		serials.map(async (serial): Promise<[string, DeviceMacHint[]]> => {
			try {
				const reply = await getFttrClient().getDeviceMacHints({ optical_sn: serial });
				return [serial, reply.macs ?? []];
			} catch {
				return [serial, []];
			}
		}),
	);
	return new Map(entries);
}

type InitialCheck = {
	transport: ReturnType<typeof isolatedUci>;
	error?: string;
	connectedDevices: SubGateway[];
	provisioningDevices: DeviceSync[];
	pinning?: FttrStatus["onu_pinning"];
	downstream?: FttrStatus["downstream"];
	npu?: FttrStatus["npu"];
	capabilities?: Capabilities;
	platform: PlatformInfoReply;
	readonly: boolean;
	hostHints?: HostHints;
	deviceMacHints: DeviceMacHintsBySn;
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
		onu_pinning: false,
		onu_reboot: false,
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
			const transport = isolatedUci();
			const [platformResult, hostHints, , writable] = await Promise.all([
				getPlatformInfo().catch((error: unknown) => ({
					error: String(error instanceof Error ? error.message : error),
				})),
				typeof L.require === "function"
					? L.require("network")
							.then((network: { getHostHints: () => Promise<HostHints> }) => network.getHostHints())
							.catch(() => undefined)
					: undefined,
				transport.load("fttr"),
				canWriteConfig("uci", "fttr", "write").catch(() => false),
			]);
			const platform = "error" in platformResult ? fallbackPlatform : platformResult;
			const [check, status] = capabilityError
				? [{ error: capabilityError }, { sub_gateways: [] as SubGateway[] }]
				: await Promise.all([
						checkConfig().catch((error: unknown) => ({ error: String(error) })),
						getStatus().catch((error: unknown) => ({ error: String(error), sub_gateways: [] })),
					]);
			const deviceMacHints = await loadDeviceMacHints(status.sub_gateways ?? []);
			return {
				transport,
				error:
					capabilityError ||
					("error" in platformResult ? platformResult.error : undefined) ||
					("error" in check ? check.error : undefined) ||
					("error" in status ? status.error : undefined),
				connectedDevices: status.sub_gateways,
				provisioningDevices: "provisioning" in status ? (status.provisioning?.devices ?? []) : [],
				pinning: "onu_pinning" in status ? status.onu_pinning : undefined,
				downstream: "downstream" in status ? status.downstream : undefined,
				npu: "npu" in status ? status.npu : undefined,
				capabilities,
				platform,
				readonly: !writable || !L.hasViewPermission(),
				hostHints,
				deviceMacHints,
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
		const draft = createDraft(initialCheck.readonly, initialCheck.transport, async (candidate) => {
			const result = await getFttrClient()
				.configCheckCandidate({ candidate })
				.catch(() => {
					throw new Error(
						_(
							"Could not validate this draft. Check that the FTTR service supports candidate validation and is running.",
						),
					);
				});
			if ("error" in result) throw new Error(result.error);
		});
		const map = draft.map;
		const section = map.section(form.NamedSection, draft.root, "_fttr_workspace");
		section.addremove = false;
		section.anonymous = false;

		addBasic(section, _("Basic"), initialCheck.platform, initialCheck.capabilities, initialCheck);
		addAuth(section);
		addDevices(
			section,
			initialCheck.connectedDevices ?? [],
			initialCheck.platform,
			initialCheck.pinning,
			initialCheck.capabilities,
			initialCheck.hostHints,
			initialCheck.deviceMacHints,
		);
		addServices(section, initialCheck.connectedDevices ?? [], initialCheck.provisioningDevices ?? []);
		// The inherited Save & Apply handler calls this explicit page-save entry.
		if (initialCheck.readonly) {
			this.handleSave = null;
			this.handleSaveApply = null;
			this.handleReset = null;
		} else {
			this.handleSave = () => saveConfiguration(map, draft.stage);
			this.handleReset = () => draft.reset();
		}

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
					<p>
						{_(
							"The configuration currently visible to the FTTR service passed validation. This check does not include the page draft.",
						)}
					</p>,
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
						disabled={initialCheck.readonly}
						onclick={() =>
							map
								.save(draft.check)
								.then(() => {
									L.ui.addNotification(
										_("Draft passed validation"),
										<p>
											{_(
												"The FTTR backend accepted the current draft. No configuration was saved.",
											)}
										</p>,
										"info",
									);
								})
								.catch(() => {})
						}
					>
						{_("Validate draft")}
					</button>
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
						{_("Check service configuration")}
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
		const root = (
			<div class="cbi-map fttr-view fttr-config">
				<ViewStyle styles={[tokensCss, badgeCss, templatesCss]} />
				<PageHeader title={_("FTTR configuration")} />
				{actions}
				{renderedMap}
			</div>
		) as HTMLElement;

		requestAnimationFrame(() => {
			setTimeout(() => autoOpenDeviceConfig(root), 50);
		});

		return root;
	},
});

function autoOpenDeviceConfig(container: HTMLElement): void {
	const hash = location.hash || "";
	const search = location.search || "";
	const match = hash.match(/(?:#|&)device=([^&]+)/i) || search.match(/(?:\?|&)device=([^&]+)/i);
	if (!match) return;

	const targetSn = match[1];
	if (!targetSn) return;
	const serial = decodeURIComponent(targetSn).trim().toUpperCase();
	if (!serial) return;

	const tabMenu = container.querySelector(".cbi-tabmenu");
	if (tabMenu) {
		const tabs = tabMenu.querySelectorAll<HTMLElement>("li");
		for (const li of Array.from(tabs)) {
			const tabAttr = li.getAttribute("data-tab");
			const textContent = li.textContent || "";
			if (tabAttr === "devices" || textContent.includes("Devices") || textContent.includes("设备")) {
				const link = li.querySelector<HTMLElement>("a") || li;
				link.click();
				break;
			}
		}
	}

	setTimeout(() => {
		const rows = container.querySelectorAll<HTMLElement>("tr, .cbi-section-table-row");
		let targetRow: HTMLElement | null = null;
		for (const row of Array.from(rows)) {
			if ((row.textContent || "").toUpperCase().includes(serial)) {
				targetRow = row;
				break;
			}
		}

		if (targetRow) {
			const editBtn = targetRow.querySelector<HTMLElement>(".cbi-button-edit, button.cbi-button-edit, button");
			if (editBtn) {
				editBtn.click();
				editBtn.scrollIntoView({ behavior: "smooth", block: "center" });
				return;
			}
		}

		const sections = container.querySelectorAll<HTMLElement>(".cbi-section");
		for (const sectionEl of Array.from(sections)) {
			const titleText = sectionEl.querySelector("h3")?.textContent || sectionEl.textContent || "";
			if (titleText.includes("Devices") || titleText.includes("设备")) {
				const addBtn = sectionEl.querySelector<HTMLElement>(".cbi-button-add, button.cbi-button-action");
				if (addBtn) {
					addBtn.click();
					setTimeout(() => {
						const selectEl = document.querySelector<HTMLSelectElement>("select[name$='optical_sn']");
						if (selectEl) {
							selectEl.value = serial;
							selectEl.dispatchEvent(new Event("change", { bubbles: true }));
						}
					}, 200);
					break;
				}
			}
		}
	}, 150);
}

export { main };
