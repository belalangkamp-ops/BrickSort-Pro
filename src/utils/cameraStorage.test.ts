import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CAMERA_PREFERENCES,
  loadCalibratedTableBackground,
  loadCameraPreferences,
  resolvePreferredCameraDeviceId,
  saveCalibratedTableBackground,
  saveCameraPreferences,
} from './cameraStorage';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

test('camera preferences save, load, and handle corrupt data safely', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(loadCameraPreferences(storage), DEFAULT_CAMERA_PREFERENCES);

  saveCameraPreferences(
    {
      selectedDeviceId: 'usb-cam-2',
      selectedDeviceLabel: 'Logitech Brio',
      preferEnvironment: false,
    },
    storage
  );
  assert.deepEqual(loadCameraPreferences(storage), {
    selectedDeviceId: 'usb-cam-2',
    selectedDeviceLabel: 'Logitech Brio',
    preferEnvironment: false,
  });

  storage.setItem('bricksort_pro_v1_camera_prefs', '{broken');
  assert.deepEqual(loadCameraPreferences(storage), DEFAULT_CAMERA_PREFERENCES);
});

test('calibrated table background data URL saves, validates, and clears properly', () => {
  const storage = createMemoryStorage();
  assert.equal(loadCalibratedTableBackground(storage), null);

  const valid = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  saveCalibratedTableBackground(valid, storage);
  assert.equal(loadCalibratedTableBackground(storage), valid);

  // Invalid strings are ignored / clear storage
  saveCalibratedTableBackground('not-a-data-url', storage);
  assert.equal(loadCalibratedTableBackground(storage), null);
});

test('resolvePreferredCameraDeviceId preserves saved camera across reloads and falls back safely', () => {
  // Exact deviceId match
  assert.deepEqual(
    resolvePreferredCameraDeviceId({
      savedDeviceId: 'cam-2',
      savedDeviceLabel: 'Overhead Cam',
      devices: [
        { deviceId: 'cam-1', label: 'Built-in' },
        { deviceId: 'cam-2', label: 'Overhead Cam' },
      ],
    }),
    { deviceId: 'cam-2', matchedSaved: true, hasPermissions: true }
  );

  // Exact label match when deviceId changed
  assert.deepEqual(
    resolvePreferredCameraDeviceId({
      savedDeviceId: 'old-id',
      savedDeviceLabel: 'Overhead Cam',
      devices: [
        { deviceId: 'cam-1', label: 'Built-in' },
        { deviceId: 'new-id', label: 'Overhead Cam' },
      ],
    }),
    { deviceId: 'new-id', matchedSaved: true, hasPermissions: true }
  );

  // Before permission (empty labels): do NOT wipe saved preference
  assert.deepEqual(
    resolvePreferredCameraDeviceId({
      savedDeviceId: 'cam-2',
      savedDeviceLabel: 'Overhead Cam',
      devices: [
        { deviceId: 'temp-1', label: '' },
        { deviceId: 'temp-2', label: '' },
      ],
    }),
    { deviceId: 'cam-2', matchedSaved: false, hasPermissions: false }
  );

  // After permission, saved camera genuinely unplugged -> fall back to first device
  assert.deepEqual(
    resolvePreferredCameraDeviceId({
      savedDeviceId: 'unplugged-id',
      savedDeviceLabel: 'Old Cam',
      devices: [{ deviceId: 'cam-1', label: 'Built-in' }],
    }),
    { deviceId: 'cam-1', matchedSaved: false, hasPermissions: true }
  );
});
