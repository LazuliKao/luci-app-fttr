// SPDX-License-Identifier: Apache-2.0

export const packageName = "fttr";
type Row = LuCI.uci.SectionObject;
type Transport = Pick<typeof L.uci, "load" | "unload" | "save" | "sections" | "add" | "set" | "unset" | "remove">;
export type ConfigData = Pick<typeof L.uci, "get" | "sections" | "add" | "set" | "unset" | "remove">;

// The pinned LuCI JSONMap exposes the same section/option operations as UCI.
export function configData(map: LuCI.form.Map): ConfigData {
	return {
		get: (...args) => (map.data as ConfigData).get(...args),
		sections: (...args) => (map.data as ConfigData).sections(...args),
		add: (...args) => (map.data as ConfigData).add(...args),
		set: (...args) => (map.data as ConfigData).set(...args),
		unset: (...args) => (map.data as ConfigData).unset(...args),
		remove: (...args) => (map.data as ConfigData).remove(...args),
	};
}

function rows(data: Pick<ConfigData, "sections">): Row[] {
	return data
		.sections(packageName)
		.map((row) =>
			Object.fromEntries(
				Object.entries(row).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]),
			),
		) as Row[];
}

function input(source: Row[]): Record<string, Row[]> {
	const byType = new Map<string, Row[]>();
	for (const row of source) {
		const kind = row[".type"];
		const group = byType.get(kind) ?? [];
		group.push({ ...row });
		byType.set(kind, group);
	}
	return Object.fromEntries(byType);
}

function optionKeys(row: Row): string[] {
	return Object.keys(row)
		.filter((key) => !key.startsWith("."))
		.sort();
}

function sameValue(left: unknown, right: unknown): boolean {
	return Array.isArray(left) && Array.isArray(right)
		? left.length === right.length && left.every((value, index) => value === right[index])
		: left === right;
}

function equivalent(before: Row[], after: Row[]): boolean {
	return (
		before.length === after.length &&
		before.every((row, index) => {
			const other = after[index];
			return (
				other != null &&
				row[".name"] === other[".name"] &&
				row[".type"] === other[".type"] &&
				row[".anonymous"] === other[".anonymous"] &&
				[...optionKeys(row), ...optionKeys(other)].every((key) => sameValue(row[key], other[key]))
			);
		})
	);
}

function restoreOrder(map: LuCI.form.Map, baseline: Row[]): void {
	const data = configData(map);
	for (const [index, original] of baseline.entries()) {
		const row = data.get(packageName, original[".name"]);
		if (row && typeof row === "object" && !Array.isArray(row)) {
			row[".index"] = index;
			row[".anonymous"] = original[".anonymous"];
		}
	}
}

function encodeCandidate(candidate: Row[]): string {
	return JSON.stringify(
		candidate.map((row) => ({
			name: row[".name"],
			kind: row[".type"],
			options: Object.fromEntries(optionKeys(row).map((key) => [key, row[key]])),
		})),
	);
}

export function isolatedUci(): Transport {
	// The native constructor initializes an independent cache. Its RPC
	// declarations still use the current LuCI session.
	const Uci = L.uci.constructor as new () => Transport;
	return new Uci();
}

export function createDraft(readonly: boolean, transport: Transport, check: (candidate: string) => Promise<void>) {
	let baseline = rows(transport);
	const map = new L.form.JSONMap(input(baseline));
	map.readonly = readonly;
	let root = "_fttr_workspace";
	while (baseline.some((row) => row[".name"] === root)) root += "_";
	const initialize = () => {
		restoreOrder(map, baseline);
		configData(map).add(packageName, "_fttr_workspace", root);
	};
	initialize();
	const candidateRows = () => rows(configData(map)).filter((row) => row[".name"] !== root);
	function checkRepresentable(candidate: Row[]): void {
		const previous = new Map(baseline.map((row) => [row[".name"], row]));
		// Native UCI.set and the libuci file parser cannot preserve a
		// newly assigned empty scalar. Do not stage an altered candidate.
		if (
			candidate.some((row) =>
				optionKeys(row).some((key) => row[key] === "" && previous.get(row[".name"])?.[key] !== ""),
			)
		)
			throw new Error(_("UCI cannot save a new explicit empty value."));
	}
	const validate = async (candidate: Row[]) => {
		checkRepresentable(candidate);
		await check(encodeCandidate(candidate));
	};
	let saving = false;
	let uncertain = false;
	return {
		map,
		root,
		check: () => validate(candidateRows()),
		async stage(): Promise<void> {
			if (readonly || saving || uncertain)
				throw new Error(_("Configuration cannot be saved. Reopen the page and review pending changes."));
			saving = true;
			try {
				const candidate = candidateRows();
				await validate(candidate);
				const prior = new Map(baseline.map((row) => [row[".name"], row]));
				const remaining = new Set(candidate.map((row) => row[".name"]));
				transport.unload(packageName);
				await transport.load(packageName);
				if (!equivalent(baseline, rows(transport)))
					throw new Error(
						_("FTTR configuration changed since this page was opened. Reopen it before saving."),
					);
				let changed = false;
				for (const row of baseline) {
					if (remaining.has(row[".name"])) continue;
					transport.remove(packageName, row[".name"]);
					changed = true;
				}
				for (const row of candidate) {
					const id = row[".name"];
					const previous = prior.get(id);
					if (!previous) {
						transport.add(packageName, row[".type"], id);
						changed = true;
					}
					for (const key of new Set([...optionKeys(row), ...(previous ? optionKeys(previous) : [])])) {
						const value = row[key];
						if (sameValue(previous?.[key], value)) continue;
						if (typeof value === "string" || Array.isArray(value))
							transport.set(packageName, id, key, value);
						else transport.unset(packageName, id, key);
						changed = true;
					}
				}
				if (!changed) return;
				try {
					await transport.save();
					const readback = rows(transport);
					if (!equivalent(candidate, readback)) throw new Error("UCI readback mismatch");
					baseline = readback;
				} catch {
					uncertain = true;
					transport.unload(packageName);
					throw new Error(
						_("LuCI could not confirm the save. Review the pending changes before applying or retrying."),
					);
				}
			} finally {
				saving = false;
			}
		},
		async reset(): Promise<void> {
			if (saving) return;
			map.data = new L.form.JSONMap(input(baseline)).data;
			initialize();
			await map.load();
			await map.reset();
		},
	};
}
