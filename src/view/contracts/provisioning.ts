// SPDX-License-Identifier: Apache-2.0

// Wire validators are defined in api/validators.ts; re-exported here so views
// keep their existing import paths and api/* never imports view/contracts/*.
export {
	AcsBootstrapSchema as acsBootstrap,
	ComplianceStateSchema as complianceState,
	DeviceProvisioningSchema as deviceProvisioning,
	DeviceSyncSchema as deviceSync,
	DeviceSyncSummarySchema as deviceSyncSummary,
	OperationPhaseSchema as operationPhase,
	RecoveryStateSchema as recoveryState,
	RestartReplySchema as restartReply,
	SyncItemSchema as syncItem,
	SyncItemStateSchema as syncItemState,
	SyncStatusReplySchema as syncStatus,
	TransportChannelSchema as transportChannel,
} from "../../api/generated/schemas";
export type {
	AcsBootstrap,
	ComplianceState,
	ConfigCheckReply as ConfigCheck,
	DeviceProvisioning,
	DeviceSync,
	DeviceSyncSummary,
	EnabledProvisioning,
	Lifecycle,
	RecoveryState,
	SyncItem,
	SyncItemState,
	SyncStatusReply as SyncStatus,
	TransportChannel,
} from "../../api/generated/types";
export { actionResult, configCheck } from "../../api/validators";
