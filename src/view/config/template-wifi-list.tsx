// SPDX-License-Identifier: Apache-2.0

import { Badge } from "../components/badge";
import { type ConfigRow, type ConfigSnapshot, label, securityRejections } from "./model";
import type { TemplateDndController } from "./template-dnd";
import type { ConfigIssue } from "./validation";
import { issuesFor, renderDragHandle } from "./workspace";

const SECURITY_LABELS: Record<string, string> = {
	"wpa2-psk": "WPA2-PSK",
	"wpa-psk/wpa2-psk": "WPA/WPA2-PSK",
	"wpa3-sae": "WPA3-SAE",
	"wpa2-psk/wpa3-sae": "WPA2/WPA3",
	none: _("Open"),
};

export function bandLabel(radio: unknown): string {
	return radio === "2g" ? "2.4 GHz" : "5 GHz";
}

export function securityLabel(security: unknown): string {
	const value = String(security || "");
	return value ? (SECURITY_LABELS[value] ?? value) : _("Keep key");
}

export function isWifiDisabled(row: ConfigRow): boolean {
	return row.enabled === "0" || row.enabled === "false";
}

export interface DefaultWifiListProps {
	snap: ConfigSnapshot;
	templateId: string;
	networks: ConfigRow[];
	unboundWifis: ConfigRow[];
	totalWifiCount: number;
	issues: ConfigIssue[];
	lookup: ReturnType<typeof import("./model").deviceLookup>;
	readonly: boolean;
	dnd?: TemplateDndController;
	onAddWifi: () => void;
	onMoveSsid: (wifiId: string, networkId: string) => void;
	onEditWifi: (wifiId: string) => void;
	onDeleteWifi: (wifiId: string) => void;
}

export function renderDefaultWifiList(props: DefaultWifiListProps): HTMLElement {
	const {
		snap,
		templateId,
		networks,
		unboundWifis,
		totalWifiCount,
		issues,
		lookup,
		readonly,
		dnd,
		onAddWifi,
		onMoveSsid,
		onEditWifi,
		onDeleteWifi,
	} = props;

	const dropZone = (
		<div class="fttr-tpl-wifi-drop-zone" data-drop-zone="default-wifi">
			{unboundWifis.length ? (
				<div class="fttr-tpl-wifi-list">
					{unboundWifis.map((wifi) => {
						const wifiId = wifi[".name"];
						const security = String(wifi.security || "");
						const rejected = securityRejections(snap, templateId, security, lookup);
						const disabled = isWifiDisabled(wifi);
						const wifiIssues = issuesFor(issues, "wifi", wifiId);
						const handle =
							!readonly && dnd && networks.length
								? renderDragHandle(_("Drag to bind to a VLAN network"))
								: null;
						const card = (
							<div
								class={`fttr-tpl-wifi-card${rejected.length || wifiIssues.length ? " has-warning" : ""}`}
								data-wifi-id={wifiId}
							>
								<div class="fttr-tpl-wifi-lead">
									{handle}
									<div class="fttr-tpl-wifi-info">
										<strong>{String(wifi.ssid || wifiId)}</strong>
										<Badge tone="neutral">{bandLabel(wifi.radio)}</Badge>
										<Badge tone={rejected.length ? "warning" : "neutral"}>
											{rejected.length
												? `${securityLabel(security)} (${_("not supported")})`
												: securityLabel(security)}
										</Badge>
										{disabled ? <Badge tone="neutral">{_("Disabled")}</Badge> : null}
										{wifiIssues.map((issue) => (
											<Badge tone="danger">{issue.message}</Badge>
										))}
									</div>
								</div>
								<div class="fttr-tpl-wifi-actions">
									{networks.length ? (
										<select
											class="cbi-input-select fttr-tpl-inline-select"
											aria-label={_("Bind to network")}
											disabled={readonly}
											onchange={(event: Event) => {
												const selectEl = event.currentTarget as HTMLSelectElement;
												if (!selectEl.value) return;
												onMoveSsid(wifiId, selectEl.value);
											}}
										>
											<option value="">{_("Bind to network…")}</option>
											{networks.map((net) => (
												<option value={net[".name"]}>
													{label(net)} (VLAN {String(net.vlan ?? "—")})
												</option>
											))}
										</select>
									) : null}
									<button
										class="cbi-button cbi-button-action fttr-tpl-btn-sm"
										type="button"
										disabled={readonly}
										onclick={() => onEditWifi(wifiId)}
									>
										{_("Edit")}
									</button>
									<button
										class="cbi-button cbi-button-negative fttr-tpl-btn-sm"
										type="button"
										disabled={readonly}
										onclick={() => onDeleteWifi(wifiId)}
									>
										{_("Delete")}
									</button>
								</div>
							</div>
						) as HTMLElement;
						if (handle && dnd) {
							dnd.bindDragHandle(handle, card, { kind: "wifi", wifiId, currentNetwork: "" });
						}
						return card;
					})}
				</div>
			) : (
				<div class="fttr-tpl-default-box">
					<span class="fttr-muted">
						{totalWifiCount
							? _("All SSIDs in this template are bound to a VLAN network above.")
							: _("No SSIDs in this template yet.")}
					</span>
				</div>
			)}
		</div>
	) as HTMLElement;

	dnd?.bindDropTarget(dropZone, { kind: "default-wifi" });

	return (
		<section class="fttr-tpl-section">
			<div class="fttr-tpl-section-head">
				<div class="fttr-tpl-section-heading">
					<h4 class="fttr-tpl-section-title">{_("Wi-Fi on default network")}</h4>
					<p class="fttr-tpl-section-desc">
						{_(
							"SSIDs not bound to a VLAN network above use the device's default network. Each SSID can belong to at most one network.",
						)}
					</p>
				</div>
				<button
					class="cbi-button cbi-button-add fttr-tpl-btn-sm"
					type="button"
					disabled={readonly}
					onclick={onAddWifi}
				>
					{_("Add SSID")}
				</button>
			</div>
			{dropZone}
		</section>
	);
}
