// SPDX-License-Identifier: Apache-2.0

import { getFttrClient } from "../../api/client";
import { SubGatewayRemoteAccessResultSchema, SubGatewayWebPasswordResultSchema } from "../../api/generated/schemas";
import type {
	JobProgress,
	SubGatewayRemoteAccessRequest,
	SubGatewayRemoteAccessResult,
	SubGatewaySmartLinkSnapshot,
	SubGatewayWebPasswordRequest,
	SubGatewayWebPasswordResult,
} from "../../api/generated/types";
import { waitForJob } from "../../api/jobs";
import { smartlinkSnapshot } from "../../api/validators";

export const querySmartlink = async (
	opticalSn: string,
	onProgress?: (snapshot: SubGatewaySmartLinkSnapshot, progress?: JobProgress) => void,
): Promise<SubGatewaySmartLinkSnapshot> =>
	smartlinkSnapshot.parse(
		await waitForJob(await getFttrClient().subgatewaySmartlinkQuery({ optical_sn: opticalSn }), undefined, {
			pollIntervalMs: 400,
			onPending: onProgress
				? (pending) => {
						if (!pending.snapshot) return;
						try {
							onProgress(smartlinkSnapshot.parse(pending.snapshot), pending.progress);
						} catch {
							// Ignore malformed intermediate snapshots; final ready result is strictly validated.
						}
					}
				: undefined,
		}),
	);

export async function setSmartlinkRemoteAccess(
	request: SubGatewayRemoteAccessRequest,
): Promise<SubGatewayRemoteAccessResult> {
	const result = await waitForJob(await getFttrClient().subgatewayRemoteAccess(request));
	const parsed = SubGatewayRemoteAccessResultSchema.safeParse(result);
	if (!parsed.success) return { status: "unknown" };
	const reply = parsed.data;
	if (
		reply.status === "rejected" &&
		(!Number.isSafeInteger(reply.return_code) ||
			(reply.error_code !== null && !Number.isSafeInteger(reply.error_code)))
	)
		return { status: "unknown" };
	return reply;
}

function normalizeStepReply(reply: SubGatewayRemoteAccessResult): SubGatewayRemoteAccessResult {
	if (
		reply.status === "rejected" &&
		(!Number.isSafeInteger(reply.return_code) ||
			(reply.error_code !== null && !Number.isSafeInteger(reply.error_code)))
	)
		return { status: "unknown" };
	return reply;
}

export async function setSmartlinkWebPassword(
	request: SubGatewayWebPasswordRequest,
): Promise<SubGatewayWebPasswordResult> {
	const result = await waitForJob(await getFttrClient().subgatewayWebPassword(request));
	const parsed = SubGatewayWebPasswordResultSchema.safeParse(result);
	if (!parsed.success) return { iterate_code: { status: "unknown" }, web_code: { status: "unknown" } };
	return {
		iterate_code: normalizeStepReply(parsed.data.iterate_code),
		web_code: normalizeStepReply(parsed.data.web_code),
	};
}
