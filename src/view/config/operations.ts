// SPDX-License-Identifier: Apache-2.0

import type { ConfigData } from "./draft";
import { type ConfigKind, type Endpoint, list, snapshot } from "./model";

export function removeTemplate(id: string, source: ConfigData = L.uci): void {
	const data = snapshot(source);
	if (data.group.some((group) => group.template === id)) throw new Error(_("Template is in use."));
	for (const wifi of data.wifi) if (wifi.template === id) removeWifi(wifi[".name"], source);
	for (const row of [...data.network, ...data.wifi]) if (row.template === id) source.remove("fttr", row[".name"]);
}

export function removeGroup(id: string, source: ConfigData = L.uci): void {
	if (snapshot(source).device.some((device) => device.group === id))
		throw new Error(_("Group is used by devices. Reassign those devices before deleting it."));
}

export function removeWifi(id: string, source: ConfigData = L.uci): void {
	for (const network of snapshot(source).network) {
		const refs = list(network.ssid);
		if (refs.includes(id)) {
			const remaining = refs.filter((ref) => ref !== id);
			if (remaining.length) source.set("fttr", network[".name"], "ssid", remaining);
			else source.unset("fttr", network[".name"], "ssid");
		}
	}
}

export function canMoveWifi(id: string, template: string, source: ConfigData = L.uci): boolean {
	return !snapshot(source).network.some(
		(network) => list(network.ssid).includes(id) && network.template !== template,
	);
}

/** A network keeps SSID references only within its template, so moving requires unbinding first. */
export function canMoveNetwork(id: string, template: string, source: ConfigData = L.uci): boolean {
	const network = snapshot(source).network.find((row) => row[".name"] === id);
	return !network || network.template === template || !list(network.ssid).length;
}

function writeList(source: ConfigData, id: string, key: string, values: string[]): void {
	if (values.length) source.set("fttr", id, key, values);
	else source.unset("fttr", id, key);
}

/**
 * Bind an endpoint to exactly one network of `template`, or to none (the
 * default network) when `network` is empty. Any other binding of the endpoint
 * in the template is removed in the same step.
 */
export function bindEndpoint(
	template: string,
	endpoint: Endpoint,
	network: string,
	tagged = false,
	source: ConfigData = L.uci,
): void {
	const data = snapshot(source);
	const networks = data.network.filter((row) => row.template === template);
	if (network && !networks.some((row) => row[".name"] === network))
		throw new Error(_("Select a network belonging to this template."));
	if (endpoint.kind === "ssid" && !data.wifi.some((row) => row[".name"] === endpoint.id && row.template === template))
		throw new Error(_("Select SSIDs belonging to this network's template."));
	if (endpoint.kind === "ssid" && tagged) throw new Error(_("SSIDs carry untagged traffic only."));
	const keys = endpoint.kind === "ssid" ? ["ssid"] : ["port", "tagged_port"];
	const target = endpoint.kind === "ssid" ? "ssid" : tagged ? "tagged_port" : "port";
	for (const row of networks) {
		const id = row[".name"];
		for (const key of keys) {
			const current = list(row[key]);
			const next = current.filter((value) => value !== endpoint.id);
			if (id === network && key === target) next.push(endpoint.id);
			if (next.length !== current.length || next.some((value, index) => value !== current[index]))
				writeList(source, id, key, next);
		}
	}
}

export function nextSectionId(kind: ConfigKind, source: ConfigData = L.uci): string {
	let index = 1;
	while (source.get("fttr", `fttr_${kind}_${index}`)) index++;
	return `fttr_${kind}_${index}`;
}

function copyOptions(
	source: ConfigData,
	from: Record<string, unknown>,
	to: string,
	override: Record<string, unknown>,
): void {
	for (const [key, value] of Object.entries({ ...from, ...override })) {
		// UCI cannot stage a new explicit empty scalar; omit such options.
		if (key.startsWith(".") || value == null || value === "") continue;
		if (Array.isArray(value) && !value.length) continue;
		source.set("fttr", to, key, Array.isArray(value) ? value.map(String) : String(value));
	}
}

/** Copy a template with its SSIDs and networks; groups and devices are not copied. */
export function duplicateTemplate(id: string, source: ConfigData = L.uci): string {
	const data = snapshot(source);
	const template = data.template.find((row) => row[".name"] === id);
	if (!template) throw new Error(_("Select an existing template."));
	const copy = nextSectionId("template", source);
	source.add("fttr", "template", copy);
	copyOptions(source, template, copy, { name: _("%s (copy)").format(String(template.name || id)) });
	const wifiIds = new Map<string, string>();
	for (const wifi of data.wifi.filter((row) => row.template === id)) {
		const wifiCopy = nextSectionId("wifi", source);
		source.add("fttr", "wifi", wifiCopy);
		copyOptions(source, wifi, wifiCopy, { template: copy });
		wifiIds.set(wifi[".name"], wifiCopy);
	}
	for (const network of data.network.filter((row) => row.template === id)) {
		const networkCopy = nextSectionId("network", source);
		source.add("fttr", "network", networkCopy);
		copyOptions(source, network, networkCopy, {
			template: copy,
			ssid: list(network.ssid).flatMap((ref) => wifiIds.get(ref) ?? []),
		});
	}
	return copy;
}
