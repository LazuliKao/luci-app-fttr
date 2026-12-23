// SPDX-License-Identifier: Apache-2.0

import type { MqttSource } from "../../api/generated/types";
import { text } from "../components/formatters";
import { createReportPanel } from "./panels";

export function createMqttSourcesPanel() {
	const select = (
		<select
			id="hl202-source"
			class="cbi-input-select"
			aria-label={_("Read-only MQTT source")}
			style="min-width:240px"
		/>
	) as HTMLSelectElement;
	const read = (
		<button type="button" class="cbi-button cbi-button-action" style="margin-left:8px" disabled>
			{_("Inspect source report (read-only)")}
		</button>
	) as HTMLButtonElement;
	const details = <div style="margin-top:10px" />;
	const raw = (
		<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:80%;max-height:200px;overflow-y:auto" />
	);
	let sources: readonly MqttSource[] = [];
	const element = (
		<div class="cbi-section">
			<h3 style="margin-bottom:4px">{_("MQTT source identity")}</h3>
			<p style="font-size:85%;color:var(--fttr-muted);margin-top:0;margin-bottom:8px">
				{_("Inspect read-only MQTT source reports and diagnostics for unbound or unselected devices.")}
			</p>
			<div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
				<label htmlFor="hl202-source">
					{_("Read-only MQTT source")}: {select}
				</label>
				{read}
			</div>
			{details}
			<details style="margin-top:10px">
				<summary style="cursor:pointer;font-size:85%;color:var(--fttr-muted);font-weight:600">
					{_("Raw source observations (JSON)")}
				</summary>
				<div style="margin-top:6px">{raw}</div>
			</details>
		</div>
	);
	read.addEventListener("click", () => {
		const selected = sources.find((source) => source.mqtt_mac === select.value);
		details.replaceChildren();
		if (!selected) return;
		const target = { mqtt_mac: selected.mqtt_mac, binding_generation: selected.binding_generation };
		const report = createReportPanel();
		report.setTarget(target);
		details.append(report.element);
		void report.refresh(target);
	});
	return {
		element,
		setSources(next: readonly MqttSource[]): void {
			const previous = select.value;
			sources = next;
			raw.textContent = JSON.stringify(next, null, 2);
			select.replaceChildren(
				...next.map((source) => (
					<option value={source.mqtt_mac}>{text(`${source.mqtt_mac} — ${String(source.reason)}`)}</option>
				)),
			);
			if (next.some((source) => source.mqtt_mac === previous)) select.value = previous;
			read.disabled = next.length === 0;
		},
	};
}
