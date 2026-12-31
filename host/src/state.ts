/** Stan symulowanego zegarka, zmieniany z GUI, CLI i scenariuszy. */
export interface BleDevice { addrType: 'public' | 'random'; addr: string; rssi: number; txpower: string; data: string }

export interface WatchState {
  battery: number;
  charging: boolean;
  brightness: number;
  brightnessMode: number;
  network: 'none' | 'bluetooth' | 'wifi' | '4g';
  /** Minimalny odstęp między żądaniami w ms. Zegarki odrzucają żądania wysyłane bez przerwy kodem -9. */
  fetchGapMs: number;
  fetchDelayMs: number;
  phone: boolean;
  heartRate: number;
  steps: number;
  onBody: boolean;
  compass: number;
  barometer: number;
  light: number;
  proximity: number;
  accelerometer: { x: number; y: number; z: number };
  gyroscope: { x: number; y: number; z: number };
  orientation: { alpha: number; beta: number; gamma: number };
  location: { latitude: number; longitude: number; altitude: number; accuracy: number };
  locationEnabled: boolean;
  /** Urządzenia, które znajduje skanowanie Bluetooth LE. */
  bleDevices: BleDevice[];
}

export const defaultState = (): WatchState => ({
  battery: 80, charging: false, brightness: 255, brightnessMode: 0,
  network: 'bluetooth', fetchGapMs: 0, fetchDelayMs: 0, phone: true,
  heartRate: 72, steps: 4200, onBody: true, compass: 0, barometer: 101325, light: 300, proximity: 5,
  accelerometer: { x: 0, y: 0, z: 9.81 }, gyroscope: { x: 0, y: 0, z: 0 }, orientation: { alpha: 0, beta: 0, gamma: 0 },
  location: { latitude: 52.2297, longitude: 21.0122, altitude: 113, accuracy: 10 }, locationEnabled: true, bleDevices: [],
});

const BLE_DEVICE: BleDevice = { addrType: 'public', addr: '00:00:00:00:00:00', rssi: -60, txpower: '0', data: '' };

/** Łączy zmianę ze stanem, pilnując nazw i typów, bo dane mogą pochodzić z sieci albo pliku. */
export function patchState<T extends object>(state: T, patch: unknown, prefix = ''): T {
  if (typeof patch !== 'object' || patch === null) throw new Error('State change must be an object');
  const out = { ...state } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(state, key)) throw new Error(`Unknown state field "${prefix}${key}"`);
    const old = out[key];
    if (Array.isArray(old)) {
      if (!Array.isArray(value)) throw new Error(`Field "${prefix}${key}" must be an array`);
      out[key] = value.map((v, i) => patchState(BLE_DEVICE, v, `${prefix}${key}[${i}].`));
    } else if (typeof old === 'object' && old !== null) out[key] = patchState(old, value, `${prefix}${key}.`);
    else if (typeof old !== typeof value || (typeof value === 'number' && !Number.isFinite(value))) {
      throw new Error(`Field "${prefix}${key}" must be a ${typeof old}`);
    } else out[key] = value;
  }
  if ('network' in out && !['none', 'bluetooth', 'wifi', '4g'].includes(out.network as string)) throw new Error('Unknown network type');
  return out as T;
}
