import prompt from '@system.prompt';
import device from '@system.device';
import vibrator from '@system.vibrator';
import router from '@system.router';

const PHONE = 'io.github.hwemu.phone';

export default {
  data: { info: '-', message: 'No messages' },
  onInit() {
    device.getInfo({ success: (d) => { this.info = `${d.windowWidth}x${d.windowHeight} ${d.screenShape} ${d.language}`; } });
    FeatureAbility.subscribeMsg({ success: (m) => { this.message = 'Got ' + m.message; } });
  },
  onDestroy() { FeatureAbility.unsubscribeMsg(); },
  toast() {
    prompt.showToast({ message: 'Toast works', duration: 2000 });
    vibrator.vibrate({ mode: 'short' });
  },
  dialog() {
    prompt.showDialog({
      title: 'Question', message: 'Continue?', buttons: [{ text: 'Yes', color: '#4fd18b' }, { text: 'No', color: '#ff5470' }],
      success: (r) => { this.message = 'Chosen ' + r.index; }, cancel: () => { this.message = 'Cancelled'; }
    });
  },
  phone() {
    FeatureAbility.sendMsg({
      deviceId: 'remote', bundleName: PHONE, abilityName: '', message: 'ping',
      success: () => { this.message = 'Sent'; }, fail: (data, code) => { this.message = 'Send failed ' + code; }
    });
  },
  fail() { throw new Error('demo error'); },
  home() { router.replace({ uri: 'pages/index/index' }); }
};
