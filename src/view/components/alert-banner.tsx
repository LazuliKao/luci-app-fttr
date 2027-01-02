// SPDX-License-Identifier: Apache-2.0

export type AlertBannerTone = "error" | "warning" | "info" | "success";

export interface AlertBannerProps {
	tone?: AlertBannerTone;
	title?: string;
	message?: unknown;
	actions?: unknown;
	compact?: boolean;
	class?: string;
	children?: unknown;
}

/**
 * Unified alert banner styled to match the standard OpenWrt/LuCI error bar
 * while adapting cleanly to light/dark themes through --fttr-* CSS tokens.
 */
export function AlertBanner(props: AlertBannerProps): HTMLElement {
	const tone = props.tone ?? "error";
	const role = tone === "error" || tone === "warning" ? "alert" : "status";
	const classes = [
		"alert-message",
		tone,
		"fttr-alert-banner",
		`fttr-alert-banner-${tone}`,
		props.compact ? "fttr-alert-banner-compact" : "",
		props.class ?? "",
	]
		.filter(Boolean)
		.join(" ");

	const hasBody = props.message !== undefined && props.message !== null && props.message !== "";
	const hasChildren =
		props.children !== undefined &&
		props.children !== null &&
		props.children !== false &&
		(!Array.isArray(props.children) || props.children.length > 0);

	return (
		<div class={classes} role={role}>
			<div class="fttr-alert-content">
				{props.title ? <div class="fttr-alert-title">{props.title}</div> : null}
				{hasBody ? <div class="fttr-alert-message">{props.message}</div> : null}
				{hasChildren ? <div class="fttr-alert-body">{props.children}</div> : null}
			</div>
			{props.actions ? <div class="fttr-alert-actions">{props.actions}</div> : null}
		</div>
	);
}
