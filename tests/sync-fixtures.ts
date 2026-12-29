// SPDX-License-Identifier: Apache-2.0
import type { DeviceProvisioning, DeviceSync, TransportChannel } from "../src/api/generated/types";

type EnabledProvisioning = Extract<DeviceProvisioning, { status: "enabled" }>;
type CwmpChannel = Extract<TransportChannel, { kind: "cwmp" }>;
type MqttChannel = Extract<TransportChannel, { kind: "mqtt" }>;

export function enabledProvisioning(overrides: Partial<EnabledProvisioning> = {}): EnabledProvisioning {
	return {
		status: "enabled",
		transport: "mqtt",
		desired_revision: "revision_a",
		compliance: { state: "never_synced", stale_revision: false, affected_items: [] },
		readiness: { can_plan: true, can_apply: true, write_admission: "approved", blockers: [] },
		execution: {},
		domains: [],
		items: [],
		wlan_modes: [],
		backend: { kind: "command", effect_uncertain: false, native_ownership: {} },
		...overrides,
	};
}

export function syncDevice(overrides: Partial<DeviceSync> = {}): DeviceSync {
	return {
		device: "onu_a",
		name: null,
		optical_sn: "TEST00000001",
		adapters: { omci: "generic", bootstrap: "none", provisioning: "none" },
		link: {
			optical_online: true,
			onu_id: 1,
			interface: "fttr1",
			omci_auth: {
				mode: "disabled",
				source: "device",
				state: "pending",
				backend: null,
				reason: "not_started",
				reported_loid: null,
				reported_password: null,
			},
		},
		channels: [],
		provisioning: { status: "disabled", reason: "No provisioning adapter configured" },
		...overrides,
	};
}

export function cwmpChannel(overrides: Partial<CwmpChannel> = {}): CwmpChannel {
	return {
		kind: "cwmp",
		roles: ["bootstrap"],
		state: "waiting_inform",
		ready: false,
		cwmp_id: "TEST-ONU",
		last_inform: null,
		age_seconds: null,
		...overrides,
	};
}

export function mqttChannel(overrides: Partial<MqttChannel> = {}): MqttChannel {
	return { kind: "mqtt", roles: ["provisioning"], state: "online", ready: true, ...overrides };
}
