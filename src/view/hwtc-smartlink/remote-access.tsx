// SPDX-License-Identifier: Apache-2.0

import type {
	SubGatewayRemoteAccessResult,
	SubGatewaySmartLinkSnapshot,
	SubGatewayWebPasswordResult,
} from "../../api/generated/types";
import { setSmartlinkRemoteAccess, setSmartlinkWebPassword } from "./rpc";

// Keep this list aligned with the backend's verified SmartLink write adapters.
// Advertised RPC actions alone do not establish model compatibility.
const supportedModels = new Set(["K155-11"]);

export interface SmartLinkTarget {
	readonly opticalSn: string;
	readonly model: string;
	readonly online: boolean;
	readonly listedGeneration: number | null;
}

function validSourceIpv4(ip: string): boolean {
	const octets = ip.split(".");
	const first = Number(octets[0]);
	return (
		octets.length === 4 &&
		octets.every((octet) => /^(0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255) &&
		ip !== "0.0.0.0" &&
		ip !== "255.255.255.255" &&
		!(first >= 224 && first <= 239)
	);
}

const PLACEHOLDER_SOURCE_IPV4 = "192.0.2.1";

function resultMessage(reply: SubGatewayRemoteAccessResult): string {
	switch (reply.status) {
		case "not_sent":
			return _("Not sent.");
		case "rejected":
			return `${_("Rejected")}: ${reply.return_code}${reply.error_code === null ? "" : ` / ${reply.error_code}`}`;
		case "accepted_unverified":
			return _("Accepted (unverified)");
		case "unknown":
			return _("Unknown");
	}
}

function passwordStepLabel(reply: SubGatewayRemoteAccessResult): string {
	switch (reply.status) {
		case "not_sent":
			return _("not sent");
		case "rejected":
			return `${_("rejected")} (${reply.return_code}${reply.error_code === null ? "" : ` / ${reply.error_code}`})`;
		case "accepted_unverified":
			return _("accepted");
		case "unknown":
			return _("unknown");
	}
}

function passwordResultMessage(reply: SubGatewayWebPasswordResult): string {
	return `SetIterateCode: ${passwordStepLabel(reply.iterate_code)} · SetWEBCode: ${passwordStepLabel(reply.web_code)}`;
}

export function createRemoteAccessPanel(onAvailabilityChange: () => void, onBusyChange: () => void) {
	let target: SmartLinkTarget | null = null;
	let generation: number | null = null;
	let targetToken = 0;
	let allowed = false;
	let pwdAllowed = false;
	let busy = false;
	const checkPermission = L.rpc.declare<boolean, [string, string, string]>({
		object: "session",
		method: "access",
		params: ["scope", "object", "function"],
		expect: { access: false },
	});
	const service = (
		<select id="smartlink-remote-service" class="cbi-input-select">
			<option value="">{_("Select service")}</option>
			<option value="ssh">SSH</option>
			<option value="telnet">Telnet</option>
		</select>
	) as HTMLSelectElement;
	const action = (
		<select id="smartlink-remote-action" class="cbi-input-select">
			<option value="">{_("Select action")}</option>
			<option value="enable">{_("Enable")}</option>
			<option value="disable">{_("Disable")}</option>
		</select>
	) as HTMLSelectElement;
	const source = (
		<input id="smartlink-remote-source" class="cbi-input-text" type="text" placeholder="192.0.2.1" />
	) as HTMLInputElement;
	const submit = (
		<button type="button" class="cbi-button cbi-button-action" style="margin-top:12px" disabled>
			{_("Send remote access request")}
		</button>
	) as HTMLButtonElement;
	const status = <div style="margin-top:8px" aria-live="polite" />;
	const readiness = <div class="smartlink-remote-note" aria-live="polite" />;
	const pwdInput = (
		<input
			id="smartlink-web-password"
			class="cbi-input-password"
			type="password"
			autocomplete="new-password"
			maxLength={128}
		/>
	) as HTMLInputElement;
	const pwdSubmit = (
		<button type="button" class="cbi-button cbi-button-action" style="margin-top:12px" disabled>
			{_("Update Web management password")}
		</button>
	) as HTMLButtonElement;
	const pwdStatus = <div style="margin-top:8px" aria-live="polite" />;
	const createPasswordField = (input: HTMLInputElement): HTMLElement => {
		const toggle = (
			<button
				type="button"
				class="cbi-button cbi-button-neutral"
				title={_("Reveal/hide password")}
				aria-label={_("Reveal/hide password")}
			>
				∗
			</button>
		) as HTMLButtonElement;
		toggle.addEventListener("click", (ev) => {
			ev.preventDefault();
			input.type = input.type === "password" ? "text" : "password";
		});
		return (
			<div class="control-group">
				{input}
				{toggle}
			</div>
		);
	};
	const pwdCard = (
		<div class="smartlink-card" style="margin-top:12px" hidden>
			<h4 style="margin:0 0 8px">{_("Web management password")}</h4>
			<div class="smartlink-remote-fields">
				<label htmlFor="smartlink-web-password">
					{_("New password")}
					{createPasswordField(pwdInput)}
				</label>
			</div>
			{pwdSubmit}
			{pwdStatus}
		</div>
	);
	const sourceLabel = (
		<label htmlFor="smartlink-remote-source" hidden>
			{_("Source IPv4 address")}
			{source}
		</label>
	);
	const remoteCard = (
		<div class="smartlink-card" hidden>
			<div class="smartlink-remote-fields">
				<label htmlFor="smartlink-remote-service">
					{_("Remote access service")}
					{service}
				</label>
				<label htmlFor="smartlink-remote-action">
					{_("Requested remote access state")}
					{action}
				</label>
				{sourceLabel}
			</div>
			{submit}
			{status}
		</div>
	);
	const panel = (
		<div class="cbi-section" hidden>
			<h3 style="margin:0 0 8px">{_("Remote access")}</h3>
			{readiness}
			{remoteCard}
			{pwdCard}
		</div>
	);
	const remoteAvailable = () => allowed && target !== null && supportedModels.has(target.model);
	const passwordAvailable = () => pwdAllowed && target !== null && supportedModels.has(target.model);
	const available = () => remoteAvailable() || passwordAvailable();
	const needsSourceIp = () => service.value === "telnet" && action.value === "enable";
	const sync = (): void => {
		remoteCard.hidden = !remoteAvailable();
		const requireSource = needsSourceIp();
		sourceLabel.hidden = !requireSource;
		const remoteReady = remoteAvailable() && target?.online === true && generation !== null && !busy;
		submit.disabled = !remoteReady || !service.value || !action.value || (requireSource && !source.value.trim());
		pwdCard.hidden = !passwordAvailable();
		const pwdReady = passwordAvailable() && target?.online === true && generation !== null && !busy;
		pwdSubmit.disabled = !pwdReady || !pwdInput.value;
		readiness.textContent = !target?.online
			? _("SmartLink session is offline.")
			: generation === null && !busy
				? _("Query live SmartLink data first.")
				: "";
		readiness.hidden = !readiness.textContent;
	};
	for (const input of [service, action, source, pwdInput]) {
		input.addEventListener("input", sync);
		input.addEventListener("change", sync);
	}
	void checkPermission("ubus", "fttr", "subgateway_remote_access")
		.then((access) => {
			allowed = access === true && Boolean(L.hasViewPermission());
			sync();
			onAvailabilityChange();
		})
		.catch(() => {});
	void checkPermission("ubus", "fttr", "subgateway_web_password")
		.then((access) => {
			pwdAllowed = access === true && Boolean(L.hasViewPermission());
			sync();
			onAvailabilityChange();
		})
		.catch(() => {});

	submit.addEventListener("click", async () => {
		const serviceType = service.value;
		const requestedAction = action.value;
		const requireSource = serviceType === "telnet" && requestedAction === "enable";
		const ip = requireSource ? source.value.trim() : PLACEHOLDER_SOURCE_IPV4;
		if (
			!target?.online ||
			!available() ||
			busy ||
			generation === null ||
			(serviceType !== "ssh" && serviceType !== "telnet") ||
			(requestedAction !== "enable" && requestedAction !== "disable")
		)
			return;
		if (requireSource && !validSourceIpv4(ip)) {
			status.textContent = _("Enter a valid source IPv4 address.");
			return;
		}
		const token = targetToken;
		const request = {
			optical_sn: target.opticalSn,
			generation,
			service: serviceType,
			enable: requestedAction === "enable",
			source_ipv4: ip,
		} as const;
		busy = true;
		sync();
		onBusyChange();
		status.textContent = _("Sending remote access request…");
		try {
			const result = await setSmartlinkRemoteAccess(request);
			if (token === targetToken) {
				if (result.status === "not_sent") generation = null;
				status.textContent = resultMessage(result);
			}
		} catch {
			if (token === targetToken) status.textContent = resultMessage({ status: "unknown" });
		} finally {
			busy = false;
			sync();
			onBusyChange();
		}
	});

	pwdSubmit.addEventListener("click", async () => {
		const password = pwdInput.value;
		if (!target?.online || !passwordAvailable() || busy || generation === null || !password) return;
		if (new TextEncoder().encode(password).length > 128) {
			pwdStatus.textContent = _("Password must be 128 bytes or fewer.");
			return;
		}
		const token = targetToken;
		const request = {
			optical_sn: target.opticalSn,
			generation,
			password,
		};
		pwdInput.value = "";
		pwdInput.type = "password";
		busy = true;
		sync();
		onBusyChange();
		pwdStatus.textContent = _("Sending Web password sync requests…");
		try {
			const result = await setSmartlinkWebPassword(request);
			if (token === targetToken) {
				if (result.web_code.status === "not_sent" && result.iterate_code.status === "not_sent") {
					generation = null;
				}
				pwdStatus.textContent = passwordResultMessage(result);
			}
		} catch {
			if (token === targetToken)
				pwdStatus.textContent = passwordResultMessage({
					iterate_code: { status: "unknown" },
					web_code: { status: "unknown" },
				});
		} finally {
			busy = false;
			sync();
			onBusyChange();
		}
	});

	return {
		panel,
		available,
		get busy() {
			return busy;
		},
		setTarget(next: SmartLinkTarget | null): void {
			const changedTarget = next?.opticalSn !== target?.opticalSn || next?.model !== target?.model;
			if (changedTarget) {
				targetToken++;
				status.textContent = "";
				pwdStatus.textContent = "";
				service.value = action.value = source.value = "";
				pwdInput.value = "";
				pwdInput.type = "password";
			}
			if (changedTarget || !next?.online || next.listedGeneration !== target?.listedGeneration) generation = null;
			target = next;
			sync();
		},
		setSnapshot(snapshot: SubGatewaySmartLinkSnapshot | null): void {
			const next = snapshot?.generation;
			generation =
				target?.online &&
				supportedModels.has(target.model) &&
				snapshot?.optical_sn === target.opticalSn &&
				snapshot.advanced_status?.equipment_id === target.model &&
				typeof next === "number" &&
				Number.isSafeInteger(next) &&
				next > 0 &&
				(target.listedGeneration === null || next === target.listedGeneration)
					? next
					: null;
			sync();
		},
	};
}
