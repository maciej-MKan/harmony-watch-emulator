import router from '@system.router';
import Counter from '../../common/format.js';

const counter = new Counter();

export default {
  data: { count: 'Count: 0', on: false, level: 40, range: ['One', 'Two', 'Three'], picked: 'Two' },
  add() { this.count = counter.next(); },
  toggle(e) { this.on = e.checked; },
  slide(e) { this.level = e.progress; },
  pick(e) { this.picked = e.newValue; },
  changed(e) { if (e.index === 2) this.draw(); },
  draw() {
    const ctx = this.$refs.canvas.getContext('2d');
    ctx.fillStyle = '#4fd18b';
    ctx.fillRect(0, 60, 60, 60);
    ctx.strokeStyle = '#ffb454';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(140, 60, 40, 0, 6.28);
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(70, 10); ctx.lineTo(190, 10); ctx.stroke();
    ctx.beginPath(); ctx.arc(30, 30, 20, 0, 3); ctx.stroke();
  },
  home() { router.replace({ uri: 'pages/index/index' }); }
};
