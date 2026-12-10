import { execFileSync } from "node:child_process";
import test from "node:test";

test("independent rpcd probe checks the running device tree", { skip: process.platform === "win32" }, () => {
	execFileSync("sh", ["tests/device-tree-rpc.sh"], { stdio: "pipe" });
});
