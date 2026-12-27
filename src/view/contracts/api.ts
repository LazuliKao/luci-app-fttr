import { getFttrClient } from "../../api/client";
import type {
	CalibrationApplied,
	CalibrationInfo,
	CalibrationMode,
	CalibrationSaved,
	FpgaDiagnosticRequest,
	FpgaFirmwareReply,
	FpgaFirmwareSource,
	NpuSetReply,
	NpuSetRequest,
	OpticalReply,
	OpticalSettings,
	PlatformInfoReply,
	SyncAction,
	TemperatureCompensationReply,
} from "../../api/generated/types";
import { waitForJob } from "../../api/jobs";
import { applyCalibrationResult, applyFpgaFirmwareResult } from "../../api/validators";
import { checked } from "./common";
import { type NpuStatus, networkDevices } from "./status";

export type { CalibrationInfo, OpticalReply, PlatformInfoReply, SyncAction } from "../../api/generated/types";
export { applyCalibrationResult, calibrationInfo, npuReply, saveCalibrationResult } from "../../api/validators";
export type NpuReply = NpuSetReply;
export type SaveCalibrationResult = CalibrationSaved;
export type ApplyCalibrationResult = CalibrationApplied;
export type ApplyFpgaFirmwareResult = Awaited<ReturnType<typeof applyFpgaFirmware>>;

export const getStatus = async () => getFttrClient().getStatus();
export const getPlatformInfo = async (): Promise<PlatformInfoReply> => getFttrClient().getPlatformInfo();
export const getFpgaDiagnostic = async (request: FpgaDiagnosticRequest) =>
	(await getFttrClient().fpgaDiagnostic(request)).snapshot;
export const getFpgaFirmware = async (): Promise<FpgaFirmwareReply> => getFttrClient().getFpgaFirmware();
export const selectFpgaFirmware = async (source: FpgaFirmwareSource): Promise<FpgaFirmwareReply> =>
	getFttrClient().selectFpgaFirmware({ source });
export const applyFpgaFirmware = async () =>
	applyFpgaFirmwareResult.parse(
		await waitForJob(await getFttrClient().applyFpgaFirmware(), (value) => {
			// A valid business failure payload still needs to reach the UI cleanly.
			const result = applyFpgaFirmwareResult.safeParse(value);
			return result.success ? result.data : checked(value);
		}),
	);
export const getSync = async () => getFttrClient().getSync();
export const checkConfig = async () => getFttrClient().configCheck();
export const reloadConfig = async () => getFttrClient().configReload();
export const restartService = async () => getFttrClient().restartService();
// Declared once, lazily: importing this module must not require the LuCI global.
let getNetworkDevicesRaw: (() => Promise<unknown>) | undefined;
export const getNetworkDevices = async () => {
	getNetworkDevicesRaw ??= L.rpc.declare<unknown>({
		object: "luci-rpc",
		method: "getNetworkDevices",
		expect: { "": {} },
		reject: true,
	});
	return networkDevices.parse(checked(await getNetworkDevicesRaw()));
};
export const getOpticalStatus = async (): Promise<OpticalReply> => getFttrClient().opticalStatus();
export const setOptical = async (settings: OpticalSettings): Promise<OpticalReply> =>
	getFttrClient().opticalSet(settings);
export const getNpuStatus = async (): Promise<NpuStatus> => getFttrClient().npuStatus();
export const setNpu = async (request: NpuSetRequest): Promise<NpuReply> => getFttrClient().npuSet(request);
export const sync = async (action: SyncAction, target: string) => getFttrClient().sync({ action, target });
export const getCalibrationDetails = async () => getFttrClient().getCalibration();
export const getTemperatureCompensation = async (): Promise<TemperatureCompensationReply> =>
	getFttrClient().getTemperatureCompensation();
function hmCalibration(info: Awaited<ReturnType<typeof getCalibrationDetails>>): CalibrationInfo {
	if ("factory_table" in info) throw new Error(_("This calibration profile requires the factory-table page."));
	return info;
}
export const getCalibration = async (): Promise<CalibrationInfo> => hmCalibration(await getCalibrationDetails());
export const selectCalibration = async (source: CalibrationMode): Promise<CalibrationInfo> =>
	hmCalibration(await getFttrClient().selectCalibration({ source }));
export const saveCalibration = async (data: string): Promise<SaveCalibrationResult> =>
	getFttrClient().saveCalibration({ data });
export const uploadSmartlinkCert = async (kind: "leaf" | "ca" | "key", dataBase64: string) =>
	getFttrClient().uploadSmartlinkCert({ kind, data_base64: dataBase64 });
export const applyCalibration = async (): Promise<ApplyCalibrationResult> =>
	applyCalibrationResult.parse(
		await waitForJob(await getFttrClient().applyCalibration(), (value) => {
			// A valid calibration warning is a business result, not a job failure.
			const result = applyCalibrationResult.safeParse(value);
			return result.success ? result.data : checked(value);
		}),
	);
