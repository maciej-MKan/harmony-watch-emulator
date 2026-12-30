import storage from '@system.storage';
import file from '@system.file';
import router from '@system.router';

const NOTE = 'internal://app/notes/note.txt';
const DATA = 'internal://app/data.bin';

export default {
  data: { starts: 0, file: '-', bytes: '-', missing: '-', limit: '-' },
  onInit() {
    storage.get({
      key: 'starts', default: '0',
      success: (value) => {
        this.starts = Number(value) + 1;
        storage.set({ key: 'starts', value: String(this.starts) });
      }
    });
    file.writeText({
      uri: NOTE, text: 'Zażółć gęślą jaźń',
      success: () => file.readText({ uri: NOTE, success: (r) => { this.file = r.text; } })
    });
    file.writeArrayBuffer({
      uri: DATA, buffer: new Uint8Array([1, 0, 255]),
      success: () => file.readArrayBuffer({ uri: DATA, success: (r) => { this.bytes = 'Bytes ' + Array.prototype.join.call(r.buffer, ' '); } })
    });
    file.readText({ uri: 'internal://app/none', fail: (data, code) => { this.missing = 'Missing ' + code; } });
    storage.set({ key: 'big', value: new Array(130).join('x'), fail: (data, code) => { this.limit = 'Too long ' + code; } });
  },
  home() { router.replace({ uri: 'pages/index/index' }); }
};
