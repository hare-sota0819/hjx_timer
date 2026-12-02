// A stand-in for Google's sign-in and Calendar API, enough for the app's own calls. It checks
// what a real server would refuse: the wrong client, a PKCE verifier that does not match, a
// token that was never issued or has been revoked.
const http = require('node:http');
const { createHash, randomBytes } = require('node:crypto');

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const CLIENT_SECRET = 'test-secret';
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];

async function startFakeGoogle({ calendars, events }) {
  const state = {
    calendars,
    // calendar id → events
    events,
    codes: new Map(),
    refresh: new Set(),
    access: new Set(),
    revoked: [],
    created: [],
    deleted: [],
    grants: [],
    // Set to grant fewer permissions than asked, as a user can on Google's consent page.
    granted: SCOPES.join(' '),
  };
  const id = () => randomBytes(6).toString('hex');
  const json = (response, status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  const read = (request) =>
    new Promise((resolve) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => resolve(body));
    });
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (request.method === 'GET' && url.pathname === '/auth') {
      const query = url.searchParams;
      const redirect = query.get('redirect_uri') || '';
      if (
        query.get('client_id') !== CLIENT_ID ||
        query.get('code_challenge_method') !== 'S256' ||
        !/^http:\/\/127\.0\.0\.1:\d+$/.test(redirect) ||
        query.get('access_type') !== 'offline' ||
        !SCOPES.every((scope) => (query.get('scope') || '').split(' ').includes(scope))
      )
        return json(response, 400, { error: 'invalid_request' });
      const code = id();
      state.codes.set(code, { challenge: query.get('code_challenge'), redirect });
      response.writeHead(302, {
        Location: `${redirect}?${new URLSearchParams({ code, state: query.get('state'), scope: state.granted })}`,
      });
      return response.end();
    }
    if (request.method === 'POST' && url.pathname === '/token') {
      const form = new URLSearchParams(await read(request));
      state.grants.push(form.get('grant_type'));
      if (form.get('client_id') !== CLIENT_ID || form.get('client_secret') !== CLIENT_SECRET)
        return json(response, 401, { error: 'invalid_client' });
      if (form.get('grant_type') === 'authorization_code') {
        const issued = state.codes.get(form.get('code'));
        state.codes.delete(form.get('code'));
        const proof = createHash('sha256')
          .update(form.get('code_verifier') || '')
          .digest('base64url');
        if (!issued || issued.challenge !== proof || issued.redirect !== form.get('redirect_uri'))
          return json(response, 400, { error: 'invalid_grant' });
        const access = `a-${id()}`,
          refresh = `r-${id()}`;
        state.access.add(access);
        state.refresh.add(refresh);
        return json(response, 200, {
          access_token: access,
          refresh_token: refresh,
          expires_in: 3599,
          scope: state.granted,
          token_type: 'Bearer',
        });
      }
      if (form.get('grant_type') === 'refresh_token') {
        if (!state.refresh.has(form.get('refresh_token')))
          return json(response, 400, { error: 'invalid_grant' });
        const access = `a-${id()}`;
        state.access.add(access);
        return json(response, 200, {
          access_token: access,
          expires_in: 3599,
          scope: state.granted,
        });
      }
      return json(response, 400, { error: 'unsupported_grant_type' });
    }
    if (request.method === 'POST' && url.pathname === '/revoke') {
      const token = new URLSearchParams(await read(request)).get('token');
      state.revoked.push(token);
      state.refresh.delete(token);
      return json(response, 200, {});
    }
    if (parts[0] !== 'calendar' || parts[1] !== 'v3') return json(response, 404, {});
    const bearer = (request.headers.authorization || '').replace(/^Bearer /, '');
    if (!state.access.has(bearer)) return json(response, 401, { error: { message: 'Invalid' } });
    const route = parts.slice(2);
    if (request.method === 'GET' && route.join('/') === 'users/me/calendarList')
      return json(response, 200, { items: state.calendars });
    if (route[0] === 'calendars' && route[2] === 'events') {
      const calendarId =
        route[1] === 'primary' ? state.calendars.find((c) => c.primary).id : route[1];
      const list = (state.events[calendarId] ||= []);
      if (request.method === 'GET' && route.length === 3)
        return json(response, 200, { items: list });
      if (request.method === 'POST' && route.length === 3) {
        const body = JSON.parse(await read(request));
        const event = { ...body, id: `ev-${id()}`, status: 'confirmed' };
        list.push(event);
        state.created.push({ calendarId, event });
        return json(response, 200, event);
      }
      if (request.method === 'DELETE' && route.length === 4) {
        const index = list.findIndex((event) => event.id === route[3]);
        if (index < 0) return json(response, 410, { error: { message: 'Gone' } });
        state.deleted.push(list.splice(index, 1)[0]);
        response.writeHead(204);
        return response.end();
      }
    }
    return json(response, 404, { error: { message: 'Not found' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    state,
    env: {
      ARCHIVE_GOOGLE_CLIENT_ID: CLIENT_ID,
      ARCHIVE_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      ARCHIVE_GOOGLE_BASE: `http://127.0.0.1:${server.address().port}`,
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

module.exports = { startFakeGoogle, SCOPES, CLIENT_ID };
