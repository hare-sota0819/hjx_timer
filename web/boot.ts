import { createBridge } from './bridge';
import '../src/phone.css';
import '../src/phone-day.css';
import '../src/phone-sheets.css';
import '../src/phone-lists.css';
import '../src/phone-fields.css';
import '../src/phone-welcome.css';

const { api, storage } = createBridge({
  seed: new URLSearchParams(location.search).get('seed') || '',
});
window.focusdesk = api;
// Where the workspace is kept: opfs, indexeddb, memory, or failed.
const root = document.documentElement;
storage.then(
  (kind) => (root.dataset.storage = kind),
  () => (root.dataset.storage = 'failed'),
);
// The app reads window.focusdesk as its files load, so it may load only now.
void import('../src/main');
void import('../src/phone').then(({ installLongPress }) => installLongPress());
// Keeps the app's files for opening without a network. Only where it is served for real.
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  void navigator.serviceWorker.register(`./sw.js?v=${__APP_VERSION__}`).catch(() => {});
