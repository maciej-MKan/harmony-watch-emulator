import router from '@system.router';
import app from '@system.app';

export default {
  data: { items: [] },
  onInit() {
    this.items = ['widgets', 'sensors', 'storage', 'system'].map((page) => ({ page, name: this.$t('strings.' + page) }));
  },
  // Koronka przewija tylko ten element, który poprosił o jej zdarzenia.
  onShow() { this.$refs.menu.rotation({ focus: true }); },
  open(page) { router.replace({ uri: `pages/${page}/${page}`, params: { from: 'index' } }); },
  onSwipe(e) { if (e.direction === 'right') app.terminate(); }
};
