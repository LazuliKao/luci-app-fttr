// SPDX-License-Identifier: Apache-2.0

export function saveConfiguration(map: LuCI.form.JSONMap, stage: () => Promise<void>): Promise<void> {
	// Native Map.save calls this after parsing. Grid and modal saves use the
	// JSONMap alone; only page Save reaches the candidate transport.
	return map.save(stage);
}
