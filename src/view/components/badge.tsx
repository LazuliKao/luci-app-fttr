// SPDX-License-Identifier: Apache-2.0

import type {
	AcsBridgeState,
	AcsPathMode,
	AcsRuleScope,
	ActiveOperation,
	BootstrapPhase,
	BootstrapUnavailablePhase,
	ComplianceState,
	CwmpCapabilitySupport,
	CwmpContractState,
	DeviceProvisioning,
	DeviceSyncSummary,
	LanOrigin,
	MqttBridgeDeviceMode,
	MqttBridgeDeviceState,
	MqttBridgeGlobalState,
	MqttChannelState,
	NetworkPhase,
	OmciAuthMode,
	OmciAuthSource,
	OmciAuthState,
	OmciChannelState,
	OmciManagementState,
	OperationOutcome,
	PublicationState,
	RecoveryState,
	RegistrationState,
	RemoteExecutionState,
	SmartLinkChannelState,
	SmartLinkGlobalState,
	SyncItemState,
	TransportChannel,
	WriteAdmission,
} from "../../api/generated/types";
import { type BusinessStatus, businessText, type SubGateway } from "../contracts/status";
import { formatAge, text } from "./formatters";

export type BadgeTone = "success" | "warning" | "danger" | "info" | "neutral" | "none";

export interface BadgeProps {
	tone: BadgeTone;
	title?: string;
	class?: string;
	children?: unknown;
}

/**
 * Reusable LuCI JSX Badge component.
 */
export function Badge(props: BadgeProps): HTMLElement {
	const toneClass = props.tone === "none" ? "" : `fttr-badge fttr-badge-${props.tone}`;
	const extraClass = props.class ? ` ${props.class}` : "";
	const span = (<span class={`${toneClass}${extraClass}`.trim()}>{props.children}</span>) as HTMLElement;
	if (props.title) {
		span.setAttribute("title", props.title);
	}
	return span;
}

/**
 * Mutate existing DOM node for polling/dynamic table updates.
 */
export function updateBadge(node: HTMLElement, tone: BadgeTone, label: string, title?: string): void {
	node.textContent = label;
	if (tone === "none") {
		node.className = "";
	} else {
		node.className = `fttr-badge fttr-badge-${tone}`;
	}
	if (title) {
		node.setAttribute("title", title);
	} else {
		node.removeAttribute("title");
	}
}

// ---------------------------------------------------------------------------
// Registration State
// ---------------------------------------------------------------------------

export const REGISTRATION_STATE_LABELS = {
	o1_initial: _("O1 Initial"),
	o2_standby: _("O2 Standby"),
	o3_serial_number: _("O3 Serial Number"),
	o4_ranging: _("O4 Ranging"),
	o5_operation: _("O5 (Operation)"),
	o6_intermittent_lods: _("O6 Intermittent LODS"),
	o7_emergency_stop: _("O7 Emergency Stop"),
} satisfies Record<RegistrationState, string>;

export function getRegistrationBadgeSpec(
	state?: RegistrationState | null,
	phase?: BusinessStatus["phase"],
	loss?: SubGateway["optical_loss_pending"],
): {
	tone: BadgeTone;
	label: string;
	title?: string;
} {
	if (!state) {
		return { tone: "none", label: "—" };
	}
	if (state === "o5_operation" && phase === "offline") {
		return { tone: "warning", label: _("Offline"), title: state };
	}
	if (state === "o5_operation" && (loss?.losi || loss?.lofi)) {
		return {
			tone: "warning",
			label: _("Optical loss pending"),
			title: [loss.losi && "LOSi", loss.lofi && "LOFi"].filter(Boolean).join(" / "),
		};
	}
	if (state === "o5_operation") {
		return {
			tone: phase === "rebooting" ? "info" : "success",
			label: REGISTRATION_STATE_LABELS.o5_operation,
			title: state,
		};
	}
	return {
		tone: "warning",
		label: REGISTRATION_STATE_LABELS[state],
		title: state,
	};
}

export function RegistrationBadge(props: {
	state?: RegistrationState | null;
	phase?: BusinessStatus["phase"];
	loss?: SubGateway["optical_loss_pending"];
}): HTMLElement {
	const spec = getRegistrationBadgeSpec(props.state, props.phase, props.loss);
	return (
		<Badge tone={spec.tone} title={spec.title}>
			{spec.label}
		</Badge>
	);
}

// ---------------------------------------------------------------------------
// Business Status
// ---------------------------------------------------------------------------

export function getBusinessBadgeSpec(status?: BusinessStatus | null): {
	tone: BadgeTone;
	label: string;
	title?: string;
} {
	if (!status) return { tone: "neutral", label: "—" };
	const tone: BadgeTone =
		status.phase === "verified"
			? "success"
			: status.phase === "offline" || status.phase === "retrying" || status.phase === "wan_bootstrap_pending"
				? "warning"
				: status.phase === "rebooting"
					? "info"
					: status.error
						? "warning"
						: "neutral";
	return {
		tone,
		label: businessText(status),
		title: status.phase !== "offline" ? status.error || undefined : undefined,
	};
}

export function BusinessBadge(props: { status?: BusinessStatus | null }): HTMLElement {
	const spec = getBusinessBadgeSpec(props.status);
	return (
		<Badge tone={spec.tone} title={spec.title}>
			{spec.label}
		</Badge>
	);
}

// ---------------------------------------------------------------------------
// CWMP Status
// ---------------------------------------------------------------------------

export type CwmpChannel = Extract<TransportChannel, { kind: "cwmp" }>;

export function findCwmpChannel(channels?: readonly TransportChannel[] | null): CwmpChannel | undefined {
	return channels?.find((ch): ch is CwmpChannel => ch.kind === "cwmp");
}

const CWMP_STATES = {
	online: { label: _("Online"), tone: "success" },
	waiting_inform: { label: _("Waiting Inform"), tone: "warning" },
	stale: { label: _("Offline or stale"), tone: "danger" },
	host_network_not_ready: { label: _("Host network not ready"), tone: "warning" },
	optical_offline: { label: _("Optical offline"), tone: "neutral" },
} satisfies Record<CwmpChannel["state"], { label: string; tone: BadgeTone }>;

export function getCwmpBadgeSpec(cwmp?: CwmpChannel | null): {
	tone: BadgeTone;
	label: string;
	title?: string;
} {
	if (!cwmp) {
		return { tone: "none", label: "—" };
	}
	const { label, tone } = CWMP_STATES[cwmp.state];
	const age =
		cwmp.age_seconds ?? (cwmp.last_inform ? Math.max(0, Math.floor(Date.now() / 1000) - cwmp.last_inform) : null);
	const ageText = formatAge(age);
	const fullTime = cwmp.last_inform ? new Date(cwmp.last_inform * 1000).toLocaleString() : null;
	const title = fullTime ? _("Last Inform: %s").format(fullTime) : undefined;

	const displayLabel = ageText ? `${label} · ${ageText}` : label;
	return { tone, label: displayLabel, title };
}

export function CwmpBadge(props: { cwmp?: CwmpChannel | null }): HTMLElement {
	const spec = getCwmpBadgeSpec(props.cwmp);
	return (
		<Badge tone={spec.tone} title={spec.title}>
			{spec.label}
		</Badge>
	);
}

// ---------------------------------------------------------------------------
// Provisioning Status
// ---------------------------------------------------------------------------

const OPERATION_PHASE_LABELS = {
	disabled: _("Disabled"),
	waiting: _("Waiting"),
	wan_reconciling: _("WAN reconciling"),
	wan_verifying: _("WAN verifying"),
	wifi_reconciling: _("Wi-Fi reconciling"),
	discovering: _("Discovering"),
	reading: _("Reading"),
	disabling: _("Disabling"),
	disabling_read: _("Disabling read"),
	writing: _("Writing"),
	verifying: _("Verifying"),
	settling: _("Settling"),
	completed: _("Completed"),
	interrupted: _("Interrupted"),
	recovering: _("Recovering"),
	waiting_management: _("Waiting management"),
	waiting_task: _("Waiting task"),
	reset_pending: _("Reset pending"),
	not_started: _("Not started"),
} satisfies Record<ActiveOperation["stage"], string>;

const COMPLIANCE_STATE_LABELS = {
	empty: _("Not configured"),
	never_synced: _("Not started"),
	in_sync: _("In sync"),
	drifted: _("Drifted"),
	unverified: _("Unverified"),
	uncertain: _("Uncertain"),
	blocked: _("Blocked"),
} satisfies Record<ComplianceState, string>;

export function getComplianceBadgeSpec(
	state?: ComplianceState | null,
	active?: ActiveOperation | null,
	enabled = true,
	customTitle?: string,
): {
	tone: BadgeTone;
	label: string;
	title?: string;
} {
	if (!enabled) {
		return { tone: "neutral", label: OPERATION_PHASE_LABELS.disabled, title: customTitle };
	}
	if (active) {
		const stage = active.stage;
		const label = OPERATION_PHASE_LABELS[stage];
		const tone: BadgeTone =
			stage === "waiting" || stage === "waiting_management" || stage === "reset_pending"
				? "warning"
				: stage === "interrupted"
					? "danger"
					: "info";
		return { tone, label, title: customTitle };
	}
	if (!state) {
		return { tone: "neutral", label: COMPLIANCE_STATE_LABELS.never_synced, title: customTitle };
	}
	const tone: BadgeTone =
		state === "in_sync"
			? "success"
			: state === "drifted" || state === "unverified"
				? "warning"
				: state === "uncertain" || state === "blocked"
					? "danger"
					: "neutral";
	return { tone, label: COMPLIANCE_STATE_LABELS[state], title: customTitle };
}

export function getProvisioningBadgeSpec(
	provData?: DeviceSyncSummary | DeviceProvisioning | null,
	customTitle?: string,
): {
	tone: BadgeTone;
	label: string;
	title?: string;
} {
	if (!provData) {
		return getComplianceBadgeSpec(null, null, true, customTitle);
	}
	if ("status" in provData) {
		if (provData.status === "disabled") {
			return getComplianceBadgeSpec(null, null, false, customTitle ?? provData.reason);
		}
		const retryAt = provData.execution.retry?.next_retry_at;
		const nextRetry =
			retryAt && retryAt > Math.floor(Date.now() / 1000) ? retryAt - Math.floor(Date.now() / 1000) : 0;
		const title =
			customTitle ??
			(provData.compliance.stale_revision
				? _("Previous configuration")
				: provData.execution.last?.reconcile_reason
					? provData.execution.last.reconcile_reason
					: nextRetry > 0
						? _("Next self-healing retry in %d seconds").format(nextRetry)
						: (provData.execution.last?.error ?? undefined));
		return getComplianceBadgeSpec(provData.compliance.state, provData.execution.active, true, title);
	}
	return getComplianceBadgeSpec(provData.compliance, provData.active, provData.provisioning_enabled, customTitle);
}

export function ProvisioningBadge(props: {
	provisioning?: DeviceSyncSummary | DeviceProvisioning | null;
	title?: string;
}): HTMLElement {
	const spec = getProvisioningBadgeSpec(props.provisioning, props.title);
	return (
		<Badge tone={spec.tone} title={spec.title}>
			{spec.label}
		</Badge>
	);
}

// ---------------------------------------------------------------------------
// Wi-Fi Sync Status
// ---------------------------------------------------------------------------

export function getWifiDomainBadgeSpec(sync?: DeviceSyncSummary | DeviceProvisioning | null): {
	tone: BadgeTone;
	label: string;
	title?: string;
} {
	if (!sync) return getComplianceBadgeSpec("empty");
	if (
		("status" in sync && sync.status === "disabled") ||
		("provisioning_enabled" in sync && !sync.provisioning_enabled)
	) {
		return getComplianceBadgeSpec(null, null, false);
	}
	return getComplianceBadgeSpec(sync.domains.find((d) => d.domain === "wifi")?.state ?? "empty");
}

export function WifiDomainBadge(props: { sync?: DeviceSyncSummary | DeviceProvisioning | null }): HTMLElement {
	const spec = getWifiDomainBadgeSpec(props.sync);
	return (
		<Badge tone={spec.tone} title={spec.title}>
			{spec.label}
		</Badge>
	);
}

export interface BadgeSpec {
	tone: BadgeTone;
	label: string;
	title?: string;
}

export function enumBadge<T extends string>(
	specs: Record<T, BadgeSpec>,
	value?: T | null,
	customTitle?: string,
): HTMLElement {
	if (!value) return <Badge tone="neutral">—</Badge>;
	const spec = specs[value];
	return (
		<Badge tone={spec.tone} title={customTitle ?? value}>
			{spec.label}
		</Badge>
	);
}

// ---------------------------------------------------------------------------
// Exhaustive SDK-typed state badge specs
// ---------------------------------------------------------------------------

export const OPERATION_OUTCOME_SPECS = {
	verified: { label: _("Verified"), tone: "success" },
	drifted: { label: _("Drifted"), tone: "warning" },
	unverified: { label: _("Unverified"), tone: "warning" },
	blocked: { label: _("Blocked"), tone: "danger" },
	interrupted: { label: _("Interrupted"), tone: "danger" },
	uncertain: { label: _("Uncertain"), tone: "danger" },
} satisfies Record<OperationOutcome, BadgeSpec>;

export const WRITE_ADMISSION_SPECS = {
	approved: { label: _("Approved"), tone: "success" },
	explicit_apply_required: { label: _("Explicit apply required"), tone: "warning" },
	management_disabled: { label: _("Management disabled"), tone: "neutral" },
} satisfies Record<WriteAdmission, BadgeSpec>;

export const RECOVERY_STATE_SPECS = {
	none: { label: _("None"), tone: "neutral" },
	checking_execution: { label: _("Checking execution"), tone: "info" },
	waiting_transport: { label: _("Waiting transport"), tone: "warning" },
	retry_scheduled: { label: _("Retry scheduled"), tone: "warning" },
	manual_required: { label: _("Manual setup required"), tone: "warning" },
} satisfies Record<RecoveryState, BadgeSpec>;

export const NETWORK_PHASE_SPECS = {
	discovering: { label: _("Discovering"), tone: "info" },
	comparing: { label: _("Comparing"), tone: "info" },
	planning: { label: _("Planning"), tone: "info" },
	applying: { label: _("Applying"), tone: "info" },
	verifying: { label: _("Verifying settings"), tone: "info" },
	configuring_listener: { label: _("Configuring listener"), tone: "info" },
	cleaning_previous: { label: _("Cleaning previous"), tone: "info" },
	waiting_devices: { label: _("Waiting devices"), tone: "warning" },
	ready: { label: _("Ready"), tone: "success" },
	awaiting_apply: { label: _("Awaiting Apply"), tone: "warning" },
	verified: { label: _("Verified"), tone: "success" },
	blocked: { label: _("Blocked"), tone: "danger" },
	retry_wait: { label: _("Waiting to retry"), tone: "warning" },
} satisfies Record<NetworkPhase, BadgeSpec>;

export const MQTT_CHANNEL_STATE_SPECS = {
	online: { label: _("Online"), tone: "success" },
	waiting_transport: { label: _("Waiting transport"), tone: "warning" },
	optical_offline: { label: _("Optical offline"), tone: "warning" },
} satisfies Record<MqttChannelState, BadgeSpec>;

export const SMART_LINK_CHANNEL_STATE_SPECS = {
	online: { label: _("Online"), tone: "success" },
	waiting_transport: { label: _("Waiting transport"), tone: "warning" },
	optical_offline: { label: _("Optical offline"), tone: "warning" },
	ambiguous_or_unavailable: { label: _("Ambiguous or unavailable"), tone: "warning" },
} satisfies Record<SmartLinkChannelState, BadgeSpec>;

export const OMCI_CHANNEL_STATE_SPECS = {
	online: { label: _("Online"), tone: "success" },
	optical_offline: { label: _("Optical offline"), tone: "warning" },
} satisfies Record<OmciChannelState, BadgeSpec>;

export const SYNC_ITEM_STATE_SPECS = {
	not_started: { label: _("Not Started"), tone: "neutral" },
	pending: { label: _("Pending"), tone: "warning" },
	verified: { label: _("Verified"), tone: "success" },
	drift: { label: _("Drifted"), tone: "warning" },
	reconcile_required: { label: _("Reconcile Required"), tone: "warning" },
	accepted_pending_apply: { label: _("Accepted (pending apply)"), tone: "info" },
	accepted_unverified: { label: _("Accepted (unverified)"), tone: "warning" },
	created: { label: _("Created"), tone: "info" },
	deleted: { label: _("Deleted"), tone: "neutral" },
	disabled: { label: _("Disabled"), tone: "neutral" },
	blocked: { label: _("Blocked"), tone: "danger" },
	failed: { label: _("Failed"), tone: "danger" },
	unknown: { label: _("Unknown"), tone: "neutral" },
} satisfies Record<SyncItemState, BadgeSpec>;

export const BOOTSTRAP_STATE_SPECS = {
	waiting_transport: { label: _("Waiting transport"), tone: "warning" },
	waiting_identity: { label: _("Waiting identity"), tone: "warning" },
	reading: { label: _("Reading settings"), tone: "info" },
	configuring: { label: _("Configuring settings"), tone: "info" },
	verifying: { label: _("Verifying settings"), tone: "info" },
	waiting_inform: { label: _("Waiting Inform"), tone: "warning" },
	ready: { label: _("Ready"), tone: "success" },
	retry_wait: { label: _("Waiting to retry"), tone: "warning" },
	manual_required: { label: _("Manual setup required"), tone: "warning" },
	not_configured: { label: _("Not configured"), tone: "warning" },
	waiting_acs: { label: _("Waiting ACS listener"), tone: "warning" },
	awaiting_apply: { label: _("Awaiting Apply"), tone: "warning" },
	discovering_management_wan: { label: _("Discovering management WAN"), tone: "info" },
	configuring_management_wan: { label: _("Configuring management WAN"), tone: "info" },
	verifying_management_wan: { label: _("Verifying management WAN"), tone: "info" },
	not_required: { label: _("Not required"), tone: "neutral" },
	pending: { label: _("Pending"), tone: "warning" },
	unavailable: { label: _("Unavailable"), tone: "neutral" },
} satisfies Record<BootstrapPhase | BootstrapUnavailablePhase, BadgeSpec>;

export const LAN_ORIGIN_LABELS = {
	local: _("Master LAN DHCP (NAT)"),
	upstream: _("Upstream DHCP (Bridge)"),
	unknown: _("Unknown"),
} satisfies Record<LanOrigin, string>;

export const ACS_PATH_MODE_SPECS = {
	none: { label: _("Default only"), tone: "neutral" },
	exact: { label: _("Exact path only"), tone: "success" },
	wildcard: { label: _("Wildcard (any valid path)"), tone: "info" },
} satisfies Record<AcsPathMode, BadgeSpec>;

export const ACS_RULE_SCOPE_LABELS = {
	lan: _("Bridge / LAN (fttrN port)"),
	management: _("TR069 management (br-tr069)"),
	both: _("Both (fttrN + br-tr069)"),
} satisfies Record<AcsRuleScope, string>;

export const PUBLICATION_STATE_SPECS = {
	not_enqueued: { label: _("Not enqueued"), tone: "neutral" },
	enqueued: { label: _("Enqueued"), tone: "info" },
	flush_confirmed: { label: _("Flush confirmed"), tone: "success" },
} satisfies Record<PublicationState, BadgeSpec>;

export const REMOTE_EXECUTION_STATE_SPECS = {
	running: { label: _("Running"), tone: "info" },
	finished: { label: _("Finished"), tone: "success" },
	rebooted: { label: _("Rebooted"), tone: "warning" },
	aborted: { label: _("Aborted"), tone: "danger" },
	missing: { label: _("Missing"), tone: "warning" },
	unknown: { label: _("Unknown"), tone: "neutral" },
	legacy: { label: _("Legacy"), tone: "warning" },
} satisfies Record<RemoteExecutionState, BadgeSpec>;

export const MQTT_BRIDGE_GLOBAL_STATE_SPECS = {
	disabled: { label: _("Disabled"), tone: "neutral" },
	cleanup_failed: { label: _("Cleanup failed"), tone: "danger" },
	waiting: { label: _("Waiting"), tone: "warning" },
	active: { label: _("Active"), tone: "success" },
	error: { label: _("Error"), tone: "danger" },
} satisfies Record<MqttBridgeGlobalState, BadgeSpec>;

export const MQTT_BRIDGE_DEVICE_STATE_SPECS = {
	disabled: { label: _("Disabled"), tone: "neutral" },
	cleanup_failed: { label: _("Cleanup failed"), tone: "danger" },
	waiting: { label: _("Waiting"), tone: "warning" },
	active: { label: _("Active"), tone: "success" },
	error: { label: _("Error"), tone: "danger" },
	not_applicable: { label: _("Not applicable"), tone: "neutral" },
	waiting_optical: { label: _("Waiting optical"), tone: "warning" },
	trial_cooldown: { label: _("Trial cooldown"), tone: "warning" },
	waiting_identity: { label: _("Waiting identity"), tone: "warning" },
	local_nat: { label: _("Local NAT (direct)"), tone: "neutral" },
	waiting_evidence: { label: _("Waiting evidence"), tone: "warning" },
	waiting_broker: { label: _("Waiting broker"), tone: "warning" },
	direct: { label: _("Direct"), tone: "info" },
	direct_verified: { label: _("Direct (verified)"), tone: "success" },
	trial: { label: _("Trial redirect (15s)"), tone: "info" },
	verified: { label: _("Verified"), tone: "success" },
	redirected: { label: _("Redirect installed"), tone: "info" },
} satisfies Record<MqttBridgeDeviceState, BadgeSpec>;

export const MQTT_BRIDGE_DEVICE_MODE_LABELS = {
	direct: _("Direct"),
	redirected: _("Redirected"),
} satisfies Record<MqttBridgeDeviceMode, string>;

export const ACS_BRIDGE_STATE_SPECS = {
	disabled: { label: _("Disabled"), tone: "neutral" },
	waiting: { label: _("Waiting"), tone: "warning" },
	active: { label: _("Active"), tone: "success" },
	error: { label: _("Error"), tone: "danger" },
} satisfies Record<AcsBridgeState, BadgeSpec>;

export const SMART_LINK_GLOBAL_STATE_SPECS = {
	disabled: { label: _("Disabled"), tone: "neutral" },
	waiting_interface: { label: _("Waiting interface"), tone: "warning" },
	listening: { label: _("Listening"), tone: "info" },
	error: { label: _("Error"), tone: "danger" },
} satisfies Record<SmartLinkGlobalState, BadgeSpec>;

export const OMCI_MANAGEMENT_STATE_SPECS = {
	not_verified: { label: _("Not verified"), tone: "neutral" },
	disabled: { label: _("Disabled"), tone: "neutral" },
	pending: { label: _("Pending"), tone: "warning" },
	verified: { label: _("Verified"), tone: "success" },
	association_verified: { label: _("Association verified"), tone: "success" },
	failed: { label: _("Failed"), tone: "danger" },
	error: { label: _("Error"), tone: "danger" },
	blocked: { label: _("Blocked"), tone: "danger" },
	unknown: { label: _("Unknown"), tone: "neutral" },
} satisfies Record<OmciManagementState, BadgeSpec>;

export const CWMP_CONTRACT_STATE_SPECS = {
	pending: { label: _("Pending"), tone: "warning" },
	names: { label: _("Reading parameter names"), tone: "info" },
	values: { label: _("Reading parameter values"), tone: "info" },
	retrying: { label: _("Retrying"), tone: "warning" },
	resolved: { label: _("Resolved"), tone: "success" },
	blocked: { label: _("Blocked"), tone: "danger" },
} satisfies Record<CwmpContractState, BadgeSpec>;

export const CWMP_CAPABILITY_SUPPORT_SPECS = {
	supported: { label: _("Supported"), tone: "success" },
	unverified: { label: _("Unverified"), tone: "warning" },
	unsupported: { label: _("Unsupported"), tone: "neutral" },
} satisfies Record<CwmpCapabilitySupport, BadgeSpec>;

// ---------------------------------------------------------------------------
// ONU Authentication
// ---------------------------------------------------------------------------

export const OMCI_AUTH_STATE_LABELS = {
	pending: _("Pending"),
	checking: _("Checking"),
	verified: _("Verified"),
	skipped: _("Skipped"),
	denied: _("Denied"),
	error: _("Error"),
} satisfies Record<OmciAuthState, string>;

export const OMCI_AUTH_MODE_LABELS = {
	disabled: _("Disabled"),
	sn: _("Optical SN allowlist"),
	loid: _("LOID only"),
	loid_password: _("LOID and password"),
	ploam_password: _("GPON PLOAM password"),
	sn_ploam_password: _("Optical SN and GPON PLOAM password"),
} satisfies Record<OmciAuthMode, string>;

export const OMCI_AUTH_SOURCE_LABELS = {
	global: _("Global"),
	device: _("Device"),
} satisfies Record<OmciAuthSource, string>;

export function getOmciAuthBadgeSpec(state?: OmciAuthState): {
	tone: BadgeTone;
	label: string;
	title?: string;
} {
	if (!state) return { tone: "none", label: "—" };
	const tone: BadgeTone =
		state === "verified"
			? "success"
			: state === "checking"
				? "info"
				: state === "pending"
					? "warning"
					: state === "denied" || state === "error"
						? "danger"
						: "neutral";
	return {
		tone,
		label: OMCI_AUTH_STATE_LABELS[state] ?? text(state),
		title: state,
	};
}

export function OmciAuthStateBadge(props: { state?: OmciAuthState }): HTMLElement {
	const spec = getOmciAuthBadgeSpec(props.state);
	return (
		<Badge tone={spec.tone} title={spec.title}>
			{spec.label}
		</Badge>
	);
}
