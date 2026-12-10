// SPDX-License-Identifier: Apache-2.0
import { configData, packageName } from "./draft";

export function settingsSection(
	root: LuCI.form.AbstractSection,
	tab: string,
	kind: string,
	label: string,
	preferredId = kind,
	initial: Record<string, string> = {},
) {
	const map = root.map;
	const data = configData(map);
	let id = data.sections(packageName, kind)[0]?.[".name"] ?? preferredId;
	if (!data.sections(packageName, kind).length) {
		while (data.get(packageName, id)) id += "_";
	}
	const exists = () => Boolean(data.get(packageName, id));
	const container = root.taboption(tab, L.form.SectionValue, `_${kind}`, L.form.NamedSection, id, kind, label);
	const section = container.subsection;
	section.addremove = false;
	const parse = container.parse;
	container.parse = function (sid) {
		return exists() ? parse.call(this, sid) : Promise.resolve();
	};
	const render = container.renderWidget;
	container.renderWidget = function (...args) {
		if (exists()) return render.apply(this, args);
		return (
			<button
				class="cbi-button cbi-button-add"
				type="button"
				disabled={Boolean(map.readonly)}
				onclick={() =>
					map
						.save(async () => {
							if (map.readonly || exists()) return;
							data.add(packageName, kind, id);
							for (const [key, value] of Object.entries(initial)) data.set(packageName, id, key, value);
						})
						.catch(() => {})
				}
			>
				{_("Configure %s").format(label)}
			</button>
		);
	};
	return { section, id };
}
