// SPDX-License-Identifier: Apache-2.0

import { uciDefaults, uciPresets } from "../../../api/generated/uci-defaults";
import type { Capabilities } from "../../contracts/capabilities";
import { configData } from "../draft";
import { choice, dynamicChoices, field, grid, omitRuntimeDefault, preview } from "../form";
import { settingsSection } from "../settings";

function validIpv4OrCidr(value: unknown): true | string {
	if (typeof value !== "string") return _("Enter an IPv4 address or CIDR prefix (e.g. 10.0.0.1 or 10.20.30.0/24).");
	const raw = value.trim();
	const parts = raw.split("/");
	if (parts.length > 2) return _("Invalid IPv4 or CIDR format.");
	const addr = parts[0] ?? "";
	const octets = addr.split(".");
	if (octets.length !== 4 || octets.some((o) => !/^(0|[1-9]\d{0,2})$/.test(o) || Number(o) > 255)) {
		return _("Enter a valid IPv4 address.");
	}
	const prefixRaw = parts[1];
	if (prefixRaw !== undefined) {
		if (!/^\d+$/.test(prefixRaw)) return _("Invalid CIDR prefix length.");
		const prefix = Number(prefixRaw);
		if (prefix < 1 || prefix > 32) return _("CIDR prefix must be between 1 and 32.");
		const ipNum =
			((Number(octets[0]) << 24) | (Number(octets[1]) << 16) | (Number(octets[2]) << 8) | Number(octets[3])) >>>
			0;
		const mask = prefix === 32 ? 0xffffffff : (0xffffffff << (32 - prefix)) >>> 0;
		if ((ipNum & ~mask) !== 0) {
			return _("CIDR host bits must be zero (e.g. 10.20.30.0/24).");
		}
	}
	return true;
}

function validAcsRedirectPath(value: unknown): true | string {
	const raw = String(value ?? "").trim();
	if (!raw) return _("Specify an exact path starting with '/' (e.g. '/cwmp') or '*' explicitly for wildcard.");
	if (raw === "*") return true;
	if (!raw.startsWith("/")) return _("Exact path must start with '/' (or enter '*' explicitly for wildcard).");
	if (/[?#\s]/.test(raw) || raw.includes("..") || raw.includes("\\")) {
		return _("Exact path must not contain whitespace, query, fragment, backslash, or '..'.");
	}
	return true;
}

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

export function addRedirect(section: LuCI.form.AbstractSection, capabilities?: Capabilities): void {
	const data = configData(section.map);

	if (capabilities?.features["mqtt-bridge"] ?? capabilities?.features.mqtt ?? true) {
		const { section: mqttBridge } = settingsSection(section, "redirect", "mqtt_bridge", _("MQTT redirect"));
		const enabled = field(mqttBridge, L.form.Flag, "enabled", _("Enable bridge-mode MQTT redirect"));
		omitRuntimeDefault(enabled, uciDefaults.mqtt_bridge.enabled);
		enabled.rmempty = false;
		enabled.description = _(
			"Off by default. In pure bridge mode where the upstream router assigns LAN IPv4 via DHCP, selectively redirects verified HL202 sub-gateways' upstream MQTT (TCP 1883) connections to this controller's embedded broker without altering NAT-mode ONUs or downstream clients.",
		);
	}

	if (capabilities?.features["acs-bridge"] ?? capabilities?.features.acs ?? true) {
		const { section: acsBridge } = settingsSection(section, "redirect", "acs_bridge", _("ACS redirect"));
		const abEnabled = field(acsBridge, L.form.Flag, "enabled", _("Enable arbitrary-IP ACS hijack & redirect"));
		omitRuntimeDefault(abEnabled, uciDefaults.acs_bridge.enabled);
		abEnabled.rmempty = false;
		abEnabled.description = _(
			"Off by default. Intercepts configured target ACS IP/CIDR and port connections on FTTR ONU bridge ports (fttrN on br-lan, excluding router eth/wlan ports) or the isolated br-tr069 management VLAN, and redirects them to this controller's embedded ACS. Note: hosts bridged behind the same fttrN port share that L2 port; use br-tr069 management scope for per-device source IP isolation.",
		);
		const mgmtGateway = field(
			acsBridge,
			L.form.Flag,
			"management_gateway",
			_("Advertise isolated management gateway (DHCP Option 3)"),
		);
		omitRuntimeDefault(mgmtGateway, uciDefaults.acs_bridge.management_gateway);
		mgmtGateway.rmempty = false;
		mgmtGateway.depends("enabled", "1");
		mgmtGateway.description = _(
			"Advertises the management bridge IP as default gateway (DHCP Option 3) on br-tr069 while keeping firewall forwarding rejected, so FTTR ONUs pointing to arbitrary external ACS IPs (e.g. 10.x.x.x) send packets to prerouting DNAT without modifying ONU settings.",
		);

		grid(section, "redirect", "_acs_redirect", "acs_redirect", _("ACS redirect rules (FTTR ONUs)"), (s) => {
			s.description = _(
				"Each rule matches FTTR ONU traffic toward an arbitrary operator ACS IPv4/CIDR and TCP port. Exact path is default/recommended (e.g. '/tr069'); enter '*' explicitly to wildcard any valid CWMP POST path. Path policies apply per active listener (LAN vs br-tr069) once rules are installed.",
			);
			preview(s, "_rule_summary", _("Rule"), (id) => {
				const ruleName = String(data.get("fttr", id, "name") || "").trim();
				const target = String(data.get("fttr", id, "target_ip") || "—");
				const port = String(data.get("fttr", id, "target_port") || uciDefaults.acs_redirect.target_port);
				const on = (data.get("fttr", id, "enabled") ?? uciDefaults.acs_redirect.enabled) !== "0";
				return `${ruleName || `${target}:${port}`} · ${on ? _("Enabled") : _("Disabled")}`;
			});
			preview(s, "_scope_preview", _("Scope"), (id) => {
				const scope = String(data.get("fttr", id, "scope") || uciDefaults.acs_redirect.scope);
				if (scope === "management") return _("TR069 management (br-tr069)");
				if (scope === "both") return _("Both (fttrN + br-tr069)");
				return _("Bridge / LAN (fttrN port)");
			});
			preview(s, "_target_preview", _("Original ACS target"), (id) => {
				const target = String(data.get("fttr", id, "target_ip") || "—");
				const port = String(data.get("fttr", id, "target_port") || uciDefaults.acs_redirect.target_port);
				return `${target}:${port}`;
			});
			preview(s, "_path_mode_preview", _("CWMP path matching"), (id) => {
				const raw = String(data.get("fttr", id, "path") ?? "").trim();
				if (raw === "*") return _("Explicit wildcard (* — any valid path)");
				if (raw.startsWith("/")) return _("Exact path: %s").format(raw);
				return _("Missing path (edit required)");
			});
			preview(s, "_device_preview", _("Target FTTR ONU"), (id) => {
				const devId = String(data.get("fttr", id, "device") || "").trim();
				if (!devId) return _("All online FTTR ONUs (scope-filtered)");
				const row = data
					.sections("fttr", "device")
					.find(
						(d) => d[".name"] === devId || String(d.optical_sn || "").toUpperCase() === devId.toUpperCase(),
					);
				if (!row) return devId;
				const label = String(row.name || "").trim();
				const sn = String(row.optical_sn || "").trim();
				return label && sn ? `${label} (${sn})` : label || sn || devId;
			});

			const rEnabled = field(s, L.form.Flag, "enabled", _("Enable rule"));
			omitRuntimeDefault(rEnabled, uciDefaults.acs_redirect.enabled);
			rEnabled.rmempty = false;
			rEnabled.modalonly = true;

			const rName = field(s, L.form.Value, "name", _("Rule name"));
			rName.optional = true;
			rName.rmempty = true;
			rName.modalonly = true;

			const rScope = choice(s, "scope", _("Scope"), [
				["lan", _("Bridge / LAN (fttrN port)")],
				["management", _("TR069 management (br-tr069)")],
				["both", _("Both (fttrN + br-tr069)")],
			]);
			omitRuntimeDefault(rScope, uciDefaults.acs_redirect.scope);
			rScope.modalonly = true;

			const rTarget = field(s, L.form.Value, "target_ip", _("Target ACS IPv4 / CIDR"));
			rTarget.rmempty = false;
			rTarget.modalonly = true;
			rTarget.placeholder = "10.0.0.1 / 10.20.30.0/24";
			rTarget.validate = (_id, value) => validIpv4OrCidr(value);

			const rPort = field(s, L.form.Value, "target_port", _("Target TCP port"), "port");
			omitRuntimeDefault(rPort, uciDefaults.acs_redirect.target_port);
			rPort.rmempty = false;
			rPort.modalonly = true;

			const rPath = field(s, L.form.Value, "path", _("CWMP POST path"));
			rPath.optional = false;
			rPath.rmempty = false;
			rPath.modalonly = true;
			rPath.placeholder = _("%s or *").format(uciPresets.acs_redirect.path);
			rPath.description = _(
				"Required. Enter an exact path starting with '/' (e.g. '/tr069') to restrict to that path, or enter '*' explicitly to wildcard any valid CWMP POST path. Active rules share the accepted path set of their target listener (LAN vs br-tr069).",
			);
			rPath.validate = (_id, value) => validAcsRedirectPath(value);

			const rDevice = field(s, L.form.RichListValue, "device", _("Target FTTR ONU"));
			rDevice.optional = true;
			rDevice.rmempty = true;
			rDevice.modalonly = true;
			rDevice.default = uciDefaults.acs_redirect.device;
			rDevice.description = _(
				"Restricts LAN interception to the ONU's fttrN port (never router eth/wlan ports; bridged downstream hosts behind fttrN share the L2 port) and isolates br-tr069 management rules by unique ONU management IPv4.",
			);
			dynamicChoices(rDevice, () => [
				["", _("All online FTTR ONUs (fttrN / br-tr069)")],
				...data.sections("fttr", "device").map((row): [string, string] => {
					const name = String(row.name || "").trim();
					const sn = String(row.optical_sn || "").trim();
					return [row[".name"], name && sn ? `${name} (${sn})` : name || sn || row[".name"]];
				}),
			]);
		});
	}

	const { section: dns } = settingsSection(
		section,
		"redirect",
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
	grid(section, "redirect", "_dns_redirect_rule", "dns_redirect_rule", _("Management DNS rules"), (s) => {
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
