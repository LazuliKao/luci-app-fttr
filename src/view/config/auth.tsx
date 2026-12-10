// SPDX-License-Identifier: Apache-2.0
import { uciDefaults } from "../../api/generated/uci-defaults";
import { OMCI_AUTH_MODE_LABELS } from "../components/badge";
import { configData } from "./draft";
import { choice, field, omitRuntimeDefault, tabchoice, tabfield } from "./form";
import { settingsSection } from "./settings";
import { isPloamAuth, isPloamHex, isPrintableCredential, validatePloamChoice } from "./validation";

export function authFields(section: LuCI.form.AbstractSection, device = false): void {
	const value = <T extends LuCI.form.AbstractValue>(
		type: LuCI.form.ClassConstructor<T>,
		key: string,
		label: string,
	): T => (device ? tabfield(section, "auth", type, key, label) : field(section, type, key, label));
	const modes: [string, string][] = Object.entries({
		...OMCI_AUTH_MODE_LABELS,
		disabled: _("Disabled (skip authentication)"),
	});
	if (device) modes.unshift(["inherit", _("Inherit global policy")]);
	const mode = device
		? tabchoice(section, "auth", "auth_mode", _("Authentication mode"), modes)
		: choice(section, "auth_mode", _("Authentication mode"), modes);
	mode.rmempty = false;
	mode.modalonly = device;
	mode.description = _("SN modes use the optical serial numbers of configured devices as an allowlist.");
	if (device) {
		mode.description += ` ${_("Inherit uses the entire global policy. A device override uses only the credentials entered here.")}`;
		omitRuntimeDefault(mode, uciDefaults.device.auth_mode);
	} else {
		mode.default = uciDefaults.omci_auth.auth_mode;
		mode.write = (id, text) => {
			configData(section.map).set("fttr", id, "auth_mode", text);
			configData(section.map).set("fttr", id, "schema_version", uciDefaults.omci_auth.schema_version);
		};
	}
	mode.validate = function (id, selected) {
		if (!isPloamAuth(selected)) return true;
		// Use the current section's options: LuCI clones GridSection fields for the modal.
		const input = (key: string) => this.section.children.find((option) => option.option === key)?.formvalue(id);
		return validatePloamChoice(input("auth_ploam_password"), input("auth_ploam_password_hex"));
	};
	const ascii = (text: unknown, max: number): true | string =>
		isPrintableCredential(text, max)
			? true
			: _("Use 1–%s printable ASCII characters; spaces are significant.").format(String(max));
	for (const [key, label, max] of [
		["auth_loid", _("Expected LOID"), 24],
		["auth_password", _("Expected OMCI password"), 12],
	] as const) {
		const option = value(L.form.Value, key, label);
		option.depends("auth_mode", "loid_password");
		if (key === "auth_loid") option.depends("auth_mode", "loid");
		option.modalonly = device;
		option.retain = true;
		option.password = key === "auth_password";
		option.rmempty = false;
		option.validate = (_id, text) => ascii(text, max);
	}
	const ploam = value(L.form.Value, "auth_ploam_password", _("Expected GPON PLOAM password (ASCII)"));
	const hex = value(L.form.Value, "auth_ploam_password_hex", _("Expected GPON PLOAM password (hex)"));
	for (const option of [ploam, hex]) {
		option.depends("auth_mode", "ploam_password");
		option.depends("auth_mode", "sn_ploam_password");
		option.modalonly = device;
		option.password = true;
		option.optional = true;
		option.rmempty = true;
		option.retain = true;
		option.onchange = function (_event, id) {
			this.section.children.find((field) => field.option === "auth_mode")?.triggerValidation(id);
		};
	}
	ploam.description = _("Fill only one PLOAM password field. ASCII is padded with zero bytes to 10 bytes.");
	ploam.validate = (_id, text) => (!text ? true : ascii(text, 10));
	hex.description = _("Use 20 hexadecimal digits to specify the exact 10 bytes.");
	hex.validate = (_id, text) => (!text || isPloamHex(text) ? true : _("Enter exactly 20 hexadecimal digits."));
}

export function addAuth(section: LuCI.form.AbstractSection): void {
	section.tab("auth", _("ONU authentication"));
	const { section: nested } = settingsSection(
		section,
		"auth",
		"omci_auth",
		_("ONU authentication"),
		"omci_auth_global",
		{
			schema_version: uciDefaults.omci_auth.schema_version,
		},
	);
	authFields(nested);
}
