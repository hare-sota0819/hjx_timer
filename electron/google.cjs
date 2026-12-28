const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const brand = require('./brand.cjs');

// Google Calendar for any desktop: the events are shown beside the day's focus records, and a time
// plan can be copied into a calendar. Sign-in is OAuth for installed apps: the system browser,
// a one-off listener on 127.0.0.1 for the answer, and PKCE so a stolen code is useless.
const SCOPES = [
  // The calendars the user follows, to choose which ones to show.
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  // Their events: read for the timeline, and written for the plans the user chooses to copy.
  'https://www.googleapis.com/auth/calendar.events',
];
const LOGIN_TIMEOUT = 5 * 60000;
// The timeline shows a month back and two months ahead, as it does for Apple's calendar.
const PAST_DAYS = 30,
  FUTURE_DAYS = 60;
const base64url = (buffer) => buffer.toString('base64url');

/** Where to reach Google. Tests point the app at a local fake instead. */
function endpoints(testing) {
  const fake = testing && process.env.ARCHIVE_GOOGLE_BASE;
  return fake
    ? {
        auth: `${fake}/auth`,
        token: `${fake}/token`,
        revoke: `${fake}/revoke`,
        api: `${fake}/calendar/v3`,
      }
    : {
        auth: 'https://accounts.google.com/o/oauth2/v2/auth',
        token: 'https://oauth2.googleapis.com/token',
        revoke: 'https://oauth2.googleapis.com/revoke',
        api: 'https://www.googleapis.com/calendar/v3',
      };
}

/** A calendar entry as the renderer shows it. */
function calendarOf(item) {
  return {
    id: item.id,
    title: item.summaryOverride || item.summary || item.id,
    writable: item.accessRole === 'owner' || item.accessRole === 'writer',
    primary: !!item.primary,
    // Ticked in Google Calendar's own list: what "all calendars" means here too.
    selected: !!item.selected || !!item.primary,
  };
}

/**
 * One Google event as the timeline draws it, or null for events not to show: cancelled ones and
 * invitations the user declined. All-day events run from local midnight, as Google means them.
 */
function eventOf(item, calendar) {
  if (!item || item.status === 'cancelled') return null;
  if (item.attendees?.some((person) => person.self && person.responseStatus === 'declined'))
    return null;
  const allDay = !!item.start?.date;
  const at = (point) =>
    point?.dateTime
      ? Date.parse(point.dateTime)
      : point?.date
        ? new Date(`${point.date}T00:00:00`).getTime()
        : NaN;
  const start = at(item.start),
    end = at(item.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return {
    id: `google:${calendar.id}:${item.id}`,
    title: item.summary || '(제목 없음)',
    start,
    end: Math.max(end, start),
    allDay,
    calendar: calendar.title,
    // Set on events this app made for a time plan, so the plan is not drawn twice.
    planId: item.extendedProperties?.private?.archivePlanId || '',
  };
}

class GoogleCalendar {
  /**
   * @param {object} store The app's store, for preferences and plans.
   * @param {object} options userData: the data folder; appPath: where a bundled client sits;
   *   safeStorage: Electron's, to keep the sign-in encrypted; open: opens the system browser;
   *   onChange: called when the state shown to the user changes; testing: test mode.
   */
  constructor(store, { userData, appPath, safeStorage, open, onChange, testing = false }) {
    this.store = store;
    this.userData = userData;
    this.appPath = appPath;
    this.safeStorage = safeStorage;
    this.open = open;
    this.onChange = onChange || (() => {});
    this.testing = testing;
    this.urls = endpoints(testing);
    this.busy = false;
    this.login = null;
    this.access = null;
    this.lastTry = 0;
    const saved = this.readToken();
    this.state = {
      available: !!this.client(),
      // The client in use was typed in by the user rather than shipped with the app.
      ownClient: !this.bundledClient() && !!this.userClient(),
      connected: !!saved,
      account: saved?.account || '',
      calendars: [],
      events: [],
      lastSync: null,
      error: null,
      waiting: false,
    };
  }

  // The OAuth client. Release builds carry one; a build without it can be given one in settings.
  bundledClient() {
    if (this.testing)
      return process.env.ARCHIVE_GOOGLE_CLIENT_ID
        ? {
            clientId: process.env.ARCHIVE_GOOGLE_CLIENT_ID,
            clientSecret: process.env.ARCHIVE_GOOGLE_CLIENT_SECRET || '',
          }
        : null;
    if (process.env.ARCHIVE_GOOGLE_CLIENT_ID)
      return {
        clientId: process.env.ARCHIVE_GOOGLE_CLIENT_ID,
        clientSecret: process.env.ARCHIVE_GOOGLE_CLIENT_SECRET || '',
      };
    return this.readClient(path.join(this.appPath, 'electron', 'google-client.json'));
  }
  userClient() {
    return this.readClient(path.join(this.userData, 'google-client.json'));
  }
  client() {
    return this.bundledClient() || this.userClient();
  }
  readClient(file) {
    try {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      return typeof value.clientId === 'string' && value.clientId.trim()
        ? { clientId: value.clientId.trim(), clientSecret: String(value.clientSecret || '').trim() }
        : null;
    } catch {
      return null;
    }
  }
  /** Keeps a client typed into settings; an empty ID removes it. */
  setClient({ clientId = '', clientSecret = '' }) {
    const file = path.join(this.userData, 'google-client.json');
    const id = String(clientId).trim(),
      secret = String(clientSecret).trim();
    if (!id) fs.rmSync(file, { force: true });
    else {
      if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id) || id.length > 200)
        throw new Error('클라이언트 ID는 ….apps.googleusercontent.com 형태예요.');
      if (secret.length > 200) throw new Error('클라이언트 보안 비밀번호를 확인해 주세요.');
      fs.writeFileSync(file, JSON.stringify({ clientId: id, clientSecret: secret }), {
        mode: 0o600,
      });
    }
    this.state = {
      ...this.state,
      available: !!this.client(),
      ownClient: !this.bundledClient() && !!this.userClient(),
    };
    return this.publicState();
  }

  // The sign-in stays on this computer, encrypted by the system where it can be.
  tokenFile() {
    return path.join(this.userData, 'google-token.bin');
  }
  readToken() {
    try {
      const raw = fs.readFileSync(this.tokenFile());
      const text =
        raw[0] === 0x7b // '{': written in the clear, where the system offers no encryption
          ? raw.toString('utf8')
          : this.safeStorage.decryptString(raw);
      const value = JSON.parse(text);
      return value.refreshToken ? value : null;
    } catch {
      return null;
    }
  }
  writeToken(value) {
    const text = JSON.stringify(value);
    const data = this.safeStorage?.isEncryptionAvailable?.()
      ? this.safeStorage.encryptString(text)
      : Buffer.from(text, 'utf8');
    fs.writeFileSync(this.tokenFile(), data, { mode: 0o600 });
  }
  forget() {
    fs.rmSync(this.tokenFile(), { force: true });
    this.access = null;
    this.state = { ...this.state, connected: false, account: '', calendars: [], events: [] };
  }

  publicState() {
    return { ...this.state, busy: this.busy };
  }
  enabled() {
    return !!this.store.getSetting('preferences', {}).googleEnabled && this.state.connected;
  }

  /** Opens Google's sign-in in the browser and waits, up to five minutes, for the answer. */
  async connect() {
    const client = this.client();
    if (!client) throw new Error('이 빌드에는 Google 연결 정보가 없어요. 설정에서 넣어 주세요.');
    this.cancel();
    const verifier = base64url(randomBytes(32)),
      state = base64url(randomBytes(16));
    const challenge = base64url(createHash('sha256').update(verifier).digest());
    const server = http.createServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const redirect = `http://127.0.0.1:${server.address().port}`;
    const login = { server, cancelled: false };
    this.login = login;
    this.state = { ...this.state, waiting: true, error: null };
    this.onChange();
    try {
      const answer = new Promise((resolve, reject) => {
        login.reject = reject;
        login.timer = setTimeout(
          () => reject(new Error('5분 안에 로그인을 마치지 않아 연결을 멈췄어요.')),
          LOGIN_TIMEOUT,
        );
        server.on('request', (request, response) => {
          const url = new URL(request.url, redirect);
          if (url.pathname !== '/') {
            response.writeHead(404).end();
            return;
          }
          const ok = url.searchParams.get('state') === state && url.searchParams.get('code');
          const page = (title, body) =>
            `<!doctype html><meta charset="utf-8"><title>${brand.name}</title><body style="font:16px/1.6 system-ui,sans-serif;padding:48px;color:#111"><h1 style="font-size:20px">${title}</h1><p>${body}</p></body>`;
          response.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
          response.end(
            ok
              ? page(`${brand.name}에 연결했어요`, '이 창을 닫고 앱으로 돌아가세요.')
              : page('연결하지 못했어요', '앱에서 다시 시도해 주세요.'),
          );
          if (ok) resolve(url.searchParams.get('code'));
          else if (url.searchParams.get('error') === 'access_denied')
            reject(new Error('Google에서 허용하지 않아 연결을 멈췄어요.'));
          else if (url.searchParams.get('state') !== state)
            reject(new Error('다른 로그인 응답이 와서 연결을 멈췄어요. 다시 시도해 주세요.'));
          else reject(new Error('Google 로그인 응답을 읽지 못했어요.'));
        });
      });
      const query = new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: redirect,
        response_type: 'code',
        scope: SCOPES.join(' '),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        // Always ask, so Google hands over a refresh token even to an account that agreed before.
        prompt: 'consent',
      });
      await this.open(`${this.urls.auth}?${query}`);
      const code = await answer;
      const token = await this.post(this.urls.token, {
        client_id: client.clientId,
        ...(client.clientSecret ? { client_secret: client.clientSecret } : {}),
        code,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirect,
      });
      // Google lets the user untick a permission on its consent page.
      const granted = String(token.scope || SCOPES.join(' ')).split(' ');
      if (!SCOPES.every((scope) => granted.includes(scope)))
        throw new Error(
          '캘린더 목록 보기와 일정 보기·수정을 모두 허용해야 연결돼요. 다시 연결하면서 두 항목에 체크해 주세요.',
        );
      if (!token.refresh_token)
        throw new Error('Google이 로그인 정보를 주지 않았어요. 다시 연결해 주세요.');
      this.access = {
        token: token.access_token,
        expires: Date.now() + (Number(token.expires_in) || 3600) * 1000,
      };
      this.writeToken({ refreshToken: token.refresh_token, account: '' });
      this.state = { ...this.state, connected: true, error: null };
      await this.loadCalendars();
      const primary = this.state.calendars.find((calendar) => calendar.primary);
      this.state.account = primary?.id || '';
      this.writeToken({ refreshToken: token.refresh_token, account: this.state.account });
      return this.publicState();
    } catch (error) {
      if (login.cancelled) throw new Error('연결을 취소했어요.');
      this.state.error = error.message;
      throw error;
    } finally {
      clearTimeout(login.timer);
      server.close();
      if (this.login === login) this.login = null;
      this.state.waiting = false;
      this.onChange();
    }
  }
  cancel() {
    const login = this.login;
    if (!login) return;
    login.cancelled = true;
    login.reject?.(new Error('연결을 취소했어요.'));
    login.server.close();
    this.login = null;
  }

  /** Signs out: tells Google to forget this app's access, then forgets it here. */
  async disconnect() {
    const saved = this.readToken();
    this.forget();
    this.state.error = null;
    if (saved)
      await this.post(this.urls.revoke, { token: saved.refreshToken }).catch(() => {
        // Already revoked, or offline: either way nothing is kept here any more.
      });
    return this.publicState();
  }

  async post(url, fields) {
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields),
      });
    } catch {
      throw new Error('Google에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(
        body.error === 'invalid_grant'
          ? 'Google 연결이 끊겼어요. 설정에서 다시 연결해 주세요.'
          : body.error === 'invalid_client'
            ? 'Google 연결 정보(클라이언트)가 올바르지 않아요.'
            : `Google 로그인에 실패했어요 (${body.error_description || body.error || response.status}).`,
      );
      error.code = body.error;
      throw error;
    }
    return body;
  }
  async token() {
    if (this.access && this.access.expires - 60000 > Date.now()) return this.access.token;
    const saved = this.readToken(),
      client = this.client();
    if (!saved || !client) {
      this.forget();
      throw new Error('Google 캘린더가 연결되어 있지 않아요.');
    }
    try {
      const token = await this.post(this.urls.token, {
        client_id: client.clientId,
        ...(client.clientSecret ? { client_secret: client.clientSecret } : {}),
        refresh_token: saved.refreshToken,
        grant_type: 'refresh_token',
      });
      this.access = {
        token: token.access_token,
        expires: Date.now() + (Number(token.expires_in) || 3600) * 1000,
      };
      return this.access.token;
    } catch (error) {
      // Revoked from the Google account, or expired: signing in again is the only way back.
      if (error.code === 'invalid_grant') this.forget();
      throw error;
    }
  }
  async api(pathname, { method = 'GET', query, body } = {}, retried = false) {
    const url = `${this.urls.api}${pathname}${query ? `?${new URLSearchParams(query)}` : ''}`;
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${await this.token()}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      if (error.message.startsWith('Google')) throw error;
      throw new Error('Google에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
    }
    if (response.status === 401 && !retried) {
      this.access = null;
      return this.api(pathname, { method, query, body }, true);
    }
    if (response.status === 204) return null;
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(
        response.status === 403
          ? `Google 캘린더가 요청을 거절했어요 (${result.error?.message || '권한 없음'}).`
          : `Google 캘린더 요청에 실패했어요 (${result.error?.message || response.status}).`,
      );
      error.status = response.status;
      throw error;
    }
    return result;
  }

  async loadCalendars() {
    const items = [];
    let page = '';
    for (let round = 0; round < 5; round++) {
      const result = await this.api('/users/me/calendarList', {
        query: { maxResults: '250', ...(page ? { pageToken: page } : {}) },
      });
      items.push(...(result.items || []));
      page = result.nextPageToken || '';
      if (!page) break;
    }
    this.state.calendars = items.filter((item) => !item.deleted).map(calendarOf);
    return this.state.calendars;
  }

  /**
   * Reads the events of the chosen calendar, or of every calendar ticked in Google Calendar.
   * Runs at most every `minAge` milliseconds unless forced: a change made here always forces one.
   */
  async sync({ force = false, minAge = 5 * 60000 } = {}) {
    if (this.busy || !this.enabled()) return this.publicState();
    if (!force && Date.now() - this.lastTry < minAge) return this.publicState();
    this.busy = true;
    this.lastTry = Date.now();
    this.onChange();
    try {
      const prefs = this.store.getSetting('preferences', {});
      const calendars = await this.loadCalendars();
      const chosen = prefs.googleCalendarId
        ? calendars.filter((calendar) => calendar.id === prefs.googleCalendarId)
        : calendars.filter((calendar) => calendar.selected);
      const start = new Date(),
        end = new Date();
      start.setDate(start.getDate() - PAST_DAYS);
      end.setDate(end.getDate() + FUTURE_DAYS);
      const events = [],
        errors = [];
      for (const calendar of chosen) {
        try {
          let page = '';
          for (let round = 0; round < 5; round++) {
            const result = await this.api(`/calendars/${encodeURIComponent(calendar.id)}/events`, {
              query: {
                timeMin: start.toISOString(),
                timeMax: end.toISOString(),
                singleEvents: 'true',
                orderBy: 'startTime',
                maxResults: '2500',
                ...(page ? { pageToken: page } : {}),
              },
            });
            for (const item of result.items || []) {
              const event = eventOf(item, calendar);
              if (event) events.push(event);
            }
            page = result.nextPageToken || '';
            if (!page) break;
          }
        } catch (error) {
          errors.push(`${calendar.title}: ${error.message}`);
        }
      }
      this.state.events = events;
      if (errors.length) throw new Error(errors.join('\n'));
      this.state.lastSync = Date.now();
      this.state.error = null;
    } catch (error) {
      this.state.error = error.message;
      throw error;
    } finally {
      this.busy = false;
      this.onChange();
    }
    return this.publicState();
  }

  /** The calendar new plans go to: the one chosen in settings, or the account's own. */
  planCalendar() {
    return this.store.getSetting('preferences', {}).googlePlanCalendarId || 'primary';
  }
  /** Copies a time plan into Google Calendar and returns where it went. */
  async addPlan(plan, task) {
    const calendarId = this.planCalendar();
    const event = await this.api(`/calendars/${encodeURIComponent(calendarId)}/events`, {
      method: 'POST',
      body: {
        summary: task.title,
        description: [task.notes, `${brand.name}에서 만든 시간 계획`].filter(Boolean).join('\n\n'),
        start: { dateTime: new Date(plan.startAt).toISOString() },
        end: { dateTime: new Date(plan.endAt).toISOString() },
        extendedProperties: { private: { archivePlanId: plan.id } },
      },
    });
    return { googleEventId: event.id, googleCalendarId: calendarId };
  }
  async deletePlan(plan) {
    if (!plan.googleEventId) return;
    try {
      await this.api(
        `/calendars/${encodeURIComponent(plan.googleCalendarId || 'primary')}/events/${encodeURIComponent(plan.googleEventId)}`,
        { method: 'DELETE' },
      );
    } catch (error) {
      // Already deleted in Google Calendar.
      if (error.status !== 404 && error.status !== 410) throw error;
    }
  }
}

module.exports = { GoogleCalendar, eventOf, calendarOf, SCOPES };
