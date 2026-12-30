import sensor from '@system.sensor';
import battery from '@system.battery';
import geolocation from '@system.geolocation';
import network from '@system.network';
import router from '@system.router';
import { fixed } from '../../common/format.js';

export default {
  data: { heart: '-', steps: '-', battery: '-', accel: '-', compass: '-', net: '-', place: '-' },
  onInit() {
    sensor.subscribeHeartRate({ success: (r) => { this.heart = r.heartRate; } });
    sensor.subscribeStepCounter({ success: (r) => { this.steps = r.steps; } });
    sensor.subscribeAccelerometer({ interval: 'ui', success: (r) => { this.accel = fixed(r.z, 2); } });
    sensor.subscribeCompass({ success: (r) => { this.compass = Math.round(r.direction); } });
    network.subscribe({ success: (r) => { this.net = r.type; } });
    battery.getStatus({ success: (r) => { this.battery = Math.round(r.level * 100); } });
    geolocation.getLocation({
      success: (r) => { this.place = `${fixed(r.latitude, 2)}, ${fixed(r.longitude, 2)}`; },
      fail: (data, code) => { this.place = `GPS ${code}`; }
    });
  },
  onDestroy() {
    sensor.unsubscribeHeartRate();
    sensor.unsubscribeStepCounter();
    sensor.unsubscribeAccelerometer();
    sensor.unsubscribeCompass();
    network.unsubscribe();
  },
  home() { router.replace({ uri: 'pages/index/index' }); }
};
