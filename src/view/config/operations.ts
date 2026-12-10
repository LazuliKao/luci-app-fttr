// SPDX-License-Identifier: Apache-2.0

import type { ConfigData } from "./draft";
import { list, snapshot } from "./model";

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
