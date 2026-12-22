// SPDX-License-Identifier: Apache-2.0
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const menuPath = path.join(root, "package/luci-app-fttr/root/usr/share/luci/menu.d/luci-app-fttr.json");

const originalMenuContent = fs.readFileSync(menuPath, "utf8");

const isTopLevel = ["true", "1", "yes", "y"].includes(
	String(process.env.LUCI_APP_FTTR_TOP_LEVEL_MENU || "").toLowerCase().trim(),
);

export function transformMenuContent(content, topLevel) {
	if (topLevel) {
		return content
			.replace(/"admin\/network\/fttr"/g, '"admin/fttr"')
			.replace(/"admin\/network\/fttr\//g, '"admin/fttr/');
	}
	return content
		.replace(/"admin\/fttr"/g, '"admin/network/fttr"')
		.replace(/"admin\/fttr\//g, '"admin/network/fttr/');
}

function applyMenuLayout(topLevel) {
	const current = fs.readFileSync(menuPath, "utf8");
	const updated = transformMenuContent(current, topLevel);
	if (current !== updated) {
		fs.writeFileSync(menuPath, updated, "utf8");
	}
	if (topLevel) {
		console.log("[dev:remote] Promoted menu layout enabled (/admin/fttr).");
	} else {
		console.log("[dev:remote] Default network menu layout enabled (/admin/network/fttr).");
	}
}

function restoreMenu() {
	try {
		fs.writeFileSync(menuPath, originalMenuContent, "utf8");
	} catch {
		// Ignore errors during process exit
	}
}

function resolveHome(keyPath) {
	if (!keyPath) return keyPath;
	if (keyPath.startsWith("~")) {
		return path.join(os.homedir(), keyPath.slice(1));
	}
	return keyPath;
}

function tryRefreshRemoteCache() {
	const sshHost = process.env.SSH_HOST;
	if (!sshHost) return;

	const sshPort = process.env.SSH_PORT || "22";
	const sshUser = process.env.SSH_USERNAME || "root";
	const sshKey = resolveHome(process.env.SSH_PRIVATE_KEY_PATH);

	try {
		console.log(`[dev:remote] Clearing remote LuCI index cache & restarting rpcd on ${sshHost}...`);
		const sshArgs = [];
		if (sshPort) sshArgs.push("-p", sshPort);
		if (sshKey && fs.existsSync(sshKey)) sshArgs.push("-i", sshKey);
		sshArgs.push("-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=5");
		sshArgs.push(`${sshUser}@${sshHost}`);
		sshArgs.push("rm -f /tmp/luci-indexcache* /tmp/luci-modulecache/* && /etc/init.d/rpcd restart");

		execFileSync("ssh", sshArgs, { stdio: "inherit", timeout: 8000 });
	} catch {
		console.warn("[dev:remote] Warning: SSH remote cache flush skipped or failed (continuing dev server).");
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	applyMenuLayout(isTopLevel);

	let cleanedUp = false;
	const cleanup = () => {
		if (cleanedUp) return;
		cleanedUp = true;
		restoreMenu();
		console.log("\n[dev:remote] Restored menu file to original state.");
		process.exit(0);
	};

	process.on("SIGINT", cleanup);
	process.on("SIGTERM", cleanup);

	tryRefreshRemoteCache();

	const child = spawn("pnpm", ["exec", "luci-types", "dev"], {
		stdio: "inherit",
		shell: true,
		cwd: root,
	});

	child.on("exit", (code) => {
		cleanup();
		process.exit(code ?? 0);
	});
}
