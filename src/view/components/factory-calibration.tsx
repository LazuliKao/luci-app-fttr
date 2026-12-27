// SPDX-License-Identifier: Apache-2.0
import type { NativeCalibrationInfo, PlatformInfoReply } from "../../api/generated/types";
import calibrationCss from "../calibration.scss?inline";
import { applyCalibration, getCalibrationDetails } from "../contracts/api";
import tokensCss from "../styles/tokens.scss?inline";
import badgeCss from "./badge.scss?inline";
import { PageHeader } from "./page-header";
import { ViewStyle } from "./view-style";

function tyfza1ChipLabel(chipId: number | null): string {
	if (chipId === null) return "—";
	const hex = `0x${chipId.toString(16)}`;
	if (chipId === 0x0a) return `GN25L99 (${hex})`;
	if (chipId === 0x01) return `UX3326S (${hex})`;
	if (chipId === 0x14) return `TSO40201 (${hex})`;
	return hex;
}

function zteChipLabel(chipId: number | null): string {
	if (chipId === null) return "—";
	const hex = `0x${chipId.toString(16)}`;
	if (chipId === 0x55) return `UX3326 (${hex})`;
	return hex;
}

/** Native opaque factory table (AN4475-G2 / TYFZA1 / ZTE G7615AV5), independent of HM2004's editor. */
export function renderFactoryCalibration(initial: NativeCalibrationInfo, platform?: PlatformInfoReply): HTMLElement {
	const isTyfza1 =
		platform?.platform_id === "tianyi-tyfza1" ||
		initial.profile === "gn25l99_factory" ||
		initial.factory_table.source === "nvmem:bosa_olt_calibration";
	const isZte = platform?.platform_id === "zte-g7615av5" || initial.profile === "ux3326_zte_factory";
	let info = initial;
	let busy = false;
	let message = "";
	let failed = false;
	const mount = <div class="cbi-map fttr-view fttr-calibration" />;
	async function run(apply: boolean) {
		if (busy) return;
		if (apply && (!L.hasViewPermission() || !info.can_apply || !info.factory_table.valid)) return;
		busy = true;
		message = "";
		failed = false;
		render();
		try {
			const outcome = apply
				? await applyCalibration().then(
						(result) => ({ ok: true as const, result }),
						(error: unknown) => ({ ok: false as const, error }),
					)
				: undefined;
			// A timed-out RPC can still have changed hardware. Refresh the receipt
			// even when the job request fails, without discarding the original error.
			const next = await getCalibrationDetails().catch((error: unknown) => {
				if (outcome && !outcome.ok) throw new Error(`${String(outcome.error)}; ${String(error)}`);
				throw error;
			});
			if (!("factory_table" in next) || next.profile !== initial.profile) {
				throw new Error(_("The calibration profile changed. Reload this page."));
			}
			info = next;
			if (outcome && !outcome.ok) throw outcome.error;
			if (apply) {
				const result = outcome?.ok ? outcome.result : undefined;
				if (!result?.success || !info.application.applied) {
					throw new Error(
						result?.error || info.application.error || _("Factory calibration was not applied."),
					);
				}
				message = _("Factory calibration applied through checked I2C transactions.");
			}
		} catch (error) {
			failed = true;
			message = error instanceof Error ? error.message : String(error);
		} finally {
			busy = false;
			render();
		}
	}
	function render() {
		const table = info.factory_table;
		const applied = info.application;
		mount.replaceChildren(
			<ViewStyle styles={[tokensCss, badgeCss, calibrationCss]} />,
			<PageHeader title={_("Optical calibration")} />,
			<div class="cbi-section">
				<h3>
					{isZte
						? _("ZTE G7615AV5 factory optical calibration (read-only)")
						: isTyfza1
							? _("Tianyi TYFZA1 factory optical calibration")
							: _("AN4475-G2 factory optical calibration")}
				</h3>
				<p class="cbi-section-descr">
					{isZte
						? _(
								"G7615AV5 inspects the per-unit bob_ux3326.bin record from the OEM JFFS2 flash partitions (parameter tags / usercfg) strictly read-only. HM2004 coefficient editing, firmware uploads and source selection do not apply to this profile.",
							)
						: isTyfza1
							? _(
									"TYFZA1 uses this device's original factory BOSA calibration table (GN25L99 / UX3326S / TSO40201). HM2004 coefficient editing, firmware uploads and source selection do not apply to this profile.",
								)
							: _(
									"UX3326S1 uses this device's original factory table. HM2004 coefficient editing, firmware uploads and source selection do not apply to this profile.",
								)}
				</p>
				<p class="cbi-section-descr">
					{isZte
						? _(
								"Calibration writes and reapplication remain disabled on G7615AV5. Live DDM telemetry currently uses the verified OEM default scaling coefficients on the Status and Hardware pages.",
							)
						: _(
								"Reapplying temporarily stops ONU service, disables downstream transmission, verifies the live chip signature, writes the factory sequence and restores the saved optical settings. The factory partition is never written.",
							)}
				</p>
				<div class="table-wrapper">
					<table class="table cbi-section-table">
						<tbody>
							<tr>
								<td>{_("Source")}</td>
								<td>
									<code>
										{table.source} @ 0x{table.offset.toString(16)}
									</code>
								</td>
							</tr>
							<tr>
								<td>{_("Table / payload bytes")}</td>
								<td>
									{table.size} / {table.payload_bytes}
								</td>
							</tr>
							<tr>
								<td>
									{isZte
										? _("1344-byte record and trailing IEEE CRC-32")
										: isTyfza1
											? _("Header, XOR checksum and chip discriminator")
											: _("Header, payload CRC and chip discriminator")}
								</td>
								<td>
									<span
										class={`fttr-badge ${table.valid ? "fttr-badge-success" : "fttr-badge-danger"}`}
									>
										{table.valid ? _("Valid") : _("Invalid")}
									</span>
								</td>
							</tr>
							<tr>
								<td>{_("Chip discriminator")}</td>
								<td>
									{isZte
										? zteChipLabel(table.chip_id)
										: isTyfza1
											? tyfza1ChipLabel(table.chip_id)
											: table.chip_id === null
												? "—"
												: `0x${table.chip_id.toString(16)}`}
								</td>
							</tr>
							<tr>
								<td>SHA-256</td>
								<td style="overflow-wrap:anywhere">
									<code>{table.sha256 || "—"}</code>
								</td>
							</tr>
							<tr>
								<td>{_("Application status")}</td>
								<td>
									<span
										class={`fttr-badge ${applied.applied ? "fttr-badge-success" : "fttr-badge-neutral"}`}
									>
										{applied.applied ? _("Applied by hardware owner") : _("Not applied")}
									</span>
								</td>
							</tr>
							<tr>
								<td>{_("Applied SHA-256")}</td>
								<td style="overflow-wrap:anywhere">
									<code>{applied.sha256 || "—"}</code>
								</td>
							</tr>
							<tr>
								<td>{_("Live chip signature verified")}</td>
								<td>{applied.live_signature_verified ? _("Yes") : _("No")}</td>
							</tr>
							<tr>
								<td>{_("Completed register writes")}</td>
								<td>{applied.register_writes}</td>
							</tr>
							<tr>
								<td>{_("Applied at")}</td>
								<td>
									{applied.applied_unix === null
										? "—"
										: new Date(applied.applied_unix * 1000).toLocaleString()}
								</td>
							</tr>
						</tbody>
					</table>
				</div>
				<p class="cbi-section-descr" style="margin-top:12px">
					{isZte
						? _(
								"Read-only inspection confirms the OEM flash record integrity (CRC-32 and SHA-256). The backend does not write to UX3326 over I2C or modify flash partitions.",
							)
						: isTyfza1
							? _(
									"Application confirms the live BOSA chip signature and checked I2C write sequence. Calibrated live DDMI telemetry (temperature, supply voltage, bias current and TX power) is shown on the Status and Hardware pages.",
								)
							: _(
									"Application confirms the checked I2C sequence, not full register readback, measured optical power or HM2004 temperature compensation. Unverified live measurements remain unavailable.",
								)}
				</p>
				{(table.error || applied.error) && <p class="alert-message warning">{table.error || applied.error}</p>}
				{message && <p class={`alert-message ${failed ? "warning" : "success"}`}>{message}</p>}
				<div class="fttr-cal-actions">
					<button type="button" class="cbi-button" disabled={busy} onclick={() => run(false)}>
						{_("Refresh")}
					</button>
					{info.can_apply && (
						<button
							type="button"
							class="cbi-button cbi-button-apply"
							disabled={busy || !table.valid || !L.hasViewPermission()}
							onclick={() => run(true)}
						>
							{busy ? _("Applying…") : _("Reapply factory calibration")}
						</button>
					)}
				</div>
			</div>,
		);
	}
	render();
	return mount;
}
