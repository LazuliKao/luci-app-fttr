// SPDX-License-Identifier: Apache-2.0

import { uciDefaults } from "../../../api/generated/uci-defaults";
import type { PlatformInfoReply } from "../../contracts/api";
import type { FttrStatus } from "../../contracts/status";
import { configData } from "../draft";
import { choice, field, omitRuntimeDefault, tabfield } from "../form";
import { settingsSection } from "../settings";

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

export function addBasicSection(
	section: LuCI.form.AbstractSection,
	platform: PlatformInfoReply,
	status?: Pick<FttrStatus, "downstream" | "npu">,
): void {
	const data = configData(section.map);

	if (
		platform.platform_id === "h3c-hm2004-du" ||
		platform.platform_id === "fiberhome-an4475-g2" ||
		platform.platform_id === "tianyi-tyfza1" ||
		status?.downstream
	) {
		addDownstream(section, status?.downstream, status?.npu);
	}
	if (platform.operations?.gspon_symmetric_discovery) {
		const id = "pon_discovery";
		const key = "gspon_symmetric_discovery_enabled";
		const fallback = uciDefaults.pon_discovery.gspon_symmetric_discovery_enabled;
		const gspon = tabfield(section, "basic", L.form.Flag, key, _("Advertise GSPON symmetric mode"));
		omitRuntimeDefault(gspon, fallback);
		gspon.rmempty = false;
		gspon.cfgvalue = () => String(data.get("fttr", id, key) ?? fallback);
		gspon.write = (_, value) => {
			if (!data.get("fttr", id)) data.add("fttr", id, id);
			data.set("fttr", id, key, value);
		};
		gspon.remove = () => {
			if (data.get("fttr", id)) data.unset("fttr", id, key);
		};
		gspon.description = _("Allows ONU discovery in 2.5G symmetric mode. Restart FTTR to apply changes.");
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

	const { section: p } = settingsSection(section, "basic", "provisioning", _("provisioning policy"));
	let option: LuCI.form.Value = field(p, L.form.Flag, "enabled", _("Enable provisioning"));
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
}
