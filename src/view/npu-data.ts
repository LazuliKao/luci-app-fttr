// SPDX-License-Identifier: Apache-2.0
import type { NpuEnginePath } from "../api/generated/types";

export const PPE_COUNTERS_DISABLED_ERROR = "PPE counters: disabled in kernel";

export function enginePathLabel(path: NpuEnginePath): string {
	return path === "cpu_direct" ? _("CPU direct (PPE)") : _("NPU attached");
}

export function resolveEnginePath(
	engineValid: boolean,
	engineAttached: boolean,
	enginePath?: NpuEnginePath,
): NpuEnginePath | undefined {
	if (!engineValid || !engineAttached) return undefined;
	return enginePath ?? "npu_attached";
}

export function splitNpuNotices(npu: { engine_path?: NpuEnginePath; counters_valid: boolean; errors?: string[] }): {
	warnings: string[];
	cpuDirectCountersDisabled: boolean;
} {
	const errors = npu.errors ?? [];
	const cpuDirectCountersDisabled =
		npu.engine_path === "cpu_direct" &&
		!npu.counters_valid &&
		(errors.length === 0 || errors.includes(PPE_COUNTERS_DISABLED_ERROR));
	const warnings = cpuDirectCountersDisabled
		? errors.filter((error) => error !== PPE_COUNTERS_DISABLED_ERROR)
		: errors;
	return { warnings, cpuDirectCountersDisabled };
}

/** Never route hardware u64 counters through a JavaScript Number. */
export function exactCounter(value: string | undefined, valid: boolean | undefined): string {
	return valid === true && value !== undefined && /^(0|[1-9][0-9]*)$/.test(value)
		? BigInt(value).toLocaleString()
		: "—";
}

export function maskText(mask: number, valid: boolean | undefined): string {
	return valid === true ? `0x${mask.toString(16).padStart(4, "0")} (${mask})` : "—";
}

export function directionMaskText(mask: number | undefined, valid: boolean | undefined): string {
	if (valid !== true || mask === undefined || !Number.isInteger(mask) || mask < 0 || mask > 7) return "—";
	const labels: string[] = [];
	if (mask & 1) labels.push("ONU → external");
	if (mask & 2) labels.push("external → ONU");
	if (mask & 4) labels.push("ONU → ONU");
	return `0x${mask.toString(16)} (${labels.length ? labels.join(" + ") : "none"})`;
}
