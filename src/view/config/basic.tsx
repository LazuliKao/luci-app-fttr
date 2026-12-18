// SPDX-License-Identifier: Apache-2.0

import { uciDefaults, uciPresets } from "../../api/generated/uci-defaults";
import type { PlatformInfoReply } from "../contracts/api";
import { uploadSmartlinkCert } from "../contracts/api";
import type { Capabilities } from "../contracts/capabilities";
import type { FttrStatus } from "../contracts/status";
import { configData } from "./draft";
import { choice, dynamicChoices, field, grid, omitRuntimeDefault, preview, tabfield } from "./form";
import { settingsSection } from "./settings";

function addDownstream(
	section: LuCI.form.AbstractSection,
	status: FttrStatus["downstream"],
	npu: FttrStatus["npu"],
): void {
	const data = configData(section.map);
	const configure = (key: string, title: string) => {
		const option = tabfield(section, "basic", L.form.Value, `_downstream_${key}`, title);
		option.optional = true;
		option.rmempty = true;
		option.cfgvalue = () => String(data.get("fttr", "downstream", key) ?? "");
		option.write = (_id, value) => {
			if (!data.get("fttr", "downstream")) data.add("fttr", "downstream", "downstream");
			data.set("fttr", "downstream", key, value);
		};
		option.remove = () => {
			if (data.get("fttr", "downstream")) data.unset("fttr", "downstream", key);
		};
		return option;
	};
	const bridge = configure("bridge", _("FTTR downstream bridge"));
	omitRuntimeDefault(bridge, uciDefaults.downstream.bridge);
	bridge.placeholder = uciDefaults.downstream.bridge;
	bridge.description = _("Name of an existing Linux bridge. Leave blank to use %s. Restart FTTR to apply.").format(
		uciDefaults.downstream.bridge,
	);
	bridge.validate = (_id, value) =>
		!value || (typeof value === "string" && /^[a-zA-Z0-9_.-]{1,15}$/.test(value) && ![".", ".."].includes(value))
			? true
			: _("Enter a valid Linux interface name (up to 15 characters).");
	const ports = configure("bridge_ports", _("FTTR downstream bridge port limit"));
	ports.datatype = "and(uinteger,range(1,128))";
	ports.placeholder = _("All available");
	ports.description = _(
		"Bridge existing fttr1 through fttrN. This does not create ports or reserve ONU IDs. Leave blank to select all available ports. Restart FTTR to apply.",
	);
	const running = tabfield(section, "basic", L.form.DummyValue, "_downstream_status", _("Running downstream bridge"));
	running.cfgvalue = () => {
		if (!status) return _("Status unavailable");
		return [
			status.bridge || "—",
			status.bridge_ports == null ? _("All available") : `fttr1–fttr${status.bridge_ports}`,
			_("%d of %d available ports in this bridge").format(
				status.ports.filter((port) => port.master === status.bridge).length,
				status.ports.length,
			),
			status.bridge && !status.bridge_available ? _("Waiting for bridge") : "",
			status.pending_restart ? _("Pending restart") : "",
			npu?.bridge && status.bridge && npu.bridge !== status.bridge
				? _("NPU policy uses a different bridge: %s").format(npu.bridge)
				: "",
			status.config_error,
			status.apply_error,
		]
			.filter(Boolean)
			.join(" · ");
	};
}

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

export function addBasic(
	section: LuCI.form.AbstractSection,
	tab: string,
	platform: PlatformInfoReply,
	capabilities?: Capabilities,
	status?: Pick<FttrStatus, "downstream" | "npu">,
): void {
	const data = configData(section.map);
	section.tab("basic", tab);
	if (
		platform.platform_id === "h3c-hm2004-du" ||
		platform.platform_id === "fiberhome-an4475-g2" ||
		platform.platform_id === "tianyi-tyfza1" ||
		status?.downstream
	) {
		addDownstream(section, status?.downstream, status?.npu);
	}
	if (platform.platform_id === "fiberhome-an4475-g2") {
		const { section: fiberhome, id } = settingsSection(
			section,
			"basic",
			"fiberhome",
			_("FiberHome interfaces"),
			"fiberhome",
			{
				onu_count: uciDefaults.fiberhome.onu_count,
			},
		);
		const count = field(fiberhome, L.form.Value, "onu_count", _("ONU interface count"), "range(1,128)");
		count.default = uciDefaults.fiberhome.onu_count;
		count.rmempty = false;
		count.description = _(
			"Reserves ONU IDs 0 through count − 1. Restart FTTR to apply; this does not guarantee concurrent ONU capacity.",
		);
		const snapshot = field(fiberhome, L.form.Flag, "rx_snapshot", _("FSL RX register snapshots"));
		omitRuntimeDefault(snapshot, uciDefaults.fiberhome.rx_snapshot);
		snapshot.rmempty = false;
		snapshot.description = _(
			"Off by default. Logs up to three RX register snapshots at 30-second intervals after restart. Restart FTTR to apply changes.",
		);
		const status = field(fiberhome, L.form.DummyValue, "_count_status", _("Saved / active count"));
		status.cfgvalue = () => {
			const saved = Number(data.get("fttr", id, "onu_count") || uciDefaults.fiberhome.onu_count);
			const active = platform.onus.length;
			return `${saved} / ${active}${saved !== active ? ` · ${_("Pending restart")}` : ""}`;
		};
	}
	const { section: a, id: acsId } = settingsSection(section, "basic", "acs", _("ACS listener"));
	let option: LuCI.form.Value = field(a, L.form.Flag, "enabled", _("Enable ACS"));
	omitRuntimeDefault(option, uciDefaults.acs.enabled);
	option.rmempty = false;
	option = field(a, L.form.Value, "port", _("Listen port"), "port");
	omitRuntimeDefault(option, uciDefaults.acs.port);
	option.rmempty = false;
	option = field(a, L.form.Value, "path", _("CWMP path"));
	omitRuntimeDefault(option, uciDefaults.acs.path);
	option.rmempty = false;
	option.validate = (_id, value) =>
		typeof value === "string" && value.startsWith("/") ? true : _("The path must start with '/'.");
	option = field(a, L.form.Value, "username", _("HTTP Basic username"));
	option.optional = true;
	option.rmempty = true;
	option = field(a, L.form.Value, "password", _("HTTP Basic password"));
	option.password = true;
	option.optional = true;
	option.rmempty = true;
	const { section: management, id: managementId } = settingsSection(
		section,
		"basic",
		"management",
		_("management network"),
	);
	option = field(management, L.form.Flag, "enabled", _("Enable management network"));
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

	const { section: dns } = settingsSection(
		section,
		"basic",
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
	grid(section, "basic", "_dns_redirect_rule", "dns_redirect_rule", _("Management DNS rules"), (s) => {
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

	const { section: p } = settingsSection(section, "basic", "provisioning", _("provisioning policy"));
	option = field(p, L.form.Flag, "enabled", _("Enable provisioning"));
	omitRuntimeDefault(option, uciDefaults.provisioning.enabled);
	option.rmempty = false;
	option = field(p, L.form.Flag, "allow_unsupported_as_bridge", _("Allow unsupported ONUs as bridge"));
	omitRuntimeDefault(option, uciDefaults.provisioning.allow_unsupported_as_bridge);
	option.rmempty = false;
	option.description = _(
		"Automatically provision standard G.988 transparent Layer 2 bridge for unrecognized or third-party GPON ONUs in O5 state.",
	);
	option = choice(p, "mode", _("Synchronization mode"), [
		["auto", _("Automatic")],
		["manual", _("Manual")],
	]);
	omitRuntimeDefault(option, uciDefaults.provisioning.mode);
	option.description = _(
		"Manual mode only saves configuration; use Apply differences on the Synchronization page to send it to devices. Automatic mode synchronizes after Save & Apply when Configuration changed is selected.",
	);
	option = field(p, L.form.MultiValue, "trigger", _("Automatic triggers"));
	for (const [value, label] of [
		["config_change", _("Configuration changed")],
		["device_online", _("Device online")],
		["cwmp_boot", _("CWMP boot")],
		["program_start", _("Program start")],
		["periodic", _("Periodic")],
	] as const)
		option.value(value, label);
	omitRuntimeDefault(option, uciDefaults.provisioning.trigger);
	option.retain = true;
	option.depends("mode", "auto");
	option = field(p, L.form.Value, "interval_minutes", _("Periodic synchronization interval (minutes)"));
	omitRuntimeDefault(option, uciDefaults.provisioning.interval_minutes);
	option.retain = true;
	option.depends("mode", "auto");
	option.validate = (_id, value) =>
		typeof value === "string" &&
		/^(0|[1-9][0-9]*)$/.test(value) &&
		(Number(value) === 0 || (Number(value) >= 1 && Number(value) <= 1440))
			? true
			: _("Use 0 to disable, or 1–1440 minutes.");
	option = field(p, L.form.Value, "freshness", _("CWMP freshness (seconds)"), "range(1,86400)");
	omitRuntimeDefault(option, uciDefaults.provisioning.freshness);

	if (capabilities?.features["mqtt-bridge"] ?? capabilities?.features.mqtt ?? true) {
		const { section: mqttBridge } = settingsSection(section, "basic", "mqtt_bridge", _("MQTT redirect"));
		const enabled = field(mqttBridge, L.form.Flag, "enabled", _("Enable bridge-mode MQTT redirect"));
		omitRuntimeDefault(enabled, uciDefaults.mqtt_bridge.enabled);
		enabled.rmempty = false;
		enabled.description = _(
			"Off by default. In pure bridge mode where the upstream router assigns LAN IPv4 via DHCP, selectively redirects verified HL202 sub-gateways' upstream MQTT (TCP 1883) connections to this controller's embedded broker without altering NAT-mode ONUs or downstream clients.",
		);
	}

	if (capabilities?.features["acs-bridge"] ?? capabilities?.features.acs ?? true) {
		const { section: acsBridge } = settingsSection(section, "basic", "acs_bridge", _("ACS redirect"));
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

		grid(section, "basic", "_acs_redirect", "acs_redirect", _("ACS redirect rules (FTTR ONUs)"), (s) => {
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

	if (capabilities?.features.smartlink ?? true) {
		const { section: smartlink } = settingsSection(section, "basic", "smartlink", _("SmartLink (HWTC K155)"));
		const slEnabled = field(smartlink, L.form.Flag, "enabled", _("Enable SmartLink listener"));
		omitRuntimeDefault(slEnabled, uciDefaults.smartlink.enabled);
		slEnabled.rmempty = false;
		slEnabled.description = _(
			"Off by default. Enables UDP 38000 discovery and TCP 38445 mutual-TLS provisioning for HWTC K155 sub-gateways.",
		);

		const slInterface = field(smartlink, L.form.Value, "interface", _("Discovery interface"));
		omitRuntimeDefault(slInterface, uciDefaults.smartlink.interface);
		slInterface.placeholder = uciDefaults.smartlink.interface;
		slInterface.depends("enabled", "1");
		slInterface.validate = (_id, value) =>
			!value ||
			(typeof value === "string" && /^[a-zA-Z0-9_.-]{1,15}$/.test(value) && ![".", ".."].includes(value))
				? true
				: _("Enter a valid Linux interface name (up to 15 characters).");

		const slLocalIp = field(smartlink, L.form.Value, "local_ip", _("Controller IPv4 (optional)"));
		slLocalIp.optional = true;
		slLocalIp.rmempty = true;
		slLocalIp.datatype = "ip4addr";
		slLocalIp.depends("enabled", "1");
		slLocalIp.description = _(
			"Optional unicast IPv4 advertised in SmartLink discovery responses; auto-detected from the interface if omitted.",
		);

		const slLocalMac = field(smartlink, L.form.Value, "local_mac", _("Controller MAC (optional)"));
		slLocalMac.optional = true;
		slLocalMac.rmempty = true;
		slLocalMac.datatype = "macaddr";
		slLocalMac.depends("enabled", "1");

		const validateDerPath = (_id: string, value: unknown): true | string => {
			const text = typeof value === "string" ? value.trim() : "";
			if (!text) return true;
			if (!text.startsWith("/") || text.split("/").includes("..") || /\s/.test(text)) {
				return _("Enter an absolute file path without '..' or whitespace.");
			}
			return true;
		};

		const slCertDer = field(smartlink, L.form.Value, "cert_der", _("Server leaf certificate (DER)"));
		omitRuntimeDefault(slCertDer, uciDefaults.smartlink.cert_der);
		slCertDer.placeholder = uciDefaults.smartlink.cert_der;
		slCertDer.depends("enabled", "1");
		slCertDer.validate = validateDerPath;

		const slCaDer = field(smartlink, L.form.Value, "ca_der", _("Client trust CA certificate (DER)"));
		omitRuntimeDefault(slCaDer, uciDefaults.smartlink.ca_der);
		slCaDer.placeholder = uciDefaults.smartlink.ca_der;
		slCaDer.depends("enabled", "1");
		slCaDer.validate = validateDerPath;

		const slKeyDer = field(smartlink, L.form.Value, "key_der", _("Server private key (DER)"));
		omitRuntimeDefault(slKeyDer, uciDefaults.smartlink.key_der);
		slKeyDer.placeholder = uciDefaults.smartlink.key_der;
		slKeyDer.depends("enabled", "1");
		slKeyDer.validate = validateDerPath;

		const slAllowExpired = field(
			smartlink,
			L.form.Flag,
			"allow_expired_certs",
			_("Allow expired client certificates (diagnostic)"),
		);
		omitRuntimeDefault(slAllowExpired, uciDefaults.smartlink.allow_expired_certs);
		slAllowExpired.rmempty = false;
		slAllowExpired.depends("enabled", "1");
		slAllowExpired.description = _(
			"Diagnostic compatibility option for legacy factory HiLink certificates whose validity window has expired; chain and signature checks remain enforced.",
		);

		const slUpload = field(smartlink, L.form.DummyValue, "_smartlink_upload", _("Drag & drop certificates"));
		slUpload.depends("enabled", "1");
		slUpload.description = _(
			"Drop or select .der or .pem files (PEM chains and PKCS#1/PKCS#8 keys are converted to DER automatically, with 0600 permissions applied to key.der).",
		);
		slUpload.renderWidget = (id) => {
			const toBase64 = (buf: ArrayBuffer): string => {
				const bytes = new Uint8Array(buf);
				let bin = "";
				for (let i = 0; i < bytes.length; i += 0x8000) {
					bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
				}
				return btoa(bin);
			};
			const slots: Array<{
				kind: "leaf" | "ca" | "key";
				option: "cert_der" | "ca_der" | "key_der";
				label: string;
				hint: string;
			}> = [
				{ kind: "leaf", option: "cert_der", label: _("Leaf cert"), hint: ".der / .pem" },
				{ kind: "ca", option: "ca_der", label: _("Client trust CA"), hint: ".der / .pem" },
				{ kind: "key", option: "key_der", label: _("Private key"), hint: ".der / .pem" },
			];
			const statusLine = (<div style="margin-top:6px;font-size:85%;color:var(--fttr-muted)" />) as HTMLElement;
			const gridWrap = (
				<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px" />
			) as HTMLElement;

			for (const slot of slots) {
				const input = (
					<input type="file" accept=".der,.crt,.cer,.pem,.key" style="display:none" />
				) as HTMLInputElement;
				const badge = (<div style="font-size:80%;opacity:0.75;margin-top:2px">{slot.hint}</div>) as HTMLElement;
				const box = (
					<div
						style="border:1.5px dashed var(--fttr-border,currentColor);border-radius:6px;padding:10px 12px;text-align:center;cursor:pointer;transition:opacity 0.15s"
						title={_("Click or drag file here")}
					>
						<div style="font-weight:600;font-size:90%">{slot.label}</div>
						{badge}
					</div>
				) as HTMLElement;

				const uploadFile = async (file: File) => {
					if (!L.hasViewPermission()) return;
					if (file.size > 48 * 1024) {
						statusLine.style.color = "var(--fttr-danger, #c62828)";
						statusLine.textContent = _("%s: file exceeds 48 KiB limit.").format(slot.label);
						return;
					}
					badge.textContent = _("Uploading…");
					try {
						const b64 = toBase64(await file.arrayBuffer());
						const reply = await uploadSmartlinkCert(slot.kind, b64);
						if ("error" in reply) {
							badge.textContent = slot.hint;
							statusLine.style.color = "var(--fttr-danger, #c62828)";
							statusLine.textContent = `${slot.label}: ${reply.error}`;
							return;
						}
						badge.textContent = `✓ ${reply.bytes} B`;
						statusLine.style.color = "var(--fttr-success, #2e7d32)";
						statusLine.textContent = _("%s installed to %s").format(slot.label, reply.path);
						if (!data.get("fttr", "smartlink")) data.add("fttr", "smartlink", "smartlink");
						data.set("fttr", "smartlink", slot.option, reply.path);
						const opt = smartlink.getOption(slot.option);
						const ui = opt?.getUIElement(id);
						if (ui) {
							ui.setValue(reply.path);
							opt?.triggerValidation(id);
						}
					} catch (err) {
						badge.textContent = slot.hint;
						statusLine.style.color = "var(--fttr-danger, #c62828)";
						statusLine.textContent = `${slot.label}: ${String(err)}`;
					}
				};

				box.addEventListener("click", () => input.click());
				box.addEventListener("dragover", (e) => {
					e.preventDefault();
					box.style.opacity = "0.7";
				});
				box.addEventListener("dragleave", () => {
					box.style.opacity = "1";
				});
				box.addEventListener("drop", (e) => {
					e.preventDefault();
					box.style.opacity = "1";
					const file = e.dataTransfer?.files.item(0);
					if (file) void uploadFile(file);
				});
				input.addEventListener("change", () => {
					const file = input.files?.item(0);
					if (file) void uploadFile(file);
					input.value = "";
				});
				gridWrap.appendChild(box);
				gridWrap.appendChild(input);
			}

			return (
				<div>
					{gridWrap}
					{statusLine}
				</div>
			) as HTMLElement;
		};
	}
}
