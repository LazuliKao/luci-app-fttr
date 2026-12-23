// SPDX-License-Identifier: Apache-2.0

import type {
	FpgaFirmwareApplied,
	FpgaFirmwareInfo,
	FpgaFirmwareReply,
	FpgaFirmwareSource,
} from "../../api/generated/types";

export interface FpgaFirmwarePanelActions {
	get(): Promise<FpgaFirmwareReply>;
	select(source: FpgaFirmwareSource): Promise<FpgaFirmwareReply>;
	apply(): Promise<FpgaFirmwareApplied | unknown>;
}

export function createFpgaFirmwarePanel(initial: FpgaFirmwareReply, actions: FpgaFirmwarePanelActions): HTMLElement {
	let info = initial.status === "info" ? initial.info : null;
	let statusError = initial.status === "error" ? initial.error.error : null;
	let selectedSource = info?.configured_source ?? "auto";
	let busy = false;
	const root = <section class="fttr-card" aria-label={_("FPGA firmware source")} />;
	const statusMount = <div />;
	const source = (
		<select aria-label={_("FPGA firmware source")}>
			<option value="auto">{_("auto — factory first, then firmware file")}</option>
			<option value="factory">{_("factory — factory bundle only")}</option>
			<option value="file">{_("file — /lib/firmware/FTTR_TOP.sbit only")}</option>
		</select>
	) as HTMLSelectElement;
	const selectButton = (
		<button type="button" class="cbi-button cbi-button-action">
			{_("Save source selection")}
		</button>
	) as HTMLButtonElement;
	const applyButton = (
		<button type="button" class="cbi-button cbi-button-apply">
			{_("Apply FPGA firmware")}
		</button>
	) as HTMLButtonElement;
	const refreshButton = (
		<button type="button" class="cbi-button">
			{_("Refresh status")}
		</button>
	) as HTMLButtonElement;
	const result = <p role="status" />;

	function render() {
		const permitted = L.hasViewPermission();
		source.value = selectedSource;
		selectButton.disabled = busy || !permitted;
		applyButton.disabled = busy || !permitted || !info || selectedSource !== info.configured_source;
		source.disabled = busy || !permitted;
		refreshButton.disabled = busy;
		statusMount.replaceChildren(
			info ? (
				<div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Configured source")}</span>
						<strong>{info.configured_source}</strong>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Active source")}</span>
						<strong>{info.selected_source ?? _("Unavailable")}</strong>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Active firmware path")}</span>
						<code>{info.selected_path ?? "—"}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Active SHA-256")}</span>
						<code>{info.active_sha256 ? info.active_sha256.slice(0, 16) : "—"}</code>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Candidate SHA-256")}</span>
						<code>{info.candidate_sha256 ? info.candidate_sha256.slice(0, 16) : "—"}</code>
					</div>
					{info.active_sha256 && info.candidate_sha256 && info.active_sha256 !== info.candidate_sha256 && (
						<p class="alert-message warning">
							{_("Active FPGA image differs from the selected candidate. Apply firmware to update.")}
						</p>
					)}
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("Factory bundle")}</span>
						<span>{info.factory_available ? _("Available") : _("Unavailable")}</span>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("/lib/firmware/FTTR_TOP.sbit")}</span>
						<span>{info.file_available ? _("Available") : _("Unavailable")}</span>
					</div>
					<div class="fttr-kv-row">
						<span class="fttr-kv-label">{_("FPGA status")}</span>
						<span>{info.fpga_status || "—"}</span>
					</div>
					{info.error && (
						<p class="alert-message danger" role="alert">
							{info.error}
						</p>
					)}
				</div>
			) : (
				<p class="alert-message danger" role="alert">
					{statusError ?? _("FPGA firmware status is unavailable.")}
				</p>
			),
		);
	}

	source.onchange = () => {
		selectedSource = source.value as FpgaFirmwareSource;
		render();
	};

	async function refresh() {
		if (busy) return;
		busy = true;
		result.textContent = "";
		render();
		try {
			const reply = await actions.get();
			if (reply.status === "error") throw new Error(reply.error.error);
			info = reply.info;
			statusError = null;
			selectedSource = info.configured_source;
		} catch (error) {
			result.textContent = `${_("Unable to read FPGA firmware status.")} ${String(error)}`;
			result.className = "alert-message danger";
		} finally {
			busy = false;
			render();
		}
	}

	selectButton.onclick = async () => {
		if (busy || !L.hasViewPermission()) return;
		busy = true;
		result.textContent = "";
		render();
		try {
			const reply = await actions.select(source.value as FpgaFirmwareSource);
			if (reply.status === "error") throw new Error(reply.error.error);
			info = reply.info;
			statusError = null;
			selectedSource = info.configured_source;
			result.textContent = _("Source selection saved; no FPGA programming was started.");
			result.className = "alert-message success";
		} catch (error) {
			result.textContent = `${_("Unable to save FPGA firmware source.")} ${String(error)}`;
			result.className = "alert-message danger";
		} finally {
			busy = false;
			render();
		}
	};
	refreshButton.onclick = refresh;
	applyButton.onclick = () => {
		if (busy || !L.hasViewPermission() || !info || selectedSource !== info.configured_source) return;
		const cancel = (
			<button type="button" class="cbi-button" onclick={() => L.ui.hideModal()}>
				{_("Cancel")}
			</button>
		);
		const confirm = (
			<button
				type="button"
				class="cbi-button cbi-button-negative"
				onclick={async () => {
					if (busy || !L.hasViewPermission()) return;
					busy = true;
					confirm.disabled = true;
					result.textContent = "";
					L.ui.hideModal();
					render();
					try {
						const applied = await actions.apply();
						if (
							typeof applied === "object" &&
							applied !== null &&
							"success" in applied &&
							(applied as { success?: unknown }).success === false
						) {
							const message =
								"error" in applied && typeof (applied as { error?: unknown }).error === "string"
									? (applied as { error: string }).error
									: _("FPGA firmware apply failed.");
							throw new Error(message);
						}
						result.textContent = _("FPGA firmware apply completed.");
						result.className = "alert-message success";
					} catch (error) {
						result.textContent = `${_("FPGA firmware apply failed.")} ${String(error)}`;
						result.className = "alert-message danger";
					}
					try {
						const reply = await actions.get();
						if (reply.status === "error") throw new Error(reply.error.error);
						info = reply.info;
						statusError = null;
					} catch (error) {
						const refreshMessage = `${_("Unable to read FPGA firmware status.")} ${String(error)}`;
						result.textContent = result.textContent
							? `${result.textContent} ${refreshMessage}`
							: refreshMessage;
						result.className = "alert-message danger";
					} finally {
						busy = false;
						render();
					}
				}}
			>
				{_("Apply firmware now")}
			</button>
		) as HTMLButtonElement;
		L.ui.showModal(
			_("Confirm FPGA firmware apply"),
			<div>
				<p>{_("This will program the FPGA using the currently configured source.")}</p>
				<p class="alert-message warning">
					{_(
						"Applying FPGA firmware may interrupt optical transmission and ONU service. Continue only during an approved maintenance window.",
					)}
				</p>
				<div class="right">
					{cancel} {confirm}
				</div>
			</div>,
		);
	};

	root.appendChild(
		<div>
			<h3 style="margin-top:0">{_("HM2004 FPGA firmware")}</h3>
			<p>
				{_(
					"Configure the source independently of optical calibration. The active source and path below show what is currently loaded; saving a source choice does not program the FPGA. Auto prefers the factory bundle, then the firmware file, and reports an invalid source without silently switching.",
				)}
			</p>
			<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
				{source} {selectButton} {applyButton} {refreshButton}
			</div>
			{statusMount}
			{result}
		</div>,
	);
	render();
	return root;
}
