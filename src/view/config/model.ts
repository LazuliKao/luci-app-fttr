// SPDX-License-Identifier: Apache-2.0
import type { DeviceSync } from "../../api/generated/types";
import type { SubGateway } from "../contracts/status";
import type { ConfigData } from "./draft";

export const serviceLabels = ["INTERNET", "OTHER", "IPTV", "VOIP"];
export const lanPorts = ["lan1", "lan2", "lan3", "lan4"] as const;
export const configKinds = ["template", "wifi", "network", "group", "device"] as const;
export type ConfigKind = (typeof configKinds)[number];
export interface ConfigRow {
	".name": string;
	[key: string]: unknown;
}
export type ConfigSnapshot = Record<ConfigKind, ConfigRow[]>;

export function list(value: unknown): string[] {
	return Array.isArray(value)
		? value.map(String)
		: String(value ?? "")
				.split(/\s+/)
				.filter(Boolean);
}

export function snapshot(source: ConfigData = L.uci): ConfigSnapshot {
	const read = (kind: ConfigKind): ConfigRow[] =>
		source
			.sections("fttr", kind)
			.map((row) =>
				Object.fromEntries(
					Object.entries(row).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]),
				),
			) as ConfigRow[];
	return {
		template: read("template"),
		wifi: read("wifi"),
		network: read("network"),
		group: read("group"),
		device: read("device"),
	};
}

export function label(row: ConfigRow): string {
	return String(row.name || row.ssid || row.optical_sn || row[".name"]);
}

export function wifiChoices(data: ConfigSnapshot, template: string): Array<[string, string]> {
	return data.wifi.filter((wifi) => wifi.template === template).map((wifi) => [wifi[".name"], label(wifi)]);
}

export function templateAdapters(data: ConfigSnapshot, template: string): Set<string> {
	const groups = new Set(data.group.filter((group) => group.template === template).map((group) => group[".name"]));
	const adapters = new Set<string>();
	for (const device of data.device) {
		if (!groups.has(String(device.group || ""))) continue;
		const adapter = String(device.provisioning_adapter || "").trim();
		adapters.add(adapter || "none");
	}
	return adapters;
}

export function templateDevices(data: ConfigSnapshot, template: string): ConfigRow[] {
	const groups = new Set(data.group.filter((group) => group.template === template).map((group) => group[".name"]));
	return data.device.filter((device) => groups.has(String(device.group || "")));
}

export function boundNetworksForWifi(data: ConfigSnapshot, wifiId: string, template: string): ConfigRow[] {
	return data.network.filter((network) => network.template === template && list(network.ssid).includes(wifiId));
}

/** A LAN port or SSID that carries exactly one untagged VLAN, or the default network. */
export type Endpoint = { kind: "port"; id: string } | { kind: "ssid"; id: string };

export interface EndpointBinding {
	network: string;
	tagged: boolean;
}

/** The first network of `template` that binds `endpoint`; undefined means the default network. */
export function endpointBinding(
	data: ConfigSnapshot,
	template: string,
	endpoint: Endpoint,
): EndpointBinding | undefined {
	for (const network of data.network) {
		if (network.template !== template) continue;
		const id = network[".name"];
		if (endpoint.kind === "ssid") {
			if (list(network.ssid).includes(endpoint.id)) return { network: id, tagged: false };
		} else if (list(network.port).includes(endpoint.id)) {
			return { network: id, tagged: false };
		} else if (list(network.tagged_port).includes(endpoint.id)) {
			return { network: id, tagged: true };
		}
	}
	return undefined;
}

/** Device-dependent limits of one template, derived from the adapters of the devices using it. */
export interface TemplateRules {
	adapters: Set<string>;
	/** OpenWrt OMCI requires 802.1p priority 0. */
	zeroPriority: boolean;
	/** OpenWrt OMCI requires unique VLAN IDs within the template. */
	uniqueVlan: boolean;
	/** Tagged LAN ports are only supported when every device uses OpenWrt OMCI. */
	taggedPorts: boolean;
	/** HWTC SmartLink provisions WLAN only. */
	wanNetworks: boolean;
}

export function templateRules(data: ConfigSnapshot, template: string): TemplateRules {
	const adapters = templateAdapters(data, template);
	return {
		adapters,
		zeroPriority: adapters.has("openwrt-omci"),
		uniqueVlan: adapters.has("openwrt-omci"),
		taggedPorts: ![...adapters].some((adapter) => adapter !== "openwrt-omci"),
		wanNetworks: !adapters.has("hwtc-smartlink"),
	};
}

export interface DeviceIdentity {
	name: string;
	/** Verified encryption modes; null when the device has no resolved contract. */
	modes: string[] | null;
}

export type DeviceLookup = (device: ConfigRow) => DeviceIdentity;

export function deviceLookup(connected: SubGateway[] = [], devices: DeviceSync[] = []): DeviceLookup {
	return (device) => {
		const serial = String(device.optical_sn || "").toUpperCase();
		const onu = connected.find((item) => item.serial_number.toUpperCase() === serial);
		const sync = devices.find((item) => item.optical_sn.toUpperCase() === serial);
		return {
			name: onu?.model || sync?.name || serial || String(device[".name"]),
			modes: sync?.provisioning.status === "enabled" ? sync.provisioning.wlan_modes : null,
		};
	};
}

/** Names of the template's devices whose verified modes exclude `mode`. */
export function securityRejections(
	data: ConfigSnapshot,
	template: string,
	mode: string,
	lookup: DeviceLookup,
): string[] {
	if (!mode) return [];
	return templateDevices(data, template)
		.map(lookup)
		.filter((device) => device.modes && !device.modes.includes(mode))
		.map((device) => device.name);
}
