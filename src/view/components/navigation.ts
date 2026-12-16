// SPDX-License-Identifier: Apache-2.0

export type FttrPage =
	| "status"
	| "topology"
	| "config"
	| "sync"
	| "hardware"
	| "hl202"
	| "npu"
	| "calibration"
	| "about";

/**
 * The package may be built with FTTR either under Network or as a top-level
 * menu. Detect the active layout from the current URL so the same JS bundle
 * works for both.
 */
export function isTopLevelFttrMenu(pathname: string): boolean {
	return /(?:^|\/)admin\/fttr(?:\/|;|$)/.test(pathname);
}

export function fttrUrl(page: FttrPage, pathname = typeof location === "undefined" ? "" : location.pathname): string {
	return isTopLevelFttrMenu(pathname) ? L.url("admin", "fttr", page) : L.url("admin", "network", "fttr", page);
}
