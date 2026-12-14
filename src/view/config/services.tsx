// SPDX-License-Identifier: Apache-2.0

import type { DeviceSync } from "../../api/generated/types";
import { uciDefaults, uciPresets } from "../../api/generated/uci-defaults";
import type { SubGateway } from "../contracts/status";
import { configData } from "./draft";
import { dynamicChoices, field, grid, guardRemoval, omitRuntimeDefault, preview, templateReference } from "./form";
import { list, serviceLabels, snapshot, templateAdapters, wifiChoices } from "./model";
import { removeTemplate } from "./operations";
import { validateServiceList } from "./validation";
import { addWifi } from "./wifi";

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
	const templates = grid(section, "templates", "_templates", "template", _("Templates"), (s) => {
		s.description =
			_(
				"Create or select a template, then configure its Wi-Fi, networks and bindings here. Confirm only updates the page draft.",
			) +
			" " +
			_("Deleting an unused template also deletes its SSIDs and networks.");
		preview(s, "_name", _("Template"), (id) => String(data.get("fttr", id, "name") || _("New template")));
		for (const [kind, title] of [
			["wifi", _("SSIDs")],
			["network", _("Networks")],
			["group", _("Groups")],
		] as const)
			preview(s, `_${kind}_count`, title, (id) =>
				String(data.sections("fttr", kind).filter((item) => item.template === id).length),
			);
		const name = field(s, L.form.Value, "name", _("Name"));
		name.modalonly = true;
	});
	guardRemoval(templates, (id) => removeTemplate(id, data));
	const selector = section.taboption("templates", L.form.DummyValue, "_template_workspace", _("Template workspace"));
	selector.renderWidget = () => {
		const current = owner();
		if (!current) return <p>{_("Create a template to configure its Wi-Fi and networks.")}</p>;
		const groups = new Set(
			data
				.sections("fttr", "group")
				.filter((row) => row.template === current)
				.map((row) => row[".name"]),
		);
		const devices = data.sections("fttr", "device").filter((row) => groups.has(String(row.group ?? "")));
		return (
			<div>
				<select
					aria-label={_("Template workspace")}
					class="cbi-input-select"
					onchange={async (event: Event) => {
						const input = event.currentTarget as HTMLSelectElement;
						const previous = selected;
						selected = input.value;
						try {
							await section.map.save();
						} catch {
							selected = previous;
							input.value = current;
						}
					}}
				>
					{templateRows().map((row) => (
						<option value={row[".name"]} selected={row[".name"] === current}>
							{String(row.name || row[".name"])}
						</option>
					))}
				</select>
				<p>
					{_("Referenced by %s groups and %s devices.").format(String(groups.size), String(devices.length))}
				</p>
			</div>
		);
	};
	const wifi = addWifi(section, owner, connected, devices);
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
						const owner = String(
							this.section.getOption("template")?.formvalue(id) ?? data.get("fttr", id, "template") ?? "",
						);
						if (
							value &&
							Number(value) !== 0 &&
							templateAdapters(snapshot(data), owner).has("openwrt-omci")
						) {
							return _("Priority must be 0 for templates used by OpenWrt OMCI devices.");
						}
						return true;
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
				const selected = this.section.getOption("template");
				return wifiChoices(
					snapshot(data),
					String(selected?.formvalue(id) ?? data.get("fttr", id, "template") ?? ""),
				);
			});
			ssids.validate = function (id: string, value: unknown): boolean | string {
				const selected = this.section.getOption("template");
				const owner = String(selected?.formvalue(id) ?? data.get("fttr", id, "template") ?? "");
				const allowed = new Set(wifiChoices(snapshot(data), owner).map(([key]) => key));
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
				const untagged = new Set(
					list(this.section.getOption("port")?.formvalue(id) ?? data.get("fttr", id, "port")),
				);
				const selected = list(value);
				if (selected.some((port) => untagged.has(port))) {
					return _("A LAN port cannot be both untagged and tagged on the same network.");
				}
				const owner = String(
					this.section.getOption("template")?.formvalue(id) ?? data.get("fttr", id, "template") ?? "",
				);
				if (
					selected.length &&
					[...templateAdapters(snapshot(data), owner)].some((adapter) => adapter !== "openwrt-omci")
				) {
					return _("Tagged LAN ports are only supported for OpenWrt OMCI devices.");
				}
				return true;
			};
		},
		(id) => data.set("fttr", id, "template", owner()),
	);
	networks.filter = (id) => Boolean(owner()) && data.get("fttr", id, "template") === owner();
	for (const grid of [wifi, networks]) {
		const option = section.children.find(
			(child) => child instanceof L.form.SectionValue && child.subsection === grid,
		) as LuCI.form.SectionValue;
		const render = option.renderWidget;
		option.renderWidget = function (...args) {
			return owner() ? render.apply(this, args) : <span hidden />;
		};
	}
}
