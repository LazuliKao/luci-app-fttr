// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const menuPath = path.join(root, "package/luci-app-fttr/root/usr/share/luci/menu.d/luci-app-fttr.json");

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

export function menuUploadTarget(localDistPaths, remotePaths, menuFile) {
	const localMenuDir = path.resolve(path.dirname(menuFile));
	const index = localDistPaths.findIndex((localPath) => path.resolve(localPath) === localMenuDir);
	if (index === -1 || !remotePaths[index]) {
		throw new Error(
			"LOCAL_DIST_PATH and SSH_REMOTE_PATH must include package/luci-app-fttr/root/usr/share/luci/menu.d",
		);
	}
	const remoteDir = remotePaths[index].replace(/\/+$/, "");
	return {
		remotePath: `${remoteDir}/${path.basename(menuFile)}`,
		localDistPaths: localDistPaths.filter((_, current) => current !== index),
		remotePaths: remotePaths.filter((_, current) => current !== index),
	};
}

function isTopLevelMenu() {
	return ["true", "1", "yes", "y"].includes(
		String(process.env.LUCI_APP_FTTR_TOP_LEVEL_MENU || "").toLowerCase().trim(),
	);
}

async function uploadMenu(config, target) {
	const { SshUploader } = await import("@lazulikao/luci-types/dev");
	const content = transformMenuContent(fs.readFileSync(menuPath, "utf8"), isTopLevelMenu());
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fttr-menu-"));
	const tempFile = path.join(tempDir, path.basename(menuPath));
	const uploader = new SshUploader(config);
	try {
		fs.writeFileSync(tempFile, content, "utf8");
		await uploader.uploadWithRetry(tempFile, target.remotePath);
	} finally {
		uploader.close();
		fs.rmSync(tempDir, { recursive: true, force: true });
	}
	if (isTopLevelMenu()) {
		console.log("[dev:remote] Uploaded promoted menu layout (/admin/fttr).");
	} else {
		console.log("[dev:remote] Uploaded default network menu layout (/admin/network/fttr).");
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

async function main() {
	const { loadDevRemoteConfig, devRemote } = await import("@lazulikao/luci-types/dev");
	const config = loadDevRemoteConfig(root);
	const target = menuUploadTarget(config.localDistPaths, config.remotePaths, menuPath);
	await uploadMenu(config, target);
	tryRefreshRemoteCache();
	await devRemote({
		...config,
		localDistPaths: target.localDistPaths,
		remotePaths: target.remotePaths,
	});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error("❌ Fatal error:", error);
		process.exit(1);
	});
}
