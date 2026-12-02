const test = require('node:test');
const assert = require('node:assert/strict');
const { eventOf, calendarOf, SCOPES } = require('../electron/google.cjs');

const calendar = { id: 'me@example.com', title: '내 캘린더' };

test('Google events become timeline blocks; cancelled and declined ones are left out', () => {
  const timed = eventOf(
    {
      id: 'a',
      summary: '실험',
      start: { dateTime: '2026-12-02T10:00:00+09:00' },
      end: { dateTime: '2026-12-02T11:30:00+09:00' },
    },
    calendar,
  );
  assert.deepEqual(timed, {
    id: 'google:me@example.com:a',
    title: '실험',
    start: Date.parse('2026-12-02T01:00:00Z'),
    end: Date.parse('2026-12-02T02:30:00Z'),
    allDay: false,
    calendar: '내 캘린더',
    planId: '',
  });
  // All-day events run from local midnight to local midnight.
  const allDay = eventOf(
    { id: 'b', summary: '주간', start: { date: '2026-12-14' }, end: { date: '2026-12-19' } },
    calendar,
  );
  assert.equal(allDay.allDay, true);
  assert.equal(allDay.start, new Date('2026-12-14T00:00:00').getTime());
  assert.equal(allDay.end, new Date('2026-12-19T00:00:00').getTime());
  assert.equal(
    eventOf({ id: 'c', status: 'cancelled', start: { date: '2026-12-01' } }, calendar),
    null,
  );
  assert.equal(
    eventOf(
      {
        id: 'd',
        start: { dateTime: '2026-12-02T10:00:00Z' },
        end: { dateTime: '2026-12-02T11:00:00Z' },
        attendees: [{ self: true, responseStatus: 'declined' }],
      },
      calendar,
    ),
    null,
  );
  // An event with no title still shows, and one this app made says which plan it came from.
  const plan = eventOf(
    {
      id: 'e',
      start: { dateTime: '2026-12-02T10:00:00Z' },
      end: { dateTime: '2026-12-02T11:00:00Z' },
      extendedProperties: { private: { archivePlanId: 'plan-1' } },
    },
    calendar,
  );
  assert.equal(plan.title, '(제목 없음)');
  assert.equal(plan.planId, 'plan-1');
  assert.equal(eventOf({ id: 'f', start: {}, end: {} }, calendar), null);
});

test('calendars: the name the user gave wins, and only owners and writers take plans', () => {
  assert.deepEqual(
    calendarOf({
      id: 'x',
      summary: '원래 이름',
      summaryOverride: '내가 붙인 이름',
      accessRole: 'reader',
    }),
    { id: 'x', title: '내가 붙인 이름', writable: false, primary: false, selected: false },
  );
  assert.equal(calendarOf({ id: 'y', accessRole: 'writer', selected: true }).writable, true);
  assert.equal(calendarOf({ id: 'z', primary: true, accessRole: 'owner' }).selected, true);
});

test('the app asks Google for the calendar list and for events, nothing broader', () => {
  assert.deepEqual(SCOPES, [
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    'https://www.googleapis.com/auth/calendar.events',
  ]);
});
