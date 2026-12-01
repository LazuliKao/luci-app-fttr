// SPDX-License-Identifier: Apache-2.0

export interface PageHeaderProps {
	title: string;
	subtitle?: unknown;
	eyebrow?: string;
	actions?: unknown;
	class?: string;
}

/**
 * Shared RTL9617C page hero header matching luci-app-rtl9617c-{pon,pe,qos-v2}.
 * Elevates cleanly into a card on Argon and stays visible under Vantage .vt-repeat.
 */
export function PageHeader(props: PageHeaderProps): HTMLElement {
	const headerClass = props.class ? `fttr-page-header ${props.class}` : "fttr-page-header";
	return (
		<header class={headerClass}>
			<div class="fttr-page-heading">
				<p class="fttr-eyebrow">{props.eyebrow ?? "RTL9617C / FTTR"}</p>
				<h2>{props.title}</h2>
				{props.subtitle ? <p class="fttr-page-sub">{props.subtitle}</p> : null}
			</div>
			{props.actions ? <div class="fttr-page-actions">{props.actions}</div> : null}
		</header>
	);
}
