// SPDX-License-Identifier: Apache-2.0
import { uciPresets } from "../../api/generated/uci-defaults";
import { configData } from "./draft";
import { choice, dynamicChoices, field, grid, guardRemoval, preview, templateReference } from "./form";
import { boundNetworksForWifi, label, snapshot } from "./model";
import { canMoveWifi, removeWifi } from "./operations";

export function addWifi(section: LuCI.form.AbstractSection, owner: () => string): LuCI.form.GridSection {
	const data = configData(section.map);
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
				return security === "none" ? _("None (Open)") : security || _("Keep current key");
			});
			preview(s, "_networks", _("Bound network"), (id) => {
				const enabled = data.get("fttr", id, "enabled");
				if (enabled === "0" || enabled === "false") return _("Disabled");
				const templateId = String(data.get("fttr", id, "template") || "");
				const bound = boundNetworksForWifi(snapshot(data), id, templateId);
				return bound.length ? bound.map((item) => label(item)).join(", ") : _("Unbound");
			});
			for (const [key, title] of [
				["enabled", _("Enabled")],
				["broadcast", _("Broadcast SSID")],
			] as const) {
				const option = field(s, L.form.ListValue, key, title);
				option.modalonly = true;
				option.rmempty = false;
				option.default = "1";
				const keepEmpty = "_keep_empty";
				dynamicChoices(option, (id) => {
					const stored = data.get("fttr", id, key);
					const choices: Array<[string, string]> = [
						["1", _("Yes")],
						["0", _("No")],
					];
					if (stored === "") choices.push([keepEmpty, _("Keep stored empty value")]);
					if (stored === "true") choices.push([stored, _("Yes (existing value)")]);
					if (stored === "false") choices.push([stored, _("No (existing value)")]);
					return choices;
				});
				const render = option.renderWidget;
				option.renderWidget = function (id, index, value) {
					return render.call(this, id, index, value === "" ? keepEmpty : value);
				};
				const parse = option.parse;
				option.parse = function (id) {
					if (this.isActive(id) && this.isValid(id)) {
						const stored = data.get("fttr", id, key);
						const value = this.formvalue(id);
						if ((stored === "" && value === keepEmpty) || (stored == null && value === "1"))
							return Promise.resolve();
					}
					return parse.call(this, id);
				};
				option.validate = (id, value) => {
					const stored = data.get("fttr", id, key);
					return (
						value === "1" ||
						value === "0" ||
						(stored === "" && value === keepEmpty) ||
						((stored === "true" || stored === "false") && value === stored) ||
						_("Select Yes or No.")
					);
				};
				option.description = _("An existing empty value is kept unless you select Yes or No.");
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
				[
					["", _("Keep current key")],
					["wpa2-psk", "WPA2-PSK"],
					["wpa3-sae", "WPA3-SAE"],
					["wpa2-psk/wpa3-sae", "WPA2-PSK / WPA3-SAE"],
					["wpa-psk/wpa2-psk", "WPA-PSK / WPA2-PSK"],
					["none", _("None (Open)")],
				],
				true,
			);
			security.modalonly = true;
			const key = field(s, L.form.Value, "key", _("Password"));
			key.password = true;
			key.modalonly = true;
			key.retain = true;
			key.depends("security", "wpa2-psk");
			key.depends("security", "wpa3-sae");
			key.depends("security", "wpa2-psk/wpa3-sae");
			key.depends("security", "wpa-psk/wpa2-psk");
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
