// Pictures of the built web app (dist-web) at a phone's size, with the demo day in it.
// usage: npm run build:web && ELECTRON_DISABLE_SANDBOX=1 xvfb-run -a node web/tools/shots.cjs <outDir> [names|all] [light|dark|both]
//   LIST=1 prints the names. SIZE=430x932 takes another phone. Always give an absolute outDir.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const { _electron: electron } = require('@playwright/test');

const root = path.resolve(__dirname, '../..'),
  site = path.join(root, 'dist-web'),
  out = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'archive-web-shots')),
  want = (process.argv[3] || 'all').split(','),
  themes = { light: ['light'], dark: ['dark'], both: ['light', 'dark'] }[
    process.argv[4] || 'light'
  ];
const [W, H] = (process.env.SIZE || '390x844').split('x').map(Number);
// The demo day is drawn around the early afternoon, whatever the hour here.
const shift = 14 - new Date().getUTCHours();
const TZ = shift ? `Etc/GMT${shift > 0 ? '-' : '+'}${Math.abs(shift)}` : 'Etc/GMT';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
function serve() {
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = path.join(site, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(site + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
      return void response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'text/plain' });
    response.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const tab = (p, name) =>
  p
    .getByRole('navigation', { name: '화면 전환' })
    .getByRole('button', { name, exact: true })
    .click();
const pick = async (p, name = 'RLC 회로 과제') => {
  await p.locator('.pd-row', { hasText: name }).last().locator('.pd-text').click();
};
const add = async (p, item) => {
  await p.getByRole('button', { name: '추가', exact: true }).click();
  if (item) await p.getByRole('menuitem', { name: item }).click();
};
const more = async (p, item) => {
  await tab(p, '더보기');
  if (item) await p.locator('.sidebar').getByRole('button', { name: item }).first().click();
};
/** Another day, by the date field under the title. */
const turn = async (p, days) => {
  // The title opens a month; the day is a button named 12월 28일 (월).
  const to = await p.evaluate((n) => {
    const d = new Date(),
      from = d.getMonth() + d.getFullYear() * 12;
    d.setDate(d.getDate() + n);
    return {
      months: d.getMonth() + d.getFullYear() * 12 - from,
      name: `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`,
    };
  }, days);
  await p.locator('.day-jump').click();
  for (let i = 0; i < Math.abs(to.months); i++)
    await p.getByRole('button', { name: to.months > 0 ? '다음 달' : '이전 달' }).click();
  await p.locator('.cal-grid').getByRole('button', { name: to.name, exact: true }).click();
  await p.waitForTimeout(400);
};
const grab = (p) => p.locator('.sheet-grab').click();
/** Starts the demo's task from its sheet; the timer's sheet is open afterwards. */
// A finger held still on something until it lifts and, if asked, carried down by `dy`. It is not
// let go: the picture is of the carrying.
const hold = (p, selector, dy = 0) =>
  p.evaluate(
    async ([selector, dy]) => {
      const element = document.querySelector(selector),
        box = element.getBoundingClientRect();
      const x = box.x + Math.min(box.width / 2, 90),
        y = box.y + box.height / 2;
      const fire = (type, at) => {
        const touch = new Touch({ identifier: 7, target: element, clientX: x, clientY: at });
        element.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: [touch],
            changedTouches: [touch],
          }),
        );
      };
      fire('touchstart', y);
      await new Promise((done) => setTimeout(done, 520));
      for (let step = 1; dy && step <= 8; step++) {
        fire('touchmove', y + (dy * step) / 8);
        await new Promise((done) => setTimeout(done, 30));
      }
    },
    [selector, dy],
  );
const start = async (p) => {
  await pick(p);
  await p.locator('.task-focus').click();
  await p.waitForTimeout(1300);
};
/** name -> { seed: 'demo' | 'first', go(page) } */
const S = {
  today: { go: async () => {} },
  'today-scrolled': {
    go: async (p) => {
      await p.locator('.day-main').evaluate((e) => (e.scrollTop = 420));
    },
  },
  'today-running': {
    go: async (p) => {
      await start(p);
      await grab(p);
    },
  },
  'today-paused': {
    go: async (p) => {
      await start(p);
      await p.locator('.bar-play').click();
      await grab(p);
    },
  },
  'today-top': {
    go: async (p) => {
      await p.locator('.day-main').evaluate((e) => (e.scrollTop = 0));
    },
  },
  'today-end': {
    go: async (p) => {
      await p.locator('.day-main').evaluate((e) => (e.scrollTop = e.scrollHeight));
    },
  },
  // A plan held, and then carried to a later time.
  'drag-lift': { go: (p) => hold(p, '.pd-row.plan:not(.behind, .inside) .pd-text') },
  'drag-move': { go: (p) => hold(p, '.pd-row.plan:not(.behind, .inside) .pd-text', 70) },
  'drag-clash': { go: (p) => hold(p, '.pd-row.plan:not(.behind, .inside) .pd-text', 250) },
  'queue-lift': {
    go: async (p) => {
      await tab(p, '업무');
      await hold(p, '.queue .queue-row > button');
    },
  },
  'queue-move': {
    go: async (p) => {
      await tab(p, '업무');
      await hold(p, '.queue .queue-row > button', 78);
    },
  },
  busy: { seed: 'busy', go: async () => {} },
  'busy-top': {
    seed: 'busy',
    go: async (p) => {
      await p.locator('.day-main').evaluate((e) => (e.scrollTop = 0));
    },
  },
  'busy-long': {
    seed: 'busy',
    go: async (p) => {
      await p
        .locator('.pd-row', { hasText: '거다이맥스' })
        .first()
        .evaluate((e) => e.scrollIntoView({ block: 'center' }));
    },
  },
  'busy-end': {
    seed: 'busy',
    go: async (p) => {
      await p.locator('.day-main').evaluate((e) => (e.scrollTop = e.scrollHeight));
    },
  },
  empty: { seed: 'empty', go: async () => {} },
  tomorrow: { go: (p) => turn(p, 1) },
  yesterday: { go: (p) => turn(p, -1) },
  'timer-open': { go: start },
  'timer-paused': {
    go: async (p) => {
      await start(p);
      await p.locator('.bar-play').click();
    },
  },
  'timer-ready': {
    go: async (p) => {
      await pick(p);
      await grab(p);
      await p.waitForTimeout(400);
      await p.locator('.bar-open').click();
    },
  },
  picker: { go: (p) => p.locator('.bar-open').click() },
  tasks: { go: (p) => tab(p, '업무') },
  task: { go: (p) => pick(p) },
  calendar: { go: (p) => tab(p, '달력') },
  stats: { go: (p) => tab(p, '통계') },
  more: { go: (p) => more(p) },
  'all-tasks': { go: (p) => more(p, '모든 업무') },
  archive: { go: (p) => more(p, '아카이브') },
  settings: { go: (p) => more(p, '설정') },
  guide: { go: (p) => more(p, '사용 안내') },
  add: { go: (p) => add(p) },
  'task-new': { go: (p) => add(p, '새 업무') },
  'plan-new': { go: (p) => add(p, '시간 계획') },
  'record-new': { go: (p) => add(p, '집중 기록 추가') },
  jump: { go: (p) => p.locator('.day-jump').click() },
  'pick-date': {
    go: async (p) => {
      await add(p, '새 업무');
      await p.getByRole('button', { name: '마감일' }).click();
    },
  },
  'pick-project': {
    go: async (p) => {
      await add(p, '새 업무');
      await p.getByRole('button', { name: '프로젝트' }).click();
    },
  },
  'pick-task': {
    go: async (p) => {
      await add(p, '시간 계획');
      await p.getByRole('button', { name: '계획할 업무' }).click();
    },
  },
  'pick-datetime': {
    go: async (p) => {
      await add(p, '집중 기록 추가');
      await p.getByRole('button', { name: '시작 일시' }).click();
    },
  },
  'task-menu': {
    go: async (p) => {
      await p
        .locator('.pd-row', { hasText: 'RLC 회로 과제' })
        .last()
        .locator('.pd-text')
        .click({ button: 'right' });
    },
  },
  welcome: { seed: 'first', go: async () => {} },
  'welcome-2': {
    seed: 'first',
    go: async (p) => {
      await p.locator('.username-input input').fill('소타');
      await p.locator('.welcome-footer .primary').click();
      await p.locator('.welcome-modes button').first().click();
    },
  },
  'welcome-3-set': {
    seed: 'first',
    go: async (p) => {
      await p.locator('.username-input input').fill('소타');
      await p.locator('.welcome-footer .primary').click();
      await p.locator('.welcome-modes button').first().click();
      await p.locator('.welcome-footer .primary').click();
      await p.locator('.welcome-goals button').first().click();
      await p.getByRole('button', { name: '목표 날짜' }).click();
      await p.getByRole('button', { name: '다음 주' }).click();
      await p.waitForTimeout(400);
    },
  },
  'welcome-4': {
    seed: 'first',
    go: async (p) => {
      await p.locator('.username-input input').fill('소타');
      await p.locator('.welcome-footer .primary').click();
      await p.locator('.welcome-modes button').first().click();
      await p.locator('.welcome-footer .primary').click();
      await p.locator('.welcome-skip').click();
    },
  },
  'welcome-3': {
    seed: 'first',
    go: async (p) => {
      await p.locator('.username-input input').fill('소타');
      await p.locator('.welcome-footer .primary').click();
      await p.locator('.welcome-modes button').first().click();
      await p.locator('.welcome-footer .primary').click();
    },
  },
};

async function shoot(name, theme) {
  const s = S[name],
    server = await serve(),
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-web-shots-'));
  const app = await electron.launch({
    args: [
      path.join(__dirname, 'window.cjs'),
      `--user-data-dir=${profile}`,
      '--force-device-scale-factor=2',
      '--touch-events=enabled',
    ],
    cwd: root,
    env: { ...process.env, TZ },
    timeout: 30000,
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => console.log(`  ${name} pageerror ${error.message}`));
    await app.evaluate(
      ({ BrowserWindow }, z) => {
        BrowserWindow.getAllWindows()[0].setContentSize(z[0], z[1]);
      },
      [W, H],
    );
    await page.emulateMedia({ colorScheme: theme });
    const url = `http://127.0.0.1:${server.address().port}/`;
    await page.goto(s.seed === 'first' ? url : `${url}?seed=${s.seed || 'demo'}`);
    await page.waitForFunction(() => document.documentElement.dataset.storage);
    if (s.seed !== 'first')
      await page.getByText('RLC 회로 과제').first().waitFor({ state: 'attached' });
    await page.waitForTimeout(700);
    await s.go(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, `${name}-${theme}.png`) });
    if (process.env.AUDIT) {
      // What a finger would have trouble hitting: anything pressable under 40px either way.
      const small = await page.evaluate(() => {
        const seen = new Map();
        for (const el of document.querySelectorAll('button, input, select, textarea, a[href]')) {
          const box = el.getBoundingClientRect(),
            style = getComputedStyle(el);
          if (!box.width || !box.height || style.visibility === 'hidden' || el.disabled) continue;
          if (box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth)
            continue;
          // Covered by a sheet or a scrim: not reachable now.
          const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          if (top && top !== el && !el.contains(top) && !top.contains(el)) continue;
          // A larger area drawn around it counts.
          const after = getComputedStyle(el, '::after');
          const grown =
            after.content !== 'none' && after.position === 'absolute' && parseFloat(after.top) < 0;
          if (grown || (box.width >= 40 && box.height >= 40)) continue;
          const key = `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).join('.')}`;
          if (!seen.has(key))
            seen.set(
              key,
              `${Math.round(box.width)}x${Math.round(box.height)} ${(el.getAttribute('aria-label') || el.textContent || el.placeholder || '').trim().slice(0, 18)}`,
            );
        }
        return [...seen].map(([key, value]) => `${key} ${value}`);
      });
      for (const line of small) console.log(`  small ${name}: ${line}`);
      // What is written small: every size of lettering under 15px that can be read on the screen.
      const fine = await page.evaluate(() => {
        const seen = new Map();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const words = node.textContent.trim(),
            el = node.parentElement;
          if (!words || !el) continue;
          const style = getComputedStyle(el),
            size = parseFloat(style.fontSize);
          if (size >= 15 || style.visibility === 'hidden' || style.display === 'none') continue;
          const box = el.getBoundingClientRect();
          if (!box.width || !box.height || box.bottom < 0 || box.top > innerHeight) continue;
          const top = document.elementFromPoint(
            Math.min(innerWidth - 1, Math.max(0, box.x + box.width / 2)),
            box.y + box.height / 2,
          );
          if (top && top !== el && !el.contains(top) && !top.contains(el)) continue;
          const owner = el.closest('[class]'),
            key = `${size}px ${el.tagName.toLowerCase()}${owner ? '.' + String(owner.className).trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
          if (!seen.has(key)) seen.set(key, words.slice(0, 16));
        }
        return [...seen].map(([key, value]) => `${key} "${value}"`);
      });
      for (const line of fine) console.log(`  fine ${name}: ${line}`);
    }
    console.log('ok', `${name}-${theme}`);
    return true;
  } catch (error) {
    console.log(
      'FAILED',
      `${name}-${theme}`,
      String(error.message).split('\n').slice(0, 2).join(' | '),
    );
    await app
      .firstWindow()
      .then((page) => page.screenshot({ path: path.join(out, `${name}-${theme}-FAILED.png`) }))
      .catch(() => {});
    return false;
  } finally {
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

(async () => {
  if (process.env.LIST) return void console.log(Object.keys(S).join('\n'));
  if (!fs.existsSync(path.join(site, 'index.html'))) {
    console.error('Run "npm run build:web" first.');
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  const names =
    want[0] === 'all'
      ? Object.keys(S)
      : want.filter((n) => S[n] || console.log('no such picture:', n));
  const failed = [];
  for (const name of names)
    for (const theme of themes) if (!(await shoot(name, theme))) failed.push(name);
  console.log(failed.length ? `failed: ${failed.join(', ')}` : `all ${names.length} taken`);
  process.exitCode = failed.length ? 1 : 0;
})();
