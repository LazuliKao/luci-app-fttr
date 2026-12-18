// SPDX-License-Identifier: Apache-2.0

import { uciDefaults, uciPresets } from "../../../api/generated/uci-defaults";
import { configData } from "../draft";
import { choice, field, grid, omitRuntimeDefault, preview } from "../form";
import { settingsSection } from "../settings";

function validDnsDomain(value: unknown): true | string {
	const raw = typeof value === "string" ? value : "";
	const domain = raw.endsWith(".") ? raw.slice(0, -1) : raw;
	if (
		domain.length > 0 &&
		domain.length <= 253 &&
		domain.split(".").every((label) => label.length <= 63 && /^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?$/i.test(label))
	)
		return true;
	return _("Enter an exact ASCII DNS name with valid labels (no wildcard).");
}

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
		const acsSec = data.sections("fttr", "acs")[0];
		const port = (acsSec ? String(acsSec.port ?? "") : "") || uciDefaults.acs.port;
		const path = (acsSec ? String(acsSec.path ?? "") : "") || uciDefaults.acs.path;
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

	const { section: dns } = settingsSection(
		section,
		"management",
		"dns_redirect",
		_("Management DNS redirect"),
		"management_dns",
	);
	const dnsMode = choice(dns, "enabled", _("DNS redirect mode"), [
		["auto", _("Automatic (follow ACS)")],
		["1", _("Enabled")],
		["0", _("Disabled")],
	]);
	omitRuntimeDefault(dnsMode, uciDefaults.dns_redirect.enabled);
	dnsMode.description = _(
		"Automatic requires an enabled management network, ACS and at least one enabled DNS rule. Explicit enable requires an enabled management network and rule, even when ACS is disabled.",
	);
	const advertiseDns = field(dns, L.form.Flag, "advertise_dns", _("Advertise management DNS (DHCP Option 6)"));
	omitRuntimeDefault(advertiseDns, uciDefaults.dns_redirect.advertise_dns);
	advertiseDns.rmempty = false;
	advertiseDns.description = _(
		"Existing DHCP clients may need to renew their leases. When disabled, configure the DNS server on clients separately.",
	);
	grid(section, "management", "_dns_redirect_rule", "dns_redirect_rule", _("Management DNS rules"), (s) => {
		s.description = _(
			"Exact names resolve to the management address only on br-tr069. Other names are refused; LAN DNS is unchanged. ACS port and CWMP path require separate redirect rules.",
		);
		preview(s, "_domain_preview", _("Domain"), (id) => String(data.get("fttr", id, "domain") || "—"));
		preview(s, "_enabled_preview", _("State"), (id) =>
			(data.get("fttr", id, "enabled") ?? uciDefaults.dns_redirect_rule.enabled) === "0"
				? _("Disabled")
				: _("Enabled"),
		);
		const enabled = field(s, L.form.Flag, "enabled", _("Enable rule"));
		omitRuntimeDefault(enabled, uciDefaults.dns_redirect_rule.enabled);
		enabled.rmempty = false;
		enabled.modalonly = true;
		const domain = field(s, L.form.Value, "domain", _("Exact domain"));
		domain.rmempty = false;
		domain.modalonly = true;
		domain.placeholder = "rms.example.invalid";
		domain.description = _("Case-insensitive; an optional trailing dot is allowed. Wildcards are not supported.");
		domain.validate = (_id, value) => validDnsDomain(value);
	});
}
