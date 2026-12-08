// SPDX-License-Identifier: Apache-2.0

export interface PageHeaderProps {
	title: string;
	subtitle?: unknown;
	eyebrow?: string;
	actions?: unknown;
	class?: string;
}

export function PageHeader(props: PageHeaderProps): HTMLElement {
	return (
		<>
			{/* for other themes */}
			<h2 class="fttr-page-title">{props.title}</h2>
			{props.subtitle ? <p class="fttr-page-sub">{props.subtitle}</p> : null}
			{/* for luci-theme-argon */}
			<div class={props.class ? `fttr-page-header ${props.class}` : "fttr-page-header"}>
				<div class="fttr-page-heading">
					<p class="fttr-eyebrow">{props.eyebrow ?? "FTTR"}</p>
					<h2 class="fttr-page-title">{props.title}</h2>
					{props.subtitle ? <p class="fttr-page-sub">{props.subtitle}</p> : null}
				</div>
				{props.actions ? <div class="fttr-page-actions">{props.actions}</div> : null}
			</div>
		</>
	);
}
