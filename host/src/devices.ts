export interface DeviceProfile {
  id: string;
  name: string;
  width: number;
  height: number;
  shape: 'rect' | 'circle';
  /** Piksele na cal, używane tylko w @system.device. */
  ppi: number;
  /** Promień zaokrąglenia rogów szkła w pikselach ekranu. */
  corner: number;
  crown: boolean;
  /** Odpowiedzi @system.device zmierzone na prawdziwym zegarku. Bez nich emulator zgaduje. */
  info?: { product: string; model: string; brand: string; region: string; apiVersion: number; screenDensity: number };
}

const round = (id: string, name: string, size: number, ppi: number, crown = true): DeviceProfile =>
  ({ id, name, width: size, height: size, shape: 'circle', ppi, corner: size / 2, crown });
const rect = (id: string, name: string, width: number, height: number, ppi: number, corner: number, crown: boolean): DeviceProfile =>
  ({ id, name, width, height, shape: 'rect', ppi, corner, crown });

export const DEVICES: DeviceProfile[] = [
  { ...rect('fit3', 'Watch Fit 3', 408, 480, 347, 92, true),
    info: { product: 'SLO', model: 'SLO', brand: '****', region: 'europe', apiVersion: 11, screenDensity: 195 } },
  rect('fit4', 'Watch Fit 4', 408, 480, 347, 92, true),
  rect('fit4-pro', 'Watch Fit 4 Pro', 408, 480, 347, 92, true),
  rect('fit2', 'Watch Fit 2', 336, 480, 336, 72, false),
  rect('d', 'Watch D', 280, 456, 326, 60, false),
  round('gt5-46', 'Watch GT 5 46 mm', 466, 326),
  round('gt5-41', 'Watch GT 5 41 mm', 466, 352),
  round('gt4-46', 'Watch GT 4 46 mm', 466, 326),
  round('gt4-41', 'Watch GT 4 41 mm', 466, 352),
  round('gt3-46', 'Watch GT 3 46 mm', 466, 326),
  round('gt2-46', 'Watch GT 2 46 mm', 454, 326, false),
  round('gt2-42', 'Watch GT 2 42 mm', 390, 326, false),
];

export function findDevice(id: string): DeviceProfile {
  const custom = /^(\d+)x(\d+)(?:-(round))?$/.exec(id);
  if (custom) {
    const width = Number(custom[1]), height = Number(custom[2]);
    if (width < 64 || height < 64 || width > 1024 || height > 1024) throw new Error(`Screen size out of range: ${id}`);
    return { id, name: `Custom ${width}×${height}`, width, height, shape: custom[3] ? 'circle' : 'rect', ppi: 326,
      corner: custom[3] ? width / 2 : 40, crown: true };
  }
  const device = DEVICES.find((d) => d.id === id);
  if (!device) throw new Error(`Unknown device "${id}". Available: ${DEVICES.map((d) => d.id).join(', ')} or WxH[-round]`);
  return device;
}
