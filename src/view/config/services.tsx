// SPDX-License-Identifier: Apache-2.0

import type { DeviceSync } from "../../api/generated/types";
import { uciDefaults, uciPresets } from "../../api/generated/uci-defaults";
import type { SubGateway } from "../contracts/status";
import { configData } from "./draft";
import { dynamicChoices, field, grid, guardRemoval, omitRuntimeDefault, preview, templateReference } from "./form";
import { list, serviceLabels, snapshot, templateRules, wifiChoices } from "./model";
import { bindEndpoint, removeTemplate } from "./operations";
import { renderTemplateWorkspace } from "./templates";
import { validatePriority, validateServiceList, validateTaggedPorts } from "./validation";
import { addWifi } from "./wifi";

type ModalGrid = LuCI.form.GridSection & {
	handleAdd(event: Event | null, name?: string): Promise<void>;
	handleModalSave?: (...args: unknown[]) => Promise<void>;
	handleModalCancel?: (...args: unknown[]) => Promise<void>;
};

export function addServices(
	section: LuCI.form.AbstractSection,
	connected: SubGateway[] = [],
	devices: DeviceSync[] = [],
): void {
	const data = configData(section.map);
	const templateRows = () => data.sections("fttr", "template");
	let selected = "";
	const owner = () =>
		templateRows().find((row) => row[".name"] === selected)?.[".name"] ?? templateRows()[0]?.[".name"] ?? "";

	section.tab("templates", _("Templates"));

	// Hidden native grids back the modal editors and the configuration recovery dialog.
	const templates = grid(section, "templates", "_templates", "template", _("Templates"), (s) => {
		preview(s, "_name", _("Template"), (id) => String(data.get("fttr", id, "name") || _("New template")));
		const name = field(s, L.form.Value, "name", _("Name"));
		name.modalonly = true;
	});
	guardRemoval(templates, (id) => removeTemplate(id, data));

	let pendingWifiNetwork = "";
	const wifi = addWifi(section, { owner, connected, devices }) as ModalGrid;
	const origWifiModalSave = wifi.handleModalSave;
	if (typeof origWifiModalSave === "function") {
		wifi.handleModalSave = function (...args: unknown[]): Promise<void> {
			const added = (section.map as LuCI.form.Map & { addedSection?: string }).addedSection;
			const targetNetwork = pendingWifiNetwork;
			pendingWifiNetwork = "";
			return Promise.resolve(origWifiModalSave.apply(this, args)).then(() => {
				if (!added || !targetNetwork) return;
				const template = String(data.get("fttr", added, "template") || "");
				if (template && data.get("fttr", targetNetwork, "template") === template) {
					bindEndpoint(template, { kind: "ssid", id: added }, targetNetwork, false, data);
					return section.map.reset().then(() => undefined);
				}
			});
		};
	}
	const origWifiModalCancel = wifi.handleModalCancel;
	if (typeof origWifiModalCancel === "function") {
		wifi.handleModalCancel = function (...args: unknown[]): Promise<void> {
			pendingWifiNetwork = "";
			return origWifiModalCancel.apply(this, args);
		};
	}

	const networks = grid(
		section,
		"templates",
		"_networks",
		"network",
		_("Networks"),
		(s) => {
			s.description = _("Networks bind VLAN services to wired ports and optional SSIDs within one template.");
			const template = templateReference(s);
			preview(s, "_name", _("Network"), (id) => String(data.get("fttr", id, "name") || _("New network")));
			preview(s, "_vlan", _("Uplink VLAN"), (id) => String(data.get("fttr", id, "vlan") ?? "—"));
			preview(s, "_services", _("Services"), (id) => list(data.get("fttr", id, "service_list")).join(", "));
			preview(s, "_bindings", _("LAN / WLAN port bindings"), (id) =>
				[
					...list(data.get("fttr", id, "port")).map((port) => port.toUpperCase()),
					...list(data.get("fttr", id, "tagged_port")).map(
						(port) => `${port.toUpperCase()} (${_("tagged")})`,
					),
					...list(data.get("fttr", id, "ssid")).map((wifi) => String(data.get("fttr", wifi, "ssid") || wifi)),
				].join(", "),
			);
			const name = field(s, L.form.Value, "name", _("Name"));
			name.modalonly = true;
			const services = field(s, L.form.MultiValue, "service_list", _("WAN Service List (multi-select)"));
			services.modalonly = true;
			services.rmempty = false;
			services.validate = (_id: string, value: unknown) => validateServiceList(value);
			services.description = _(
				"Select at least one of INTERNET, OTHER, IPTV, and VOIP for each custom VLAN. TR069 is reserved for OMCI.",
			);
			for (const value of serviceLabels) services.value(value, value);
			for (const [key, title, datatype] of [
				["vlan", _("Uplink VLAN"), "range(1,4094)"],
				["priority", _("802.1p priority (PCP)"), "range(0,7)"],
			] as const) {
				const option = field(s, L.form.Value, key, title, datatype);
				if (key === "vlan") {
					option.default = uciPresets.network.vlan === "0" ? "" : uciPresets.network.vlan;
					option.placeholder = "1–4094";
				} else {
					omitRuntimeDefault(option, uciDefaults.network.priority);
					option.description = _(
						"802.1p priority (0–7). Must be 0 for templates used by OpenWrt OMCI devices.",
					);
					option.validate = function (id: string, value: unknown): boolean | string {
						const ownerId = String(
							this.section.getOption("template")?.formvalue(id) ?? data.get("fttr", id, "template") ?? "",
						);
						return validatePriority(templateRules(snapshot(data), ownerId), value);
					};
				}
				option.rmempty = false;
				option.modalonly = true;
			}
			const ssids = field(s, L.form.MultiValue, "ssid", _("SSIDs"));
			ssids.modalonly = true;
			ssids.rmempty = true;
			ssids.placeholder = _("No SSIDs selected");
			ssids.description = _(
				"Optional for wired-only networks. Only SSIDs from the selected template are listed. Changing the template clears the SSID selection.",
			);
			// renderWidget is cloned into the single-item modal; resolve its sibling
			// template option there, rather than capturing the hidden grid's option.
			dynamicChoices(ssids, function (id) {
				const selectedTemplate = this.section.getOption("template");
				return wifiChoices(
					snapshot(data),
					String(selectedTemplate?.formvalue(id) ?? data.get("fttr", id, "template") ?? ""),
				);
			});
			ssids.validate = function (id: string, value: unknown): boolean | string {
				const selectedTemplate = this.section.getOption("template");
				const ownerId = String(selectedTemplate?.formvalue(id) ?? data.get("fttr", id, "template") ?? "");
				const allowed = new Set(wifiChoices(snapshot(data), ownerId).map(([key]) => key));
				return list(value).every((key) => allowed.has(key))
					? true
					: _("Select SSIDs belonging to this network's template.");
			};
			template.onchange = function (_event, id, value): void {
				const widget = this.section.getOption("ssid")?.getUIElement(id);
				if (!(widget instanceof L.ui.Dropdown)) return;
				const choices = wifiChoices(snapshot(data), String(value ?? ""));
				widget.clearChoices(true);
				widget.addChoices(
					choices.map(([key]) => key),
					Object.fromEntries(choices),
				);
			};
			const ports = field(s, L.form.MultiValue, "port", _("Untagged LAN ports"));
			ports.modalonly = true;
			for (let i = 1; i <= 4; i++) ports.value(`lan${i}`, `LAN${i}`);
			const taggedPorts = field(s, L.form.MultiValue, "tagged_port", _("Tagged ports"));
			taggedPorts.modalonly = true;
			taggedPorts.rmempty = true;
			taggedPorts.description = _("Optional trunk LAN ports carrying this network's VLAN tag (openwrt-omci).");
			for (let i = 1; i <= 4; i++) taggedPorts.value(`lan${i}`, `LAN${i}`);
			taggedPorts.validate = function (id: string, value: unknown): boolean | string {
				const untagged = list(this.section.getOption("port")?.formvalue(id) ?? data.get("fttr", id, "port"));
				const ownerId = String(
					this.section.getOption("template")?.formvalue(id) ?? data.get("fttr", id, "template") ?? "",
				);
				return validateTaggedPorts(templateRules(snapshot(data), ownerId), untagged, list(value));
			};
		},
		(id) => data.set("fttr", id, "template", owner()),
	);

	for (const hiddenGrid of [templates, wifi, networks]) {
		const option = section.children.find(
			(child) => child instanceof L.form.SectionValue && child.subsection === hiddenGrid,
		) as LuCI.form.SectionValue | undefined;
		if (option) option.render = () => Promise.resolve(<span hidden />);
	}

	const workspace = section.taboption("templates", L.form.DummyValue, "_template_workspace", "");
	workspace.renderWidget = () =>
		renderTemplateWorkspace({
			section,
			selected: owner,
			select: (id) => {
				selected = id;
			},
			wifiGrid: wifi,
			networkGrid: networks,
			onCreateWifiForNetwork: (networkId) => {
				pendingWifiNetwork = networkId;
				wifi.handleAdd(null);
			},
			connected,
			devices,
		});
}
