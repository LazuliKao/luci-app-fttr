// SPDX-License-Identifier: Apache-2.0

import type { DeviceMacHint } from "../../api/generated/types";
import { uciDefaults } from "../../api/generated/uci-defaults";
import type { PlatformInfoReply } from "../contracts/api";
import { adaptersFromCapabilities, type Capabilities } from "../contracts/capabilities";
import { platformOnu, platformOnuLabel } from "../contracts/platform";
import type { FttrStatus } from "../contracts/status";
import { authFields } from "./auth";
import { type DevicesWorkspaceHandle, renderDevicesWorkspace } from "./devices-workspace";
import { configData } from "./draft";
import {
	dynamicChoices,
	field,
	grid,
	guardRemoval,
	omitRuntimeDefault,
	preview,
	reference,
	tabchoice,
	tabfield,
	tabreference,
} from "./form";
import { nextSectionId, removeGroup } from "./operations";

interface ConnectedDevice {
	serial_number: string;
	model?: string;
	vendor?: string;
	state?: string;
	onu_id?: number;
}

function adapterFor(device?: ConnectedDevice, supported?: Set<string>): string {
	const vendor = device?.vendor || device?.serial_number.slice(0, 4);
	if (vendor === "HWTC" && (!supported || supported.has("hwtc"))) return "hwtc";
	if (device?.model?.startsWith("HL202") && (!supported || supported.has("hl202"))) return "hl202";
	if (
		(vendor === "STAR" || device?.model?.includes("SG631") || device?.serial_number.startsWith("STAR")) &&
		(!supported || supported.has("star"))
	) {
		return "star";
	}
	return "generic";
}

function selectionFor(
	device: ConnectedDevice | undefined,
	supported: {
		omci: Set<string>;
		bootstrap: Set<string>;
		provisioning: Set<string>;
	},
): { omci: string; bootstrap: string; provisioning: string } {
	const detected = adapterFor(device, supported.omci);
	const omci = supported.omci.has("auto") ? "auto" : detected;
	if (detected === "hl202" && supported.provisioning.has("hl202-mqtt")) {
		return { omci, bootstrap: "none", provisioning: "hl202-mqtt" };
	}
	if (detected === "hwtc" && supported.bootstrap.has("manual-acs") && supported.provisioning.has("hwtc-hw")) {
		return { omci, bootstrap: "manual-acs", provisioning: "hwtc-hw" };
	}
	return { omci, bootstrap: "none", provisioning: "none" };
}

export interface HostHints {
	getMACHints?: () => Array<[string, string]>;
	hosts?: Record<string, { name?: string; ipaddrs?: string[]; ip6addrs?: string[] }>;
}

/** Topology-observed MAC hints, keyed by uppercase optical SN. */
export type DeviceMacHintsBySn = Map<string, DeviceMacHint[]>;

function collectHostHints(hostHints?: HostHints): {
	names: Map<string, string>;
	ips: Map<string, string>;
} {
	const names = new Map<string, string>();
	const ips = new Map<string, string>();

	if (hostHints?.hosts) {
		for (const [key, info] of Object.entries(hostHints.hosts)) {
			const m = key.toLowerCase();
			if (info.name) names.set(m, info.name.replace(/\.lan$/i, ""));
			const firstIp = info.ipaddrs?.[0];
			if (firstIp) ips.set(m, firstIp);
		}
	}

	if (hostHints && typeof hostHints.getMACHints === "function") {
		for (const [rawMac, val] of hostHints.getMACHints()) {
			if (!rawMac || !val) continue;
			const m = rawMac.toLowerCase();
			if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(val)) {
				if (!ips.has(m)) ips.set(m, val);
			} else if (!names.has(m)) {
				names.set(m, val.replace(/\.lan$/i, ""));
			}
		}
	}

	return { names, ips };
}

function formatMacChoice(
	mac: string,
	fallbackHostname: string | null | undefined,
	names: Map<string, string>,
	ips: Map<string, string>,
): [string, string] {
	const formatted = mac.toLowerCase();
	const name = names.get(formatted) || fallbackHostname || "";
	const ip = ips.get(formatted) || "";

	let desc = "";
	if (name && ip) desc = `${name} · ${ip}`;
	else if (name) desc = name;
	else if (ip) desc = ip;

	return [formatted, desc ? `${formatted} (${desc})` : formatted];
}

function requestMacChoices(
	opticalSn: string,
	currentMac: string,
	hostHints?: HostHints,
	macHintsBySn?: DeviceMacHintsBySn,
): Array<[string, string]> {
	const choices: Array<[string, string]> = [["", _("Automatic")]];
	const { names, ips } = collectHostHints(hostHints);
	const seen = new Set<string>();

	const sn = opticalSn.trim().toUpperCase();
	const hints = sn ? macHintsBySn?.get(sn) : undefined;
	if (hints) {
		for (const hint of hints) {
			const mac = hint.mac.toLowerCase();
			if (!mac || seen.has(mac)) continue;
			seen.add(mac);
			choices.push(formatMacChoice(mac, hint.hostname, names, ips));
		}
	}

	const current = currentMac.trim().toLowerCase();
	if (current && !seen.has(current)) {
		choices.push(formatMacChoice(current, "", names, ips));
	}

	return choices;
}

type ModalGrid = LuCI.form.GridSection & {
	handleModalSave(event: Event | null): Promise<void>;
	handleModalCancel(event: Event | null): Promise<void>;
};

export function addDevices(
	section: LuCI.form.AbstractSection,
	connected: ConnectedDevice[],
	platform: PlatformInfoReply,
	pinning?: FttrStatus["onu_pinning"],
	capabilities?: Capabilities,
	hostHints?: HostHints,
	macHintsBySn?: DeviceMacHintsBySn,
): DevicesWorkspaceHandle {
	const data = configData(section.map);
	const bySerial = new Map(connected.map((device) => [device.serial_number.toUpperCase(), device]));
	const supportedAdapters = {
		omci: new Set(adaptersFromCapabilities(capabilities, "omci").map(([key]) => key)),
		bootstrap: new Set(adaptersFromCapabilities(capabilities, "bootstrap").map(([key]) => key)),
		provisioning: new Set(adaptersFromCapabilities(capabilities, "provisioning").map(([key]) => key)),
	};
	const omciChoices = adaptersFromCapabilities(capabilities, "omci");
	const bootstrapChoices = adaptersFromCapabilities(capabilities, "bootstrap");
	const provisioningChoices = adaptersFromCapabilities(capabilities, "provisioning");
	const label = (serial: string): string => {
		const canonical = serial.toUpperCase();
		const device = bySerial.get(canonical);
		const configured = data
			.sections("fttr", "device")
			.find((item) => String(item.optical_sn ?? "").toUpperCase() === canonical);
		const model = device?.model || String(configured?.model || _("Unknown model"));
		return `${model} · ${serial} · ${device?.state === "o5_operation" ? _("Connected") : _("Offline")}${device?.onu_id != null ? ` · ONU ${device.onu_id}` : ""}`;
	};
	const assignment = (group: string): string => {
		if (!group) return _("No group");
		if (!data.get("fttr", group)) return _("Missing group: %s").format(group);
		const template = String(data.get("fttr", group, "template") || "");
		return `${String(data.get("fttr", group, "name") || group)} · ${String(data.get("fttr", template, "name") || template || _("Missing template"))}`;
	};
	section.tab("devices", _("Devices & groups"));
	const groups = grid(section, "devices", "_groups", "group", _("Groups"), (s) => {
		preview(s, "_name", _("Group"), (id) => String(data.get("fttr", id, "name") || id));
		preview(s, "_template", _("Template"), (id) => {
			const template = String(data.get("fttr", id, "template") || "");
			return String(data.get("fttr", template, "name") || template || _("Missing template"));
		});
		preview(s, "_members", _("Devices"), (id) =>
			String(data.sections("fttr", "device").filter((row) => row.group === id).length),
		);
		field(s, L.form.Value, "name", _("Name")).modalonly = true;
		reference(s, "template", _("Template"), "template").modalonly = true;
	}) as ModalGrid;
	guardRemoval(groups, (id) => removeGroup(id, data));
	const supportsPinning = Boolean(pinning) || (pinning === undefined && platform.operations.onu_pinning);
	const devicesGrid = grid(section, "devices", "_devices", "device", _("Devices"), (s) => {
		preview(s, "_device", _("Device"), (id) => {
			const serial = String(data.get("fttr", id, "optical_sn") || "");
			return serial ? label(serial) : _("New device");
		});
		preview(s, "_assignment", _("Group / template"), (id) =>
			assignment(String(data.get("fttr", id, "group") || "")),
		);
		if (supportsPinning) {
			preview(s, "_active_pin", _("Active allocation"), (id) => {
				const sn = String(data.get("fttr", id, "optical_sn") || "");
				const active = pinning?.active[sn.toUpperCase()];
				const actual = connected.find(
					(device) => device.serial_number.toUpperCase() === sn.toUpperCase(),
				)?.onu_id;
				const desired = data.get("fttr", id, "onu_id");
				const pending = (desired == null || desired === "" ? undefined : Number(desired)) !== active;
				return [
					actual != null ? platformOnuLabel(platform, actual) : _("Not registered"),
					active != null
						? `${_("Reserved")}: ${platformOnuLabel(platform, active)}`
						: _("Automatic allocation"),
					pending ? _("Pending restart") : "",
				]
					.filter(Boolean)
					.join(" · ");
			});
		}

		s.tab("general", _("General Settings"));
		s.tab("cwmp", _("CWMP Settings"));
		s.tab("advanced", _("Advanced Settings"));
		s.tab("auth", _("ONU authentication"));
		authFields(s, true);

		const serial = tabfield(s, "general", L.form.ListValue, "optical_sn", _("Connected device"));
		serial.modalonly = true;
		serial.rmempty = false;
		serial.description = _(
			"Lists supported devices registered on the optical link, including devices that have not sent an ACS Inform. Devices already configured are omitted when adding a new device.",
		);
		const render = serial.renderWidget;
		serial.renderWidget = function (id, index, configured) {
			this.keylist = [];
			this.vallist = [];
			const current = String(data.get("fttr", id, "optical_sn") || "");
			const used = new Set(
				data
					.sections("fttr", "device")
					.filter((item) => item[".name"] !== id)
					.map((item) => String(item.optical_sn ?? "").toUpperCase()),
			);
			for (const device of connected)
				if (
					device.state === "o5_operation" &&
					!used.has(device.serial_number.toUpperCase()) &&
					device.serial_number.toUpperCase() !== current.toUpperCase()
				)
					this.value(device.serial_number, label(device.serial_number));
			if (current && !this.keylist.includes(current)) this.value(current, label(current));
			const selected = configured || current || this.keylist[0] || "";
			return render.call(this, id, index, selected);
		};
		serial.onchange = function (_event, id, value): void {
			const widget = this.section.getOption("connection_request_mac")?.getUIElement(id);
			if (!(widget instanceof L.ui.Dropdown)) return;
			const choices = requestMacChoices(String(value ?? this.formvalue(id) ?? ""), "", hostHints, macHintsBySn);
			widget.clearChoices(true);
			widget.addChoices(
				choices.map(([key]) => key),
				Object.fromEntries(choices),
			);
		};
		const omciAdapter = tabchoice(s, "general", "omci_adapter", _("OMCI adapter"), omciChoices);
		const bootstrapAdapter = tabchoice(s, "general", "bootstrap_adapter", _("ACS bootstrap"), bootstrapChoices);
		const provisioningAdapter = tabchoice(
			s,
			"general",
			"provisioning_adapter",
			_("Business provisioning"),
			provisioningChoices,
		);
		for (const option of [omciAdapter, bootstrapAdapter, provisioningAdapter]) {
			option.modalonly = true;
			option.rmempty = false;
			option.retain = true;
		}
		const preferredAdapter = uciDefaults.device.omci_adapter;
		omciAdapter.default = supportedAdapters.omci.has(preferredAdapter) ? preferredAdapter : "generic";
		bootstrapAdapter.default = uciDefaults.device.bootstrap_adapter;
		provisioningAdapter.default = uciDefaults.device.provisioning_adapter;
		omciAdapter.description = _("Select the OMCI profile used to read and configure this device.");
		bootstrapAdapter.description = _(
			"Select how ACS settings are established. Bootstrap runs independently, including when business provisioning is disabled or uses MQTT.",
		);
		provisioningAdapter.description = _(
			"Select the transport and contract for business configuration. None disables business delivery only. ACS uses current CWMP reachability; bootstrap status is shown separately. Candidate contracts require discovery and verified write support.",
		);
		const openwrtOmciManaged = tabfield(
			s,
			"general",
			L.form.Flag,
			"openwrt_omci_managed",
			_("Allow OpenWrt OMCI writes"),
		);
		openwrtOmciManaged.modalonly = true;
		omitRuntimeDefault(openwrtOmciManaged, uciDefaults.device.openwrt_omci_managed);
		openwrtOmciManaged.rmempty = false;
		openwrtOmciManaged.retain = true;
		openwrtOmciManaged.depends("provisioning_adapter", "openwrt-omci");
		openwrtOmciManaged.description = _(
			"Enable staged configuration writes over the OpenWrt private OMCI channel. When disabled, openwrt-omci only reads and previews planned changes.",
		);
		const recommendation = s.taboption(
			"general",
			L.form.Button,
			"_recommend_adapters",
			_("Adapter recommendation"),
		);
		recommendation.modalonly = true;
		recommendation.inputtitle = _("Use recommended adapters");
		recommendation.onclick = function (_event, id) {
			const value = String(this.section.getOption("optical_sn")?.formvalue(id) ?? "");
			const selected = selectionFor(bySerial.get(value.toUpperCase()), supportedAdapters);
			for (const [key, adapter] of [
				["omci_adapter", selected.omci],
				["bootstrap_adapter", selected.bootstrap],
				["provisioning_adapter", selected.provisioning],
			] as const)
				this.section.getOption(key)?.getUIElement(id)?.setValue(adapter);
		};
		serial.validate = (id, value): boolean | string => {
			if (typeof value !== "string" || !value) return _("Select device.");
			return data
				.sections("fttr", "device")
				.some(
					(item) =>
						item[".name"] !== id && String(item.optical_sn ?? "").toUpperCase() === value.toUpperCase(),
				)
				? _("Device already configured.")
				: true;
		};
		for (const option of [omciAdapter, bootstrapAdapter, provisioningAdapter]) {
			const renderOption = option.renderWidget;
			option.renderWidget = function (id, index, configured) {
				const selected = configured || String(data.get("fttr", id, option.option) || "");
				if (selected && !this.keylist?.includes(String(selected)))
					this.value(String(selected), `${selected} (${_("unavailable")})`);
				return renderOption.call(this, id, index, selected || option.default);
			};
		}
		for (const [option, supported, message] of [
			[omciAdapter, supportedAdapters.omci, _("Selected OMCI adapter is unavailable in this build.")],
			[bootstrapAdapter, supportedAdapters.bootstrap, _("Selected ACS bootstrap is unavailable in this build.")],
			[
				provisioningAdapter,
				supportedAdapters.provisioning,
				_("Selected business provisioning option is unavailable in this build."),
			],
		] as const) {
			const fallback = String(option.default);
			option.validate = (_id, value): boolean | string =>
				supported.has(String(value || fallback)) ? true : message;
		}
		const group = tabreference(s, "general", "group", _("Group"), "group", true, (id) => {
			const options: Array<[string, string]> = [["", _("No group")]];
			for (const row of data.sections("fttr", "group")) options.push([row[".name"], assignment(row[".name"])]);
			const current = String(data.get("fttr", id, "group") || "");
			if (current && !options.some(([key]) => key === current)) options.push([current, assignment(current)]);
			return options;
		});
		group.modalonly = true;
		group.description = _(
			"The group determines the device's template. Only OpenWrt OMCI devices may have no group; without a group there is no template target.",
		);
		const validateGroup = group.validate;
		group.validate = function (id, value) {
			if (!value && this.section.getOption("provisioning_adapter")?.formvalue(id) !== "openwrt-omci")
				return _("Select an existing group.");
			return validateGroup.call(this, id, value);
		};
		if (supportsPinning) {
			const pin = tabchoice(
				s,
				"general",
				"onu_id",
				_("Fixed interface"),
				[
					["", _("Automatic allocation")],
					...(platform.platform_id === "fiberhome-an4475-g2"
						? Array.from({ length: 128 }, (_, onu_id) => ({ onu_id, interface: `fttr${onu_id + 1}` }))
						: platform.onus
					).map(({ onu_id, interface: ifname }): [string, string] => [
						String(onu_id),
						ifname ? `${ifname} · ONU-ID ${onu_id}` : `ONU-ID ${onu_id}`,
					]),
				],
				true,
			);
			pin.modalonly = true;
			pin.description = _(
				"Reserves this interface by optical serial number, even while offline. Changes take effect after restarting FTTR; Reload does not move registered devices.",
			);
			const pinCurrent: InstanceType<typeof L.form.Button> = s.taboption(
				"general",
				L.form.Button,
				"_pin_current",
				_("Use current interface"),
			);
			pinCurrent.modalonly = true;
			pinCurrent.inputtitle = _("Pin current interface");
			pinCurrent.inputstyle = "apply";
			pinCurrent.onclick = function (_event, id) {
				const selected = String(
					this.section.getOption("optical_sn")?.formvalue(id) ?? data.get("fttr", id, "optical_sn") ?? "",
				);
				const current = connected.find(
					(device) => device.serial_number.toUpperCase() === selected.toUpperCase(),
				);
				if (current?.state !== "o5_operation" || current.onu_id == null) {
					L.ui.addNotification(null, <p>{_("Select a registered O5 device first.")}</p>, "warning");
					return;
				}
				if (!platformOnu(platform, current.onu_id)) {
					L.ui.addNotification(
						null,
						<p>{_("The selected platform does not expose this ONU-ID as an available interface.")}</p>,
						"warning",
					);
					return;
				}
				this.section.getOption("onu_id")?.getUIElement(id)?.setValue(String(current.onu_id));
			};
			pin.validate = (id, value): boolean | string => {
				if (!value) return true;
				const selectedId = Number(value);
				if (
					!Number.isInteger(selectedId) ||
					(platform.platform_id === "fiberhome-an4475-g2"
						? selectedId < 0 || selectedId >= 128
						: !platformOnu(platform, selectedId))
				)
					return _("Select an ONU interface exposed by the selected platform.");
				return data.sections("fttr", "device").some((item) => {
					if (item[".name"] === id) return false;
					const other = pin.formvalue(item[".name"]) ?? item.onu_id;
					return other != null && String(other) === value;
				})
					? _("Interface already reserved by another device.")
					: true;
			};
		}
		const connectionRequest = tabfield(
			s,
			"cwmp",
			L.form.Flag,
			"connection_request",
			_("Supports Connection Request"),
		);
		connectionRequest.modalonly = true;
		omitRuntimeDefault(connectionRequest, uciDefaults.device.connection_request);
		connectionRequest.rmempty = false;
		connectionRequest.description = _(
			"Independent per device; enabled by default for all adapters. Enabled: on-demand sessions with periodic Inform enabled and an interval of at most 12 hours (backend default: 43200 seconds). Disabled: manually set PeriodicInformEnable to true and PeriodicInformInterval to at most 180 seconds; no interval is written automatically. Requires reachable CWMP, verified standard parameters, HTTP Digest support, a prior Inform with a ConnectionRequestURL and valid CPE credentials. Firmware support is not guaranteed. Acceptance is not proof of a session or completed RPCs.",
		);
		const requestUsername = tabfield(
			s,
			"cwmp",
			L.form.Value,
			"connection_request_username",
			_("CPE Connection Request username"),
		);
		requestUsername.modalonly = true;
		requestUsername.optional = true;
		requestUsername.rmempty = true;
		requestUsername.retain = true;
		requestUsername.depends("connection_request", "1");
		requestUsername.description = _(
			"Enter this CPE's existing Connection Request credentials, not the ACS inbound HTTP Basic credentials. No custom credential defaults are assumed.",
		);
		const requestPassword = tabfield(
			s,
			"cwmp",
			L.form.Value,
			"connection_request_password",
			_("CPE Connection Request password"),
		);
		requestPassword.modalonly = true;
		requestPassword.password = true;
		requestPassword.optional = true;
		requestPassword.rmempty = true;
		requestPassword.retain = true;
		requestPassword.depends("connection_request", "1");
		requestPassword.description = _(
			"Saved custom values are retained when Connection Requests are disabled. Leave these fields unchanged to preserve their saved values.",
		);
		const requestPort = tabfield(
			s,
			"cwmp",
			L.form.Value,
			"connection_request_port",
			_("CPE Connection Request port"),
			"port",
		);
		requestPort.modalonly = true;
		omitRuntimeDefault(requestPort, uciDefaults.device.connection_request_port);
		requestPort.rmempty = false;
		requestPort.retain = true;
		requestPort.depends("connection_request", "1");
		const requestPath = tabfield(
			s,
			"cwmp",
			L.form.Value,
			"connection_request_path",
			_("CPE Connection Request path"),
		);
		requestPath.modalonly = true;
		requestPath.optional = true;
		requestPath.rmempty = true;
		requestPath.retain = true;
		requestPath.depends("connection_request", "1");
		requestPath.description = _(
			"Optional path suffix of the Connection Request URL, e.g. /cwmp/cr. Empty (default) infers the path from the ConnectionRequestURL reported by the device in its Inform; the host always comes from the reported URL (or the resolved MAC below before Inform) and the configured port overrides its port.",
		);
		const requestMac = tabfield(
			s,
			"cwmp",
			L.form.Value,
			"connection_request_mac",
			_("CPE Connection Request MAC"),
			"macaddr",
		);
		requestMac.modalonly = true;
		requestMac.optional = true;
		requestMac.rmempty = true;
		requestMac.retain = true;
		requestMac.depends("connection_request", "1");
		requestMac.placeholder = _("Automatic");
		requestMac.description = _(
			"Optional management-interface MAC address (e.g. 00:11:22:33:44:55). Candidates are the MACs actually observed behind the selected ONU in the topology. When set, the backend resolves the CPE's IP from local DHCP leases or ARP and can initiate Connection Requests before the first Inform arrives.",
		);

		dynamicChoices(requestMac, function (id) {
			const sn = String(
				this.section.getOption("optical_sn")?.formvalue(id) ?? data.get("fttr", id, "optical_sn") ?? "",
			);
			const current = String(data.get("fttr", id, "connection_request_mac") || "");
			return requestMacChoices(sn, current, hostHints, macHintsBySn);
		});

		const cleanup = tabchoice(s, "advanced", "wifi_cleanup", _("Unconfigured WLANs"), [
			["disable", _("Disable (keep the WLAN object)")],
			["preserve", _("Leave unchanged")],
			["delete", _("Delete the WLAN object")],
		]);
		cleanup.modalonly = true;
		omitRuntimeDefault(cleanup, uciDefaults.device.wifi_cleanup);
		cleanup.description = _(
			"By default, extra WLANs are disabled and retained. Deleting objects is destructive and should only be selected deliberately.",
		);
		const cleanupReserved = tabfield(
			s,
			"advanced",
			L.form.Flag,
			"wifi_cleanup_reserved",
			_("Also clean up vendor-reserved WLANs"),
		);
		cleanupReserved.modalonly = true;
		omitRuntimeDefault(cleanupReserved, uciDefaults.device.wifi_cleanup_reserved);
		cleanupReserved.depends("wifi_cleanup", "disable");
		cleanupReserved.depends("wifi_cleanup", "delete");
		cleanupReserved.description = _(
			"Some models keep WLAN instances for vendor features such as mesh onboarding or quick pairing. They are excluded from the policy above by default; enable this only when those SSIDs must be removed or disabled as well.",
		);
	}) as ModalGrid;

	// Hide legacy GridSection tables while keeping them mounted so recovery.tsx
	// and native 4-tab device/group modals continue to work unchanged.
	for (const option of section.children) {
		if (
			option instanceof L.form.SectionValue &&
			option.subsection instanceof L.form.GridSection &&
			(option.subsection.sectiontype === "group" || option.subsection.sectiontype === "device")
		) {
			option.render = () => Promise.resolve(<span hidden />);
		}
	}

	let pendingDiscoveredId: string | null = null;
	const workspace = renderDevicesWorkspace({
		section,
		deviceGrid: devicesGrid,
		connected,
		platform,
		pinning,
		supportsPinning,
		onConfigureDiscovered(serial, groupId) {
			if (section.map.readonly) return;
			const id = nextSectionId("device", data);
			const selected = selectionFor(bySerial.get(serial.toUpperCase()), supportedAdapters);
			data.add("fttr", "device", id);
			data.set("fttr", id, "optical_sn", serial);
			data.set("fttr", id, "omci_adapter", selected.omci);
			data.set("fttr", id, "bootstrap_adapter", selected.bootstrap);
			data.set("fttr", id, "provisioning_adapter", selected.provisioning);
			if (groupId) data.set("fttr", id, "group", groupId);
			pendingDiscoveredId = id;
			void devicesGrid.renderMoreOptionsModal(id);
		},
	});

	const origGroupSave = groups.handleModalSave;
	if (typeof origGroupSave === "function") {
		groups.handleModalSave = async function (event) {
			await origGroupSave.call(this, event);
			workspace.refresh();
		};
	}

	const origDeviceSave = devicesGrid.handleModalSave;
	if (typeof origDeviceSave === "function") {
		devicesGrid.handleModalSave = async function (event) {
			await origDeviceSave.call(this, event);
			pendingDiscoveredId = null;
			workspace.refresh();
		};
	}

	const origDeviceCancel = devicesGrid.handleModalCancel;
	if (typeof origDeviceCancel === "function") {
		devicesGrid.handleModalCancel = async function (event) {
			const pending = pendingDiscoveredId;
			pendingDiscoveredId = null;
			await origDeviceCancel.call(this, event);
			if (pending && data.get("fttr", pending)) data.remove("fttr", pending);
			workspace.refresh();
		};
	}

	const mount = section.taboption("devices", L.form.DummyValue, "_devices_workspace", "");
	mount.rawhtml = true;
	mount.renderWidget = () => workspace.element;

	return workspace;
}
