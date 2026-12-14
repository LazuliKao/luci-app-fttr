// SPDX-License-Identifier: Apache-2.0

import type { DeviceSync } from "../../api/generated/types";
import { uciPresets } from "../../api/generated/uci-defaults";
import type { SubGateway } from "../contracts/status";
import { configData } from "./draft";
import { choice, field, grid, guardRemoval, preview, templateReference } from "./form";
import { boundNetworksForWifi, label, snapshot, templateDevices } from "./model";
import { canMoveWifi, removeWifi } from "./operations";

/// Every encryption mode the backend can parse. Models narrow this list at
/// runtime from their contract's `wlan_modes`; the selector still offers the
/// union so a mode rejected by one model stays visible for the others.
const SECURITY_MODES: Array<[string, string]> = [
	["wpa2-psk", "WPA2-PSK"],
	["wpa-psk/wpa2-psk", "WPA-PSK / WPA2-PSK"],
	["wpa3-sae", "WPA3-SAE"],
	["wpa2-psk/wpa3-sae", "WPA2-PSK / WPA3-SAE"],
	["none", _("None (Open)")],
];

interface DeviceModes {
	name: string;
	modes: string[] | null;
}

export function addWifi(
	section: LuCI.form.AbstractSection,
	owner: () => string,
	connected: SubGateway[] = [],
	devices: DeviceSync[] = [],
): LuCI.form.GridSection {
	const data = configData(section.map);
	// Per-device verified modes behind one SSID. `modes: null` means the device
	// has no resolved contract, so it places no restriction.
	const deviceModes = (id: string): DeviceModes[] => {
		const template = String(data.get("fttr", id, "template") || owner());
		return templateDevices(snapshot(data), template).map((device) => {
			const serial = String(device.optical_sn || "").toUpperCase();
			const onu = connected.find((item) => item.serial_number.toUpperCase() === serial);
			const sync = devices.find((item) => item.optical_sn.toUpperCase() === serial);
			return {
				name: onu?.model || sync?.name || serial || String(device[".name"]),
				modes: sync?.wlan_modes ?? null,
			};
		});
	};
	const rejecting = (id: string, mode: string): string[] =>
		mode
			? deviceModes(id)
					.filter((device) => device.modes && !device.modes.includes(mode))
					.map((device) => device.name)
			: [];
	const wifi = grid(
		section,
		"templates",
		"_wifi",
		"wifi",
		_("Wi-Fi"),
		(s) => {
			s.description = _("Create Wi-Fi for this template, then bind it to one of the networks below.");
			const template = templateReference(s);
			const validateTemplate = template.validate;
			template.validate = function (id, value): boolean | string {
				const valid = validateTemplate.call(this, id, value);
				if (valid !== true) return valid;
				return typeof value === "string" && canMoveWifi(id, value, data)
					? true
					: _("This SSID is bound to a network. Remove its network bindings before changing the template.");
			};
			preview(s, "_ssid", _("SSID"), (id) => String(data.get("fttr", id, "ssid") || id));
			preview(s, "_radio", _("Band"), (id) => (data.get("fttr", id, "radio") === "2g" ? "2.4 GHz" : "5 GHz"));
			preview(s, "_security", _("Security"), (id) => {
				const security = String(data.get("fttr", id, "security") || "");
				if (security && rejecting(id, security).length) return `${security} (${_("not supported, disabled")})`;
				return security === "none" ? _("None (Open)") : security || _("Keep current key");
			});
			preview(s, "_networks", _("Bound network"), (id) => {
				const enabled = data.get("fttr", id, "enabled");
				if (enabled === "0" || enabled === "false") return _("Disabled");
				const templateId = String(data.get("fttr", id, "template") || "");
				const bound = boundNetworksForWifi(snapshot(data), id, templateId);
				return bound.length ? bound.map((item) => label(item)).join(", ") : _("Default network");
			});
			for (const [key, title] of [
				["enabled", _("Enabled")],
				["broadcast", _("Broadcast SSID")],
			] as const) {
				const option = field(s, L.form.Flag, key, title);
				option.modalonly = true;
				option.rmempty = false;
				option.default = "1";
				const touched = new Set<string>();
				const render = option.renderWidget;
				option.renderWidget = function (id, index, value) {
					touched.delete(id);
					let normalized = value === "true" ? "1" : value === "false" ? "0" : value;
					// An unsupported encryption mode keeps its SSID closed so the
					// backend never has to reject a half-applied item.
					if (key === "enabled" && rejecting(id, String(data.get("fttr", id, "security") || "")).length)
						normalized = "0";
					const widget = render.call(this, id, index, normalized);
					const trackChanges = (node: Node) => {
						node.addEventListener("change", () => touched.add(id));
						return node;
					};
					return widget instanceof Promise ? widget.then(trackChanges) : trackChanges(widget);
				};
				const parse = option.parse;
				option.parse = function (id) {
					if (this.isActive(id) && this.isValid(id) && !touched.has(id)) {
						const stored = data.get("fttr", id, key);
						if (stored == null || stored === "" || stored === "true" || stored === "false")
							return Promise.resolve();
					}
					return parse.call(this, id);
				};
				option.description = _("An existing empty value is kept unless you change this setting.");
			}
			const ssid = field(s, L.form.Value, "ssid", _("SSID"));
			ssid.modalonly = true;
			ssid.rmempty = false;
			ssid.validate = (_id, value) =>
				typeof value === "string" &&
				new TextEncoder().encode(value).length >= 1 &&
				new TextEncoder().encode(value).length <= 32
					? true
					: _("SSID must be 1–32 bytes.");
			const radio = choice(s, "radio", _("Band"), [
				["2g", "2.4 GHz"],
				["5g", "5 GHz"],
			]);
			radio.modalonly = true;
			radio.default = uciPresets.wifi.radio;
			const security = choice(
				s,
				"security",
				_("Security"),
				[["", _("Keep current key")], ...SECURITY_MODES],
				true,
			);
			security.modalonly = true;
			security.onchange = (_event, id, value) => {
				const unsupported = rejecting(id, String(value ?? ""));
				if (!unsupported.length) return;
				L.ui.addNotification(
					null,
					<p>
						{_("This encryption mode is not supported by %s; the SSID is disabled.").format(
							unsupported.join(", "),
						)}
					</p>,
					"warning",
				);
				s.getOption("enabled")?.getUIElement(id)?.setValue("0");
			};
			const key = field(s, L.form.Value, "key", _("Password"));
			key.password = true;
			key.modalonly = true;
			key.retain = true;
			for (const [mode] of SECURITY_MODES) if (mode !== "none") key.depends("security", mode);
			key.rmempty = false;
			key.validate = (_id, value) => {
				const length = typeof value === "string" ? new TextEncoder().encode(value).length : 0;
				return length >= 8 && length <= 63 ? true : _("Password must be 8–63 bytes.");
			};
		},
		(id) => data.set("fttr", id, "template", owner()),
	);
	wifi.filter = (id) => Boolean(owner()) && data.get("fttr", id, "template") === owner();
	guardRemoval(wifi, (id) => removeWifi(id, data));
	return wifi;
}
