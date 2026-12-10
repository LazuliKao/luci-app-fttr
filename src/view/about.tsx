// SPDX-License-Identifier: Apache-2.0

import type { PlatformInfoReply } from "../api/generated/types";
import aboutCss from "./about.scss?inline";
import badgeCss from "./components/badge.scss?inline";
import { loadWithDeviceTree, MISSING_NODE } from "./components/device-tree";
import { PageHeader } from "./components/page-header";
import { ViewStyle } from "./components/view-style";
import { getPlatformInfo } from "./contracts/api";
import tokensCss from "./styles/tokens.scss?inline";

const view = L.view;

interface RepoInfo {
	category: string;
	title: string;
	repo: string;
	url: string;
	description: string;
	badgeType: "warning" | "info" | "success" | "neutral";
}

function repositoriesFor(isTyfza1: boolean): RepoInfo[] {
	if (isTyfza1) {
		return [
			{
				category: _("Firmware"),
				title: _("RTL9617C ImmortalWrt"),
				repo: "crysister/rtl9617c-immortalwrt",
				url: "https://github.com/crysister/rtl9617c-immortalwrt",
				description: _(
					"ImmortalWrt firmware repository for Realtek RTL9617C (Taurus) platforms including Tianyi TYFZA1.",
				),
				badgeType: "warning",
			},
			{
				category: _("Upstream SoC"),
				title: _("RTL9617C OpenWrt"),
				repo: "lyq1996/rtl9617c-openwrt",
				url: "https://github.com/lyq1996/rtl9617c-openwrt",
				description: _(
					"Upstream Realtek RTL9617C OpenWrt target, kernel drivers, L3FE/PE hardware acceleration, and board support.",
				),
				badgeType: "neutral",
			},
			{
				category: _("Packages"),
				title: _("RTL9617C Packages Feed"),
				repo: "crysister/rtl9617c-packages",
				url: "https://github.com/crysister/rtl9617c-packages",
				description: _(
					"OpenWrt package feed bundling FTTR, PON, PE coprocessor, QoS, and system management packages for RTL9617C.",
				),
				badgeType: "info",
			},
			{
				category: _("Backend"),
				title: _("OpenWrt FTTR Daemon"),
				repo: "LazuliKao/openwrt-fttr",
				url: "https://github.com/LazuliKao/openwrt-fttr",
				description: _(
					"FTTR controller daemon, OMCI & CWMP TR-069 provisioning backend service, and fttrctl CLI utility (with TYFZA1 support).",
				),
				badgeType: "info",
			},
			{
				category: _("Frontend"),
				title: _("LuCI FTTR App (RTL9617C)"),
				repo: "crysister/luci-app-rtl9617c-fttr",
				url: "https://github.com/crysister/luci-app-rtl9617c-fttr",
				description: _(
					"LuCI web management interface adapted for RTL9617C / TYFZA1, based on upstream LazuliKao/luci-app-fttr.",
				),
				badgeType: "success",
			},
		];
	}
	return [
		{
			category: _("Firmware"),
			title: _("PONWrt Firmware"),
			repo: "pbs05/ponwrt",
			url: "https://github.com/pbs05/ponwrt",
			description: _("OpenWrt firmware distribution tailored for PON / FTTR gateway devices."),
			badgeType: "warning",
		},
		{
			category: _("Backend"),
			title: _("OpenWrt FTTR Daemon"),
			repo: "LazuliKao/openwrt-fttr",
			url: "https://github.com/LazuliKao/openwrt-fttr",
			description: _(
				"FTTR controller daemon, OMCI & CWMP TR-069 provisioning backend service, and fttrctl CLI utility.",
			),
			badgeType: "info",
		},
		{
			category: _("Frontend"),
			title: _("LuCI FTTR App"),
			repo: "LazuliKao/luci-app-fttr",
			url: "https://github.com/LazuliKao/luci-app-fttr",
			description: _(
				"LuCI modern web management application for FTTR network monitoring, device configuration, and optical calibration.",
			),
			badgeType: "success",
		},
		{
			category: _("Factory Tool"),
			title: _("HM2004-DU Factory Tool"),
			repo: "qwe-qaq/h3c-hm2004du-factory",
			url: "https://github.com/qwe-qaq/h3c-hm2004du-factory",
			description: _("Factory partition extraction and calibration data generation tool for H3C HM2004-DU."),
			badgeType: "neutral",
		},
	];
}

function renderAboutPage(platform: PlatformInfoReply | null): HTMLElement {
	const isTyfza1 = platform?.platform_id === "tianyi-tyfza1";
	const repositories = repositoriesFor(isTyfza1);
	const steps: Array<[string, string]> = [
		[
			_("Enable optical transmission"),
			_(
				"On the Status page, confirm the optical controller master switch and GPON downstream emission are enabled, and verify normal controller transceiver telemetry.",
			),
		],
		[
			_("Connect the optical sub-gateway"),
			_(
				"Connect the sub-gateway to the downstream optical splitter and wait for it to reach O5 operation on the Status or Topology page. Keep sub-gateway RX power within -8 dBm to -27 dBm.",
			),
		],
		[
			_("Enroll device and select adapters"),
			_(
				"Open Configuration → Devices & groups, add the registered ONU by optical serial number, and choose its OMCI, ACS bootstrap, and provisioning adapters (or enable Allow unsupported ONUs as bridge for transparent G.988 L2 bridging).",
			),
		],
		[
			_("Synchronize and verify"),
			_(
				"For managed CWMP or Wi-Fi provisioning, apply the management network and synchronization plan on the Synchronization page, then verify forwarding and observed clients in Topology.",
			),
		],
	];

	return (
		<div class="cbi-map fttr-view fttr-about">
			<ViewStyle styles={[tokensCss, badgeCss, aboutCss]} />

			<PageHeader
				eyebrow={isTyfza1 ? "RTL9617C / FTTR" : "FTTR"}
				title={_("About FTTR")}
				subtitle={
					isTyfza1
						? _(
								"Open-source Fiber-To-The-Room (FTTR) stack for ImmortalWrt on Realtek RTL9617C (Tianyi TYFZA1), providing native FPGA OLT control, OMCI provisioning, CWMP synchronization, and calibrated optical diagnostics.",
							)
						: _(
								"Open-source Fiber-To-The-Room (FTTR) solution for OpenWrt, providing unified management, OMCI provisioning, CWMP synchronization, and optical diagnostics for primary gateways and downstream optical sub-gateways.",
							)
				}
			/>

			{platform && platform.selection === "selected" ? (
				<div class="cbi-section">
					<h3>{_("Active Hardware Platform")}</h3>
					<div class="fttr-platform-meta">
						<span class="fttr-badge fttr-badge-info">{`${platform.vendor} ${platform.model}`}</span>
						<code>{platform.platform_id}</code>
						<span class="fttr-muted">{_("%d logical ONU slots").format(platform.onus.length)}</span>
						{isTyfza1 ? (
							<span class="fttr-muted">
								{_("Realtek RTL9617C (Taurus) · L3FE + Taroko PE · FPGA OLT")}
							</span>
						) : null}
					</div>
				</div>
			) : null}

			<div class="cbi-section">
				<h3>{_("GitHub Repositories")}</h3>
				<div class="cbi-section-descr">
					{isTyfza1
						? _(
								"Core repositories powering RTL9617C / Tianyi TYFZA1 ImmortalWrt firmware and FTTR management.",
							)
						: _("Core components and open-source repositories powering the FTTR system.")}
				</div>
				<div class="fttr-repo-grid">
					{repositories.map((repo) => (
						<div class="fttr-repo-card">
							<div>
								<div class="fttr-repo-header">
									<h4 class="fttr-repo-title">{repo.title}</h4>
									<span class={`fttr-badge fttr-badge-${repo.badgeType}`}>{repo.category}</span>
								</div>
								<p class="fttr-repo-desc">{repo.description}</p>
							</div>
							<div class="fttr-repo-footer">
								<span class="fttr-repo-link">{repo.repo}</span>
								<a
									href={repo.url}
									target="_blank"
									rel="noopener noreferrer"
									class="cbi-button cbi-button-action"
								>
									{_("GitHub")} ↗
								</a>
							</div>
						</div>
					))}
				</div>
			</div>

			<div class="cbi-section">
				<h3>{_("How to Add Sub-Gateways")}</h3>
				<div class="cbi-section-descr">
					{_("Quick steps for pairing and configuring downstream FTTR sub-gateways.")}
				</div>
				<ul class="fttr-guide-steps">
					{steps.map(([title, desc], idx) => (
						<li class="fttr-guide-step">
							<span class="fttr-guide-num">{String(idx + 1)}</span>
							<div>
								<strong>{title}</strong>
								<p>{desc}</p>
							</div>
						</li>
					))}
				</ul>
			</div>
		</div>
	);
}

const main = view.extend({
	async load(): Promise<PlatformInfoReply | null> {
		const result = await loadWithDeviceTree(() => getPlatformInfo().catch(() => null));
		return result === MISSING_NODE ? null : result;
	},
	render(platform: PlatformInfoReply | null): HTMLElement {
		return renderAboutPage(platform);
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,
});

export { main };
