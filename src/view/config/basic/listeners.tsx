// SPDX-License-Identifier: Apache-2.0

import { uciDefaults } from "../../../api/generated/uci-defaults";
import { uploadSmartlinkCert } from "../../contracts/api";
import type { Capabilities } from "../../contracts/capabilities";
import { configData } from "../draft";
import { field, omitRuntimeDefault } from "../form";
import { settingsSection } from "../settings";

export function addListeners(section: LuCI.form.AbstractSection, capabilities?: Capabilities): void {
	const data = configData(section.map);

	const { section: a } = settingsSection(section, "services", "acs", _("ACS listener"));
	let option: LuCI.form.Value = field(a, L.form.Flag, "enabled", _("Enable ACS"));
	omitRuntimeDefault(option, uciDefaults.acs.enabled);
	option.rmempty = false;
	option = field(a, L.form.Value, "port", _("Listen port"), "port");
	omitRuntimeDefault(option, uciDefaults.acs.port);
	option.rmempty = false;
	option = field(a, L.form.Value, "path", _("CWMP path"));
	omitRuntimeDefault(option, uciDefaults.acs.path);
	option.rmempty = false;
	option.validate = (_id, value) =>
		typeof value === "string" && value.startsWith("/") ? true : _("The path must start with '/'.");
	option = field(a, L.form.Value, "username", _("HTTP Basic username"));
	option.optional = true;
	option.rmempty = true;
	option = field(a, L.form.Value, "password", _("HTTP Basic password"));
	option.password = true;
	option.optional = true;
	option.rmempty = true;

	if (capabilities?.features.smartlink ?? true) {
		const { section: smartlink } = settingsSection(section, "services", "smartlink", _("SmartLink (HWTC)"));
		const slEnabled = field(smartlink, L.form.Flag, "enabled", _("Enable SmartLink listener"));
		omitRuntimeDefault(slEnabled, uciDefaults.smartlink.enabled);
		slEnabled.rmempty = false;
		slEnabled.description = _(
			"Off by default. Enables UDP 38000 discovery and TCP 38445 mutual-TLS provisioning for compatible HWTC sub-gateways.",
		);

		const slInterface = field(smartlink, L.form.Value, "interface", _("Discovery interface"));
		omitRuntimeDefault(slInterface, uciDefaults.smartlink.interface);
		slInterface.placeholder = uciDefaults.smartlink.interface;
		slInterface.depends("enabled", "1");
		slInterface.validate = (_id, value) =>
			!value ||
			(typeof value === "string" && /^[a-zA-Z0-9_.-]{1,15}$/.test(value) && ![".", ".."].includes(value))
				? true
				: _("Enter a valid Linux interface name (up to 15 characters).");

		const slLocalIp = field(smartlink, L.form.Value, "local_ip", _("Controller IPv4 (optional)"));
		slLocalIp.optional = true;
		slLocalIp.rmempty = true;
		slLocalIp.datatype = "ip4addr";
		slLocalIp.depends("enabled", "1");
		slLocalIp.description = _(
			"Optional unicast IPv4 advertised in SmartLink discovery responses; auto-detected from the interface if omitted.",
		);

		const slLocalMac = field(smartlink, L.form.Value, "local_mac", _("Controller MAC (optional)"));
		slLocalMac.optional = true;
		slLocalMac.rmempty = true;
		slLocalMac.datatype = "macaddr";
		slLocalMac.depends("enabled", "1");

		const validateDerPath = (_id: string, value: unknown): true | string => {
			const text = typeof value === "string" ? value.trim() : "";
			if (!text) return true;
			if (!text.startsWith("/") || text.split("/").includes("..") || /\s/.test(text)) {
				return _("Enter an absolute file path without '..' or whitespace.");
			}
			return true;
		};

		const slCertDer = field(smartlink, L.form.Value, "cert_der", _("Server leaf certificate (DER)"));
		omitRuntimeDefault(slCertDer, uciDefaults.smartlink.cert_der);
		slCertDer.placeholder = uciDefaults.smartlink.cert_der;
		slCertDer.depends("enabled", "1");
		slCertDer.validate = validateDerPath;

		const slCaDer = field(smartlink, L.form.Value, "ca_der", _("Client trust CA certificate (DER)"));
		omitRuntimeDefault(slCaDer, uciDefaults.smartlink.ca_der);
		slCaDer.placeholder = uciDefaults.smartlink.ca_der;
		slCaDer.depends("enabled", "1");
		slCaDer.validate = validateDerPath;

		const slKeyDer = field(smartlink, L.form.Value, "key_der", _("Server private key (DER)"));
		omitRuntimeDefault(slKeyDer, uciDefaults.smartlink.key_der);
		slKeyDer.placeholder = uciDefaults.smartlink.key_der;
		slKeyDer.depends("enabled", "1");
		slKeyDer.validate = validateDerPath;

		const slAllowExpired = field(
			smartlink,
			L.form.Flag,
			"allow_expired_certs",
			_("Allow expired client certificates (diagnostic)"),
		);
		omitRuntimeDefault(slAllowExpired, uciDefaults.smartlink.allow_expired_certs);
		slAllowExpired.rmempty = false;
		slAllowExpired.depends("enabled", "1");
		slAllowExpired.description = _(
			"Diagnostic compatibility option for legacy factory HiLink certificates whose validity window has expired; chain and signature checks remain enforced.",
		);

		const slUpload = field(smartlink, L.form.DummyValue, "_smartlink_upload", _("Drag & drop certificates"));
		slUpload.depends("enabled", "1");
		slUpload.description = _(
			"Drop or select .der or .pem files (PEM chains and PKCS#1/PKCS#8 keys are converted to DER automatically, with 0600 permissions applied to key.der).",
		);
		slUpload.renderWidget = (id) => {
			const toBase64 = (buf: ArrayBuffer): string => {
				const bytes = new Uint8Array(buf);
				let bin = "";
				for (let i = 0; i < bytes.length; i += 0x8000) {
					bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
				}
				return btoa(bin);
			};
			const slots: Array<{
				kind: "leaf" | "ca" | "key";
				option: "cert_der" | "ca_der" | "key_der";
				label: string;
				hint: string;
			}> = [
				{ kind: "leaf", option: "cert_der", label: _("Leaf cert"), hint: ".der / .pem" },
				{ kind: "ca", option: "ca_der", label: _("Client trust CA"), hint: ".der / .pem" },
				{ kind: "key", option: "key_der", label: _("Private key"), hint: ".der / .pem" },
			];
			const statusLine = (<div style="margin-top:6px;font-size:85%;color:var(--fttr-muted)" />) as HTMLElement;
			const gridWrap = (
				<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px" />
			) as HTMLElement;

			for (const slot of slots) {
				const input = (
					<input type="file" accept=".der,.crt,.cer,.pem,.key" style="display:none" />
				) as HTMLInputElement;
				const badge = (<div style="font-size:80%;opacity:0.75;margin-top:2px">{slot.hint}</div>) as HTMLElement;
				const box = (
					<div
						style="border:1.5px dashed var(--fttr-border,currentColor);border-radius:6px;padding:10px 12px;text-align:center;cursor:pointer;transition:opacity 0.15s"
						title={_("Click or drag file here")}
					>
						<div style="font-weight:600;font-size:90%">{slot.label}</div>
						{badge}
					</div>
				) as HTMLElement;

				const uploadFile = async (file: File) => {
					if (!L.hasViewPermission()) return;
					if (file.size > 48 * 1024) {
						statusLine.style.color = "var(--fttr-danger, #c62828)";
						statusLine.textContent = _("%s: file exceeds 48 KiB limit.").format(slot.label);
						return;
					}
					badge.textContent = _("Uploading…");
					try {
						const b64 = toBase64(await file.arrayBuffer());
						const reply = await uploadSmartlinkCert(slot.kind, b64);
						if ("error" in reply) {
							badge.textContent = slot.hint;
							statusLine.style.color = "var(--fttr-danger, #c62828)";
							statusLine.textContent = `${slot.label}: ${reply.error}`;
							return;
						}
						badge.textContent = `✓ ${reply.bytes} B`;
						statusLine.style.color = "var(--fttr-success, #2e7d32)";
						statusLine.textContent = _("%s installed to %s").format(slot.label, reply.path);
						if (!data.get("fttr", "smartlink")) data.add("fttr", "smartlink", "smartlink");
						data.set("fttr", "smartlink", slot.option, reply.path);
						const opt = smartlink.getOption(slot.option);
						const ui = opt?.getUIElement(id);
						if (ui) {
							ui.setValue(reply.path);
							opt?.triggerValidation(id);
						}
					} catch (err) {
						badge.textContent = slot.hint;
						statusLine.style.color = "var(--fttr-danger, #c62828)";
						statusLine.textContent = `${slot.label}: ${String(err)}`;
					}
				};

				box.addEventListener("click", () => input.click());
				box.addEventListener("dragover", (e) => {
					e.preventDefault();
					box.style.opacity = "0.7";
				});
				box.addEventListener("dragleave", () => {
					box.style.opacity = "1";
				});
				box.addEventListener("drop", (e) => {
					e.preventDefault();
					box.style.opacity = "1";
					const file = e.dataTransfer?.files.item(0);
					if (file) void uploadFile(file);
				});
				input.addEventListener("change", () => {
					const file = input.files?.item(0);
					if (file) void uploadFile(file);
					input.value = "";
				});
				gridWrap.appendChild(box);
				gridWrap.appendChild(input);
			}

			return (
				<div>
					{gridWrap}
					{statusLine}
				</div>
			) as HTMLElement;
		};
	}
}
