// SPDX-License-Identifier: Apache-2.0

import type {
	OmciAuthBackend,
	OmciAuthReason,
	OmciAuthStatus,
	SyncBlockedDevice,
	SyncErrorCode,
} from "../../api/generated/types";
import { assertNever, RpcError, SyncRpcError } from "../contracts/common";
import { OMCI_AUTH_MODE_LABELS, OMCI_AUTH_SOURCE_LABELS, OmciAuthStateBadge } from "./badge";

export interface OmciAuthDiagnosis {
	summary: string;
	nextStep: string;
}

export function formatOmciAuthBackend(auth: Pick<OmciAuthStatus, "backend" | "backend_kind">): string | null {
	if (auth.backend_kind) {
		const kind: OmciAuthBackend = auth.backend_kind;
		switch (kind) {
			case "hl202_private":
				return _("HL202 private authentication (ME 65530)");
			case "onu_g":
				return _("Standard OMCI ONU-G (ME 256)");
			case "gpon_sn":
				return _("GPON optical SN allowlist");
			case "gpon_ploam":
				return _("GPON PLOAM password");
			default:
				return assertNever(kind);
		}
	}
	return auth.backend ?? null;
}

function describeReason(reason: OmciAuthReason, auth: OmciAuthStatus): OmciAuthDiagnosis {
	switch (reason) {
		case "not_started":
			if (auth.mode === "disabled") {
				return {
					summary: _(
						"Authentication check is disabled, but no authorization grant has been established for the current registration yet.",
					),
					nextStep: _(
						"Confirm the sub-gateway is online in O5 state and wait for the controller to finish registration, then retry.",
					),
				};
			}
			return {
				summary: _("Authentication has not started for the current registration yet."),
				nextStep: _(
					"Confirm the sub-gateway is online in O5 state and check its OMCI status in device details.",
				),
			};
		case "in_progress":
			return {
				summary: _("Authentication is currently in progress."),
				nextStep: _("Wait for authentication to complete, then retry synchronization."),
			};
		case "identity_unavailable":
			return {
				summary: _("Optical identity for this registration is unavailable."),
				nextStep: _("Wait for the sub-gateway to finish optical discovery and confirm its serial number."),
			};
		case "registration_changed":
			return {
				summary: _("The ONU registration changed and the previous authorization was invalidated."),
				nextStep: _("Wait for the new registration to re-authenticate, then retry."),
			};
		case "policy_changed":
			return {
				summary: _("Authentication settings changed and the previous authorization was invalidated."),
				nextStep:
					auth.mode === "disabled"
						? _("Wait for the controller to issue a new skipped grant for the current registration.")
						: _("Wait for the device to re-authenticate with the updated policy, then retry."),
			};
		case "adapter_changed":
			return {
				summary: _("The device adapter selection changed and the previous authorization was invalidated."),
				nextStep: _("Wait for the device to re-authenticate with the selected adapter, then retry."),
			};
		case "sn_allowlist_changed":
			return {
				summary: _(
					"The configured serial-number allowlist changed and invalidated the previous authorization.",
				),
				nextStep: _("Verify the device serial number is configured and wait for re-authentication."),
			};
		case "revocation_failed":
			return {
				summary: _("Failed to revoke prior business forwarding before updating authentication."),
				nextStep: _("Check the platform service logs and retry after the forwarding path recovers."),
			};
		case "sn_not_configured":
			return {
				summary: _("This ONU serial number is not in the configured allowlist."),
				nextStep: _("Add this sub-gateway serial number in FTTR configuration and reload."),
			};
		case "loid_exceeds_backend_width":
			return {
				summary:
					auth.loid_width != null
						? _("Configured LOID exceeds the authentication backend limit (maximum %d bytes).").format(
								auth.loid_width,
							)
						: _("Configured LOID exceeds the authentication backend width limit."),
				nextStep: _("Shorten the configured LOID to fit this device's authentication backend limit."),
			};
		case "password_exceeds_backend_width":
			return {
				summary:
					auth.password_width != null
						? _(
								"Configured logical password exceeds the authentication backend limit (maximum %d bytes).",
							).format(auth.password_width)
						: _("Configured logical password exceeds the authentication backend width limit."),
				nextStep: _(
					"Shorten the configured logical password to fit this device's authentication backend limit.",
				),
			};
		case "loid_mismatch":
			return {
				summary: _("The ONU-reported LOID does not match the configured LOID."),
				nextStep: _("Compare the configured LOID with the ONU-reported value in device details."),
			};
		case "password_mismatch":
			return {
				summary: _("The ONU-reported OMCI logical password does not match the configured password."),
				nextStep: _("Check the configured OMCI logical password and verify the sub-gateway credentials."),
			};
		case "ploam_password_mismatch":
			return {
				summary: _("The GPON PLOAM password reported by the ONU does not match the configured value."),
				nextStep: _("Check the configured 10-byte GPON PLOAM password (ASCII or 20 hex digits)."),
			};
		case "channel_unavailable":
			return {
				summary: _("The OMCI management channel is currently unavailable."),
				nextStep: _("Check the optical link and OMCI communication status in device details."),
			};
		case "channel_recovery_failed":
			return {
				summary: _("Failed to recover the OMCI allocation channel before reading authentication state."),
				nextStep: _("Check the optical link stability and service logs, then re-register or retry."),
			};
		case "loid_read_timeout":
			return {
				summary: _("Timed out while reading the LOID attribute over OMCI."),
				nextStep: _("Check OMCI communication status in device details and confirm the ONU responds."),
			};
		case "loid_read_failed":
			return {
				summary: _("Failed to read the LOID attribute over OMCI."),
				nextStep: _(
					"Inspect the ONU MIB and verify this firmware supports the selected authentication backend.",
				),
			};
		case "password_read_timeout":
			return {
				summary: _("Timed out while reading the OMCI logical password attribute."),
				nextStep: _("Check OMCI communication status in device details and confirm the ONU responds."),
			};
		case "password_read_failed":
			return {
				summary: _("Failed to read the OMCI logical password attribute."),
				nextStep: _("Inspect the ONU MIB and verify this firmware supports logical password authentication."),
			};
		case "status_notify_failed":
			return {
				summary: _("Failed to send the authentication result notification over OMCI."),
				nextStep: _("Check OMCI communication status and confirm the ONU accepts status writes."),
			};
		case "status_readback_failed":
			return {
				summary: _("Failed to read back the authentication status after notification."),
				nextStep: _("Check OMCI communication status in device details and retry."),
			};
		case "status_readback_mismatch":
			return {
				summary: _("The ONU did not report an authorized status on readback."),
				nextStep: _("Verify the ONU firmware authentication behavior and check device details."),
			};
		case "ploam_timeout":
			return {
				summary: _("Timed out waiting for the GPON PLOAM password response."),
				nextStep: _("Check the optical link and verify the ONU responds to PLOAM password requests."),
			};
		case "ploam_unavailable":
			return {
				summary: _("The GPON PLOAM password request channel is unavailable."),
				nextStep: _("Check the optical registration state and service logs, then retry."),
			};
		case "exchange_failed":
			return {
				summary: _("The authentication exchange failed for an unspecified transport reason."),
				nextStep: _("Check OMCI communication status in device details and review service logs."),
			};
		case "unknown":
			return {
				summary: _("Authentication failed and the specific cause has not been determined yet."),
				nextStep: _("Check the authentication state and OMCI communication status in device details."),
			};
		default:
			return assertNever(reason);
	}
}

export function describeOmciAuthReason(auth: OmciAuthStatus): OmciAuthDiagnosis | null {
	if (auth.reason) {
		return describeReason(auth.reason, auth);
	}
	if (auth.state === "verified" || auth.state === "skipped") {
		return null;
	}
	if (auth.state === "checking") {
		return describeReason("in_progress", auth);
	}
	if (auth.state === "pending") {
		return describeReason("not_started", auth);
	}
	return describeReason("unknown", auth);
}

export function describeSyncErrorCode(code: SyncErrorCode): string {
	switch (code) {
		case "invalid_request":
			return _("The synchronization request is invalid.");
		case "unknown_operation":
			return _("The requested synchronization operation is unknown.");
		case "management_network_unconfigured":
			return _("Configure the management IPv4 address and prefix before running management synchronization.");
		case "recovery_storage_unavailable":
			return _("Durable recovery state is unavailable. Repair snapshot storage before synchronizing.");
		case "config_reload_pending":
			return _("A configuration reload is pending. Wait for it to finish and retry.");
		case "provisioning_disabled":
			return _("Business provisioning is disabled in UCI configuration.");
		case "device_provisioning_disabled":
			return _("Business provisioning is disabled for the selected device.");
		case "openwrt_full_sync_required":
			return _("OpenWrt OMCI requires full-device synchronization.");
		case "wan_full_sync_required":
			return _("Ordered WAN reconciliation requires full-device synchronization.");
		case "no_matching_device":
			return _("No configured device matches the selected target.");
		case "openwrt_template_missing":
			return _("No complete OpenWrt OMCI template is assigned to the selected device.");
		case "openwrt_management_disabled":
			return _("OpenWrt OMCI management is disabled for the selected device.");
		case "acs_backend_unavailable":
			return _("The ACS backend is not compiled in this build. Select an available per-device backend.");
		case "device_reset_pending":
			return _("A device reset is pending. Retry the reset before synchronization.");
		case "omci_auth_not_authorized":
			return _("Business configuration delivery is blocked because OMCI authentication is not authorized.");
		case "management_network_required":
			return _("Apply the host management network before starting ACS business synchronization.");
		case "operation_active":
			return _("The selected device already has an active synchronization operation.");
		case "unresolved_prior_write":
			return _(
				"An earlier write operation is unresolved. Complete recovery before starting a new plan or apply.",
			);
		case "write_admission_failed":
			return _("Failed to record explicit write admission.");
		case "unknown":
			return _("The synchronization request could not be completed.");
		default:
			return assertNever(code);
	}
}

export function OmciAuthDiagnostic(props: { auth: OmciAuthStatus; compact?: boolean }): HTMLElement {
	const { auth, compact } = props;
	const diagnosis = describeOmciAuthReason(auth);
	// LuCI JSX components must return a DOM node; hide the compact form instead of returning null.
	if (compact && !diagnosis) return <span hidden />;
	const backend = formatOmciAuthBackend(auth);
	const modeLabel = OMCI_AUTH_MODE_LABELS[auth.mode];
	const sourceLabel = OMCI_AUTH_SOURCE_LABELS[auth.source];
	const tone =
		auth.state === "denied" || auth.state === "error" ? "danger" : auth.state === "pending" ? "warning" : "info";
	return (
		<div class={`alert-message ${tone}`} style="margin:8px 0;font-size:90%">
			<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
				<strong>{_("ONU authentication")}:</strong>
				<OmciAuthStateBadge state={auth.state} />
			</div>
			{diagnosis ? (
				<div>
					<strong>{_("Reason")}:</strong> {diagnosis.summary}
				</div>
			) : null}
			<div>
				<strong>{_("Authentication mode")}:</strong> {_("%s (%s)").format(modeLabel, sourceLabel)}
			</div>
			{backend ? (
				<div>
					<strong>{_("Authentication backend")}:</strong> {backend}
				</div>
			) : null}
			{diagnosis ? (
				<div>
					<strong>{_("Next step")}:</strong> {diagnosis.nextStep}
				</div>
			) : null}
		</div>
	);
}

function blockedDeviceItem(entry: SyncBlockedDevice): HTMLElement {
	const label = entry.name || entry.device;
	const diagnosis = describeOmciAuthReason(entry.omci_auth);
	const backend = formatOmciAuthBackend(entry.omci_auth);
	const modeLabel = OMCI_AUTH_MODE_LABELS[entry.omci_auth.mode];
	const sourceLabel = OMCI_AUTH_SOURCE_LABELS[entry.omci_auth.source];
	return (
		<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--fttr-border)">
			<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:2px">
				<strong>{_("Cannot deliver business configuration: %s").format(label)}</strong>
				<OmciAuthStateBadge state={entry.omci_auth.state} />
			</div>
			{entry.optical_sn !== label ? (
				<div style="font-size:85%;color:var(--fttr-muted);margin-bottom:2px">
					<code>{entry.optical_sn}</code>
				</div>
			) : null}
			{diagnosis ? (
				<div>
					<strong>{_("Reason")}:</strong> {diagnosis.summary}
				</div>
			) : null}
			<div>
				<strong>{_("Authentication mode")}:</strong> {_("%s (%s)").format(modeLabel, sourceLabel)}
			</div>
			{backend ? (
				<div>
					<strong>{_("Authentication backend")}:</strong> {backend}
				</div>
			) : null}
			{diagnosis ? (
				<div>
					<strong>{_("Next step")}:</strong> {diagnosis.nextStep}
				</div>
			) : null}
		</div>
	);
}

export function renderSyncError(failure: unknown): HTMLElement {
	if (failure instanceof SyncRpcError) {
		const heading = describeSyncErrorCode(failure.syncCode);
		const blocked = failure.blockedDevices ?? [];
		const detail =
			failure.detail ??
			(failure.syncCode === "unknown" && failure.message !== failure.syncCode ? failure.message : undefined);
		return (
			<div class="alert-message danger" role="alert">
				<div>
					<strong>{heading}</strong>
				</div>
				{blocked.length ? blocked.map((entry) => blockedDeviceItem(entry)) : null}
				{(failure.syncCode === "write_admission_failed" || failure.syncCode === "unknown") && detail ? (
					<div style="margin-top:4px;font-size:85%;overflow-wrap:anywhere">{detail}</div>
				) : null}
			</div>
		);
	}
	if (failure instanceof RpcError) {
		return (
			<div class="alert-message danger" role="alert" style="overflow-wrap:anywhere">
				{failure.message}
			</div>
		);
	}
	const message = failure instanceof Error ? failure.message : String(failure);
	return (
		<div class="alert-message danger" role="alert" style="overflow-wrap:anywhere">
			{message}
		</div>
	);
}
