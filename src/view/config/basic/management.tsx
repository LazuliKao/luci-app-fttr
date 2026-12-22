// SPDX-License-Identifier: Apache-2.0

import { uciDefaults, uciPresets } from "../../../api/generated/uci-defaults";
import { configData } from "../draft";
import { choice, field, omitRuntimeDefault } from "../form";
import { settingsSection } from "../settings";

export function addManagement(section: LuCI.form.AbstractSection): void {
	const data = configData(section.map);

	const { section: management, id: managementId } = settingsSection(
		section,
		"management",
		"management",
		_("management network"),
	);
	let option: LuCI.form.Value = field(management, L.form.Flag, "enabled", _("Enable management network"));
	omitRuntimeDefault(option, uciDefaults.management.enabled);
	option.rmempty = false;
	option = choice(management, "mode", _("Management application mode"), [
		["manual", _("Manual")],
		["auto", _("Automatic")],
	]);
	omitRuntimeDefault(option, uciDefaults.management.mode);
	option.rmempty = false;
	option.description = _(
		"Manual mode only discovers and plans. Use Apply management configuration on the Synchronization page to create or update the isolated network, ACS listener and child TR069 settings.",
	);
	option = field(management, L.form.Value, "address", _("Management IPv4 address/prefix"), "cidr4");
	option.placeholder = uciPresets.management.address;
	option.rmempty = false;
	option.description = _(
		"The local ACS binds to this address. The child ACS URL is generated from this address, the ACS port and CWMP path.",
	);
	option = field(management, L.form.DummyValue, "_generated_acs_url", _("Generated ACS URL"));
	option.cfgvalue = () => {
		const address = String(data.get("fttr", managementId, "address") ?? "")
			.trim()
			.split("/")[0];
		const acsId = data.sections("fttr", "acs")[0]?.[".name"] ?? "acs";
		const port = data.get("fttr", acsId, "port") || uciDefaults.acs.port;
		const path = data.get("fttr", acsId, "path") || uciDefaults.acs.path;
		return address ? `http://${address}:${port}${path}` : "—";
	};
	option = field(management, L.form.DynamicList, "vlan", _("TR069 VLANs"), "range(1,4094)");
	option.rmempty = false;
	option.description = _(
		"All listed VLANs share one management bridge and DHCP pool. Retain an existing listed management VLAN; the first VLAN is the fallback.",
	);
	option.validate = (_id, value) =>
		typeof value === "string" &&
		(value === "" || (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 4094))
			? true
			: _("Enter a VLAN ID in 1–4094.");
	const parseVlans = option.parse;
	option.parse = function (id: string) {
		const input = this.formvalue(id);
		const values = Array.isArray(input) ? input.map(String) : [];
		if (!values.length) return Promise.reject(new Error(_("Enter at least one VLAN ID in 1–4094.")));
		if (new Set(values.map(Number)).size !== values.length)
			return Promise.reject(new Error(_("Duplicate VLAN IDs are not allowed.")));
		return parseVlans.call(this, id);
	};
	option = field(management, L.form.Value, "priority", _("Priority"), "range(0,7)");
	omitRuntimeDefault(option, uciDefaults.management.priority);
	option.rmempty = false;
	option = field(management, L.form.Flag, "dhcp_enabled", _("Enable management DHCP"));
	omitRuntimeDefault(option, uciDefaults.management.dhcp_enabled);
	option.rmempty = false;
	for (const [key, label] of [
		["dhcp_start", _("DHCP start offset")],
		["dhcp_limit", _("DHCP address count")],
		["dhcp_leasetime", _("DHCP lease time")],
	] as const) {
		option = field(management, L.form.Value, key, label);
		omitRuntimeDefault(option, uciDefaults.management[key]);
		option.rmempty = false;
		option.depends("dhcp_enabled", "1");
	}
}
