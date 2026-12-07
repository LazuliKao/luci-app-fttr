// SPDX-License-Identifier: Apache-2.0

import { isPageHidden } from "../../visibility";
import type { FttrStatus } from "../contracts/status";
import { formatBytes, formatUptime, hasOffloadData, text } from "./formatters";

interface RtlFePool {
	used?: number;
	total?: number;
}

interface RtlFePath {
	flows?: number;
	ipv4?: number;
	ipv6?: number;
	bridge?: number;
	packets?: number;
	bytes?: number;
}

interface RtlPonStatus {
	fe?: Record<string, string | number | undefined>;
	fe_resources?: Record<string, RtlFePool | undefined>;
	fe_paths?: Record<string, RtlFePath | undefined>;
}

interface RtlPeCore {
	core: number;
	state?: string;
	mode?: string;
	owner?: string;
	util_permille?: number;
	heartbeat?: number;
	uptime_ms?: number;
	wfo?: {
		role?: string;
		radios?: number;
		events?: number;
		faults?: number;
	};
}

interface RtlPeRadio {
	phy: string;
	driver?: string;
	route_dev?: string;
	running?: boolean;
	attached?: boolean;
	pe0_cap?: number;
	pe0_ul_fwd?: number;
	pe1_ni_sent?: number;
	peers?: number;
	faults?: number;
}

interface RtlPeFeature {
	id: string;
	name?: string;
	hw_capable?: boolean;
	enabled?: boolean;
	active?: boolean;
	pe?: number;
	packets?: number;
	bytes?: number;
}

interface RtlPeStatus {
	driver_loaded?: boolean;
	arch?: string;
	pe_clk_hz?: number;
	peaxi_clk_hz?: number;
	mode?: string;
	boot_mode?: string;
	wireless?: {
		wfo_active?: boolean;
		wfo_fw?: string;
		active_radios?: number;
		radios?: RtlPeRadio[];
	};
	cores?: RtlPeCore[];
	features?: RtlPeFeature[];
}

function flagValue(raw: string | number | boolean | null | undefined): boolean | null {
	if (raw === true || raw === 1 || raw === "1") return true;
	if (raw === false || raw === 0 || raw === "0") return false;
	return null;
}

function statusBadge(value: boolean | null, yesLabel: string, noLabel: string): HTMLElement {
	if (value === null) return <span class="fttr-badge fttr-badge-neutral">{_("Unknown")}</span>;
	return (
		<span class={`fttr-badge ${value ? "fttr-badge-success" : "fttr-badge-neutral"}`}>
			{value ? yesLabel : noLabel}
		</span>
	);
}

function mhzText(hz?: number): string {
	if (!hz || !Number.isFinite(hz)) return "—";
	return `${Math.round(hz / 1_000_000)} MHz`;
}

function poolText(pool?: RtlFePool): string {
	if (!pool || pool.used == null || pool.total == null) return "—";
	return `${pool.used} / ${pool.total}`;
}

function utilText(permille?: number): string {
	if (permille == null || !Number.isFinite(permille)) return "—";
	return `${(permille / 10).toFixed(1)}%`;
}

export interface Rtl9617cOffloadPanel {
	element: HTMLElement;
	setActive(active: boolean): void;
	updateStatus(status: FttrStatus): void;
}

export function createRtl9617cOffloadPanel(initialStatus: FttrStatus): Rtl9617cOffloadPanel {
	let active = false;
	let loading = false;
	let fttrStatus = initialStatus;
	let ponData: RtlPonStatus | null = null;
	let peData: RtlPeStatus | null = null;
	let lastUpdated: Date | null = null;
	let rpcError: string | null = null;

	const callPonStatus =
		typeof L !== "undefined" && L.rpc?.declare
			? L.rpc.declare({ object: "luci.rtl9617c-pon", method: "status" })
			: null;
	const callPeStatus =
		typeof L !== "undefined" && L.rpc?.declare
			? L.rpc.declare({ object: "luci.rtl9617c-pe", method: "status" })
			: null;

	const content = <div />;
	const freshness = <span class="fttr-muted" style="font-size:85%" />;
	const refreshButton = (
		<button
			type="button"
			class="cbi-button cbi-button-action"
			onclick={() => {
				void refresh();
			}}
		>
			{_("Refresh")}
		</button>
	) as HTMLButtonElement;

	const element = (
		<div class="fttr-panel-rtl9617c-offload" hidden>
			<div class="cbi-section">
				<div class="fttr-card-header" style="margin-bottom:8px">
					<div class="fttr-card-title-group">
						<h3 style="margin:0">{_("RTL9617C hardware offload & PE coprocessor")}</h3>
						<p class="cbi-section-descr" style="margin:4px 0 0">
							{_(
								"Realtek RTL9617C (Taurus) uses the L3FE hardware flow engine and dual Taroko MIPS-I PE coprocessors rather than an Airoha NPU.",
							)}
						</p>
					</div>
					<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
						{freshness}
						{refreshButton}
						{typeof L !== "undefined" && L.url ? (
							<>
								<a class="cbi-button" href={L.url("admin", "network", "rtl9617c_pe")}>
									{_("PE Coprocessor Dashboard")} ↗
								</a>
								<a class="cbi-button" href={L.url("admin", "onu", "status")}>
									{_("RTL9617C PON Status")} ↗
								</a>
							</>
						) : null}
					</div>
				</div>
				{content}
			</div>
		</div>
	);

	function render(): void {
		refreshButton.disabled = loading;
		freshness.textContent = lastUpdated ? `${_("Last updated")}: ${lastUpdated.toLocaleTimeString()}` : "";

		const fttrOffload = fttrStatus.sub_gateways?.find((onu) => hasOffloadData(onu.data_path?.offload))?.data_path
			?.offload;
		const fe = ponData?.fe;
		const res = ponData?.fe_resources;
		const paths = ponData?.fe_paths;

		const l3feAvailable = flagValue(fe?.available) ?? fttrOffload?.engine_attached ?? null;
		const l3feEnabled = flagValue(fe?.enabled) ?? fttrOffload?.enabled ?? null;
		const l3fePrepared = flagValue(fe?.prepared);
		const l3fePonAttached = flagValue(fe?.pon_attached);
		const l3feBridge = fttrOffload?.bridge_enabled ?? null;

		const pathEntries: Array<[string, RtlFePath | undefined]> = [
			[_("Upstream"), paths?.upstream],
			[_("Downstream"), paths?.downstream],
			[_("Bridge"), paths?.bridge],
		];

		const cores = peData?.cores ?? [];
		const radios = peData?.wireless?.radios ?? [];
		const features = peData?.features ?? [];

		content.replaceChildren(
			<div>
				{rpcError ? <p class="alert-message warning">{rpcError}</p> : null}

				<div class="fttr-grid-2" style="margin-bottom:14px">
					<div class="fttr-card">
						<h4 style="margin-top:0;margin-bottom:8px;font-size:95%">{_("L3FE hardware flow engine")}</h4>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("Hardware engine")}</span>
							<span>{statusBadge(l3feAvailable, _("Available"), _("Unavailable"))}</span>
						</div>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("Flow offload")}</span>
							<span>{statusBadge(l3feEnabled, _("Enabled"), _("Disabled"))}</span>
						</div>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("PON / NI binding")}</span>
							<span>
								{statusBadge(l3fePonAttached, _("Attached"), _("Detached"))}
								{fe?.bindings != null ? ` · ${fe.bindings} ${_("bindings")}` : ""}
							</span>
						</div>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("L2FE bridge offload")}</span>
							<span>{statusBadge(l3feBridge, _("Enabled"), _("Disabled"))}</span>
						</div>
						{l3fePrepared !== null ? (
							<div class="fttr-kv-row">
								<span class="fttr-kv-label">{_("Prepared / error")}</span>
								<span>
									{l3fePrepared ? _("Prepared") : _("Not prepared")} · {_("Error")}:{" "}
									<code>{text(fe?.error)}</code>
								</span>
							</div>
						) : null}
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("FTTR active hardware forwarding")}</span>
							<span>{statusBadge(fttrOffload?.forwarding_verified ?? null, _("Active"), _("Idle"))}</span>
						</div>
					</div>

					<div class="fttr-card">
						<h4 style="margin-top:0;margin-bottom:8px;font-size:95%">{_("L3FE flow table & resources")}</h4>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("Active hardware flows")}</span>
							<strong>{text(fe?.flows)}</strong>
						</div>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("Bridge flows")}</span>
							<span>{text(fe?.bridge_flows)}</span>
						</div>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("Installs / Deletes / Rejected")}</span>
							<code>
								{fe ? `${text(fe.installs)} / ${text(fe.deletes)} / ${text(fe.rejected)}` : "—"}
							</code>
						</div>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("Hash entries")}</span>
							<code>
								{res?.hash
									? poolText(res.hash)
									: fe?.hash_entries != null
										? `0 / ${fe.hash_entries}`
										: "—"}
							</code>
						</div>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("Counter slots")}</span>
							<code>
								{res?.counted
									? poolText(res.counted)
									: fe?.counter_slots != null
										? `${fe.counted_flows ?? 0} / ${fe.counter_slots}`
										: "—"}
							</code>
						</div>
						<div class="fttr-kv-row">
							<span class="fttr-kv-label">{_("Interface / Source MAC / MTU pools")}</span>
							<code>
								{res
									? `${poolText(res.interface)} · ${poolText(res.source_mac)} · ${poolText(res.mtu)}`
									: "—"}
							</code>
						</div>
					</div>
				</div>

				{paths ? (
					<div class="fttr-card" style="margin-bottom:14px">
						<h4 style="margin-top:0;margin-bottom:8px;font-size:95%">{_("L3FE path flow breakdown")}</h4>
						<div class="table-wrapper">
							<table class="table">
								<thead>
									<tr>
										<th>{_("Direction")}</th>
										<th>{_("Flows")}</th>
										<th>IPv4</th>
										<th>IPv6</th>
										<th>{_("Bridge")}</th>
										<th>{_("Packets")}</th>
										<th>{_("Bytes")}</th>
									</tr>
								</thead>
								<tbody>
									{pathEntries.map(([label, item]) => (
										<tr>
											<td>{label}</td>
											<td>{item?.flows ?? 0}</td>
											<td>{item?.ipv4 ?? 0}</td>
											<td>{item?.ipv6 ?? 0}</td>
											<td>{item?.bridge ?? 0}</td>
											<td>{item?.packets?.toLocaleString() ?? "0"}</td>
											<td>{formatBytes(item?.bytes)}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</div>
				) : null}

				{peData ? (
					<div class="fttr-card">
						<h4 style="margin-top:0;margin-bottom:8px;font-size:95%">
							{_("Taroko PE coprocessors & Wi-Fi WFO")}
						</h4>
						<div class="fttr-grid-2" style="margin-bottom:12px">
							<div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Coprocessor architecture")}</span>
									<strong>{text(peData.arch)}</strong>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("PE / AXI clock")}</span>
									<code>
										{mhzText(peData.pe_clk_hz)} / {mhzText(peData.peaxi_clk_hz)}
									</code>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Active mode")}</span>
									<span class="fttr-badge fttr-badge-info">{text(peData.mode)}</span>
								</div>
							</div>
							<div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Driver status")}</span>
									<span>
										{statusBadge(flagValue(peData.driver_loaded), _("Loaded"), _("Unloaded"))}
									</span>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("Wi-Fi WFO offload")}</span>
									<span>
										{statusBadge(
											flagValue(peData.wireless?.wfo_active),
											_("Active"),
											_("Inactive"),
										)}
										{peData.wireless?.active_radios != null
											? ` · ${peData.wireless.active_radios} ${_("radios")}`
											: ""}
									</span>
								</div>
								<div class="fttr-kv-row">
									<span class="fttr-kv-label">{_("WFO firmware")}</span>
									<code>{text(peData.wireless?.wfo_fw)}</code>
								</div>
							</div>
						</div>

						{cores.length ? (
							<div class="table-wrapper" style="margin-bottom:12px">
								<table class="table">
									<thead>
										<tr>
											<th>{_("Core")}</th>
											<th>{_("State")}</th>
											<th>{_("Role / owner")}</th>
											<th>{_("Utilization")}</th>
											<th>{_("Heartbeat")}</th>
											<th>{_("Uptime")}</th>
											<th>{_("Events / faults")}</th>
										</tr>
									</thead>
									<tbody>
										{cores.map((core) => (
											<tr>
												<td>
													<strong>PE{core.core}</strong>
												</td>
												<td>
													<span
														class={`fttr-badge ${core.state === "running" ? "fttr-badge-success" : "fttr-badge-neutral"}`}
													>
														{text(core.state)}
													</span>
												</td>
												<td>
													<code>{text(core.wfo?.role ?? core.owner ?? core.mode)}</code>
												</td>
												<td>{utilText(core.util_permille)}</td>
												<td>{core.heartbeat?.toLocaleString() ?? "—"}</td>
												<td>
													{core.uptime_ms != null
														? formatUptime(Math.floor(core.uptime_ms / 1000))
														: "—"}
												</td>
												<td>
													{core.wfo
														? `${(core.wfo.events ?? 0).toLocaleString()} / ${core.wfo.faults ?? 0}`
														: "—"}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						) : null}

						{radios.length ? (
							<div class="table-wrapper" style="margin-bottom:12px">
								<table class="table">
									<thead>
										<tr>
											<th>{_("Radio")}</th>
											<th>{_("Driver")}</th>
											<th>{_("Status")}</th>
											<th>PE0 Cap / UL Fwd</th>
											<th>PE1 NI Sent</th>
											<th>{_("Peers / faults")}</th>
										</tr>
									</thead>
									<tbody>
										{radios.map((radio) => (
											<tr>
												<td>
													<strong>{radio.phy}</strong>{" "}
													{radio.route_dev ? (
														<small class="fttr-muted">({radio.route_dev})</small>
													) : null}
												</td>
												<td>
													<code>{text(radio.driver)}</code>
												</td>
												<td>
													{statusBadge(flagValue(radio.running), _("Running"), _("Stopped"))}
												</td>
												<td>
													{(radio.pe0_cap ?? 0).toLocaleString()} /{" "}
													{(radio.pe0_ul_fwd ?? 0).toLocaleString()}
												</td>
												<td>{(radio.pe1_ni_sent ?? 0).toLocaleString()}</td>
												<td>
													{radio.peers ?? 0} / {radio.faults ?? 0}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						) : null}

						{features.length ? (
							<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
								<span class="fttr-muted" style="font-size:12px">
									{_("Wired PE capabilities")}:
								</span>
								{features.map((feat) => (
									<span
										class={`fttr-badge ${feat.active ? "fttr-badge-success" : feat.enabled ? "fttr-badge-info" : "fttr-badge-neutral"}`}
										title={feat.name}
									>
										{feat.id}
									</span>
								))}
							</div>
						) : null}
					</div>
				) : (
					<p class="fttr-muted">
						{loading
							? _("Loading RTL9617C hardware offload status…")
							: _(
									"Extended RTL9617C PE/PON telemetry requires luci-app-rtl9617c-pe and luci-app-rtl9617c-pon. Core L3FE status from fttrd remains available above.",
								)}
					</p>
				)}
			</div>,
		);
	}

	async function refresh(): Promise<void> {
		if (loading) return;
		loading = true;
		render();
		try {
			const [nextPon, nextPe] = await Promise.all([
				callPonStatus
					? (callPonStatus() as unknown as Promise<RtlPonStatus>).catch(() => null)
					: Promise.resolve(null),
				callPeStatus
					? (callPeStatus() as unknown as Promise<RtlPeStatus>).catch(() => null)
					: Promise.resolve(null),
			]);
			if (nextPon && typeof nextPon === "object") ponData = nextPon;
			if (nextPe && typeof nextPe === "object") peData = nextPe;
			rpcError = null;
			lastUpdated = new Date();
		} catch (error) {
			rpcError = String(error);
		} finally {
			loading = false;
			render();
		}
	}

	if (typeof L !== "undefined" && L.Poll?.add) {
		L.Poll.add(async () => {
			if (!active || !element.isConnected || isPageHidden()) return;
			await refresh();
		}, 5);
	}

	render();

	return {
		element,
		setActive(value: boolean) {
			active = value;
			element.hidden = !value;
			if (value && !lastUpdated && !loading) void refresh();
		},
		updateStatus(status: FttrStatus) {
			fttrStatus = status;
			render();
		},
	};
}
