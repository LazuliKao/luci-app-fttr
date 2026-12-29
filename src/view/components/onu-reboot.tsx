// SPDX-License-Identifier: Apache-2.0

import { getFttrClient } from "../../api/client";
import { waitForJob } from "../../api/jobs";
import type { PlatformInfoReply } from "../contracts/api";
import type { SubGateway } from "../contracts/status";

const canWriteReboot = L.rpc.declare<boolean, [string, string, string]>({
	object: "session",
	method: "access",
	params: ["scope", "object", "function"],
	expect: { access: false },
});

type RebootStatus = "success" | "not_sent" | "rejected" | "unknown";
type RebootReply = { status: RebootStatus; error?: string };

function validTarget(onu: SubGateway): boolean {
	return (
		!onu.optical_loss_pending &&
		onu.identity_current &&
		onu.identity != null &&
		onu.serial_number.trim().length > 0 &&
		Number.isSafeInteger(onu.business_status.generation) &&
		onu.business_status.generation > 0
	);
}

function parseReply(value: unknown): RebootReply {
	if (value && typeof value === "object" && "status" in value) {
		const reply = value as { status?: unknown; error?: unknown };
		if (["success", "not_sent", "rejected", "unknown"].includes(String(reply.status))) {
			return {
				status: reply.status as RebootStatus,
				...(typeof reply.error === "string" ? { error: reply.error } : {}),
			};
		}
	}
	return { status: "unknown" };
}

function resultText(reply: RebootReply): string {
	const detail = reply.error ? ` ${reply.error}` : "";
	switch (reply.status) {
		case "success":
			return _("The reboot request was accepted.") + detail;
		case "not_sent":
			return _("The reboot request was not sent.") + detail;
		case "rejected":
			return _("The reboot request was rejected.") + detail;
		default:
			return _("The reboot result is unknown. Do not retry blindly; check the ONU status first.") + detail;
	}
}

export function createOnuRebootAction(getOnu: () => SubGateway, platform: PlatformInfoReply) {
	let permitted = false;
	let checkingPermission = true;
	let busy = false;
	const button = (<button type="button" class="cbi-button cbi-button-neutral" />) as HTMLButtonElement;

	const render = () => {
		const onu = getOnu();
		const eligible = platform.operations.onu_reboot && validTarget(onu);
		button.textContent = _("Reboot");
		button.disabled = checkingPermission || !permitted || !eligible || busy;
		button.title = !eligible
			? _(
					"Reboot is available only on supported platforms for ONUs with a current identity and registration generation.",
				)
			: !permitted
				? _("Write permission is required to reboot an ONU.")
				: "";
	};

	void canWriteReboot("ubus", "fttr", "onu_reboot")
		.then((access) => {
			permitted = access === true;
		})
		.catch(() => {
			permitted = false;
		})
		.finally(() => {
			checkingPermission = false;
			render();
		});

	button.onclick = () => {
		const onu = getOnu();
		if (busy || checkingPermission || !permitted || !platform.operations.onu_reboot || !validTarget(onu)) return;
		const target = {
			onu_id: onu.onu_id,
			serial: onu.serial_number,
			generation: onu.business_status.generation,
		};
		const result = <p role="status" />;
		const confirm = (
			<button
				type="button"
				class="cbi-button cbi-button-negative"
				onclick={async () => {
					if (busy || !permitted) return;
					busy = true;
					confirm.disabled = true;
					render();
					try {
						const reply = (await waitForJob(
							await getFttrClient().onuReboot(target),
							parseReply,
						)) as RebootReply;
						result.textContent = resultText(reply);
						result.className =
							reply.status === "success" ? "alert-message success" : "alert-message warning";
					} catch (error) {
						result.textContent = `${_("The reboot result is unknown. Do not retry blindly; check the ONU status first.")} ${String(error)}`;
						result.className = "alert-message warning";
					} finally {
						busy = false;
						render();
						confirm.disabled = true;
					}
				}}
			>
				{_("Reboot now")}
			</button>
		) as HTMLButtonElement;
		const cancel = (
			<button type="button" class="cbi-button" onclick={() => L.ui.hideModal()}>
				{_("Cancel")}
			</button>
		);
		L.ui.showModal(
			_("Confirm ONU reboot"),
			<div>
				<p>{_("This will reboot the ONU and interrupt all services using it.")}</p>
				<p>
					{_("Target SN")}: <code>{target.serial}</code>
					<br />
					{_("ONU ID")}: {target.onu_id}
					<br />
					{_("Registration generation")}: {target.generation}
				</p>
				<p class="alert-message warning">
					{_(
						"Business service will be interrupted during reboot. The request is sent once only; do not blindly retry if its result is unknown.",
					)}
				</p>
				{result}
				<div class="right">
					{cancel} {confirm}
				</div>
			</div>,
		);
	};

	render();
	return {
		button,
		update(_onu: SubGateway) {
			render();
		},
	};
}
