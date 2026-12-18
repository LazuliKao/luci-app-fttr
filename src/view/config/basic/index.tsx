// SPDX-License-Identifier: Apache-2.0

import type { PlatformInfoReply } from "../../contracts/api";
import type { Capabilities } from "../../contracts/capabilities";
import type { FttrStatus } from "../../contracts/status";
import { addBasicSection } from "./basic";
import { addListeners } from "./listeners";
import { addManagement } from "./management";
import { addRedirect } from "./redirect";

export function addBasic(
	section: LuCI.form.AbstractSection,
	_tab: string,
	platform: PlatformInfoReply,
	capabilities?: Capabilities,
	status?: Pick<FttrStatus, "downstream" | "npu">,
): void {
	section.tab("basic", _("Basic"));
	section.tab("management", _("Management network"));
	section.tab("services", _("ACS & Protocols"));
	section.tab("redirect", _("Redirect & Hijack"));

	addBasicSection(section, platform, status);
	addListeners(section, capabilities);
	addManagement(section);
	addRedirect(section, capabilities);
}
