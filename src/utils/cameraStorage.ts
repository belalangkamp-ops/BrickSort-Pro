export const LS_CAMERA_PREFS_KEY = 'bricksort_pro_v1_camera_prefs';
export const LS_CALIBRATED_BG_KEY = 'bricksort_pro_v1_calibrated_bg';

export interface CameraPreferences {
  selectedDeviceId: string;
  selectedDeviceLabel: string;
  preferEnvironment: boolean;
}

export const DEFAULT_CAMERA_PREFERENCES: CameraPreferences = {
  selectedDeviceId: '',
  selectedDeviceLabel: '',
  preferEnvironment: true,
};

export interface CameraDeviceLike {
  deviceId: string;
  label: string;
}

function getSafeStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadCameraPreferences(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): CameraPreferences {
  const ls = getSafeStorage(storage);
  if (!ls) return { ...DEFAULT_CAMERA_PREFERENCES };
  try {
    const raw = ls.getItem(LS_CAMERA_PREFS_KEY);
    if (!raw) return { ...DEFAULT_CAMERA_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<CameraPreferences> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_CAMERA_PREFERENCES };
    }
    return {
      selectedDeviceId:
        typeof parsed.selectedDeviceId === 'string'
          ? parsed.selectedDeviceId
          : '',
      selectedDeviceLabel:
        typeof parsed.selectedDeviceLabel === 'string'
          ? parsed.selectedDeviceLabel
          : '',
      preferEnvironment:
        typeof parsed.preferEnvironment === 'boolean'
          ? parsed.preferEnvironment
          : true,
    };
  } catch {
    return { ...DEFAULT_CAMERA_PREFERENCES };
  }
}

export function saveCameraPreferences(
  prefs: CameraPreferences,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): void {
  const ls = getSafeStorage(storage);
  if (!ls) return;
  try {
    ls.setItem(
      LS_CAMERA_PREFS_KEY,
      JSON.stringify({
        selectedDeviceId: prefs.selectedDeviceId,
        selectedDeviceLabel: prefs.selectedDeviceLabel,
        preferEnvironment: Boolean(prefs.preferEnvironment),
      })
    );
  } catch {
    // Ignore quota or storage restrictions gracefully
  }
}

export function loadCalibratedTableBackground(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): string | null {
  const ls = getSafeStorage(storage);
  if (!ls) return null;
  try {
    const raw = ls.getItem(LS_CALIBRATED_BG_KEY);
    if (!raw || !raw.startsWith('data:image/')) return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveCalibratedTableBackground(
  dataUrl: string | null,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
): void {
  const ls = getSafeStorage(storage);
  if (!ls) return;
  try {
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      ls.removeItem(LS_CALIBRATED_BG_KEY);
      return;
    }
    ls.setItem(LS_CALIBRATED_BG_KEY, dataUrl);
  } catch {
    // Ignore quota or storage restrictions gracefully
  }
}

/**
 * Resolves which camera deviceId to keep active after enumerating media devices.
 * Preserves saved camera preferences before browser permissions expose real device IDs/labels,
 * matches by deviceId first, then by exact label, and only falls back to the first device
 * when no preference is saved or the saved device is genuinely missing after permissions.
 */
export function resolvePreferredCameraDeviceId(params: {
  savedDeviceId: string;
  savedDeviceLabel: string;
  devices: CameraDeviceLike[];
}): { deviceId: string; matchedSaved: boolean; hasPermissions: boolean } {
  const { savedDeviceId, savedDeviceLabel, devices } = params;
  const nonEmptyDevices = devices.filter((d) => Boolean(d.deviceId));
  const hasPermissions = devices.some((d) => Boolean(d.label));

  if (nonEmptyDevices.length === 0) {
    return {
      deviceId: savedDeviceId,
      matchedSaved: false,
      hasPermissions,
    };
  }

  if (savedDeviceId) {
    const byId = nonEmptyDevices.find((d) => d.deviceId === savedDeviceId);
    if (byId) {
      return { deviceId: byId.deviceId, matchedSaved: true, hasPermissions };
    }
  }

  if (savedDeviceLabel) {
    const byLabel = nonEmptyDevices.find(
      (d) => d.label && d.label === savedDeviceLabel
    );
    if (byLabel) {
      return {
        deviceId: byLabel.deviceId,
        matchedSaved: true,
        hasPermissions,
      };
    }
  }

  // Before permission is granted, keep the stored ID so startCamera can still use it
  if ((savedDeviceId || savedDeviceLabel) && !hasPermissions) {
    return {
      deviceId: savedDeviceId,
      matchedSaved: false,
      hasPermissions,
    };
  }

  return {
    deviceId: nonEmptyDevices[0].deviceId,
    matchedSaved: false,
    hasPermissions,
  };
}
