// SPDX-License-Identifier: Apache-2.0

import type { HlTarget, SubGatewayDevice as SubGatewayDeviceWire } from "../../api/generated/types";

export { HlCommandResultSchema as commandResult } from "../../api/generated/schemas";
export { accountReply, deviceList, execReply, reportReply } from "../../api/validators";
export type Target = Extract<HlTarget, { optical_sn: string }>;
export type SourceTarget = Extract<HlTarget, { mqtt_mac: string }>;
export type {
	HlDevice as DeviceMeta,
	SubGatewayAdapter,
	SubGatewayAdvancedStatus,
	SubGatewayCapabilityField,
	SubGatewayDeviceInfo,
	SubGatewayEthernetPort,
	SubGatewayProtocolCapability,
	SubGatewaySmartLinkSnapshot,
	SubGatewayUdmTelemetry,
	SubGatewayWlanSlot,
} from "../../api/generated/types";
export type SubGatewayDevice = SubGatewayDeviceWire;
