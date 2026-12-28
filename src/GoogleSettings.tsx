import { useState } from 'react';
import { CalendarDays, RefreshCw } from 'lucide-react';
import type { Snapshot } from './types';
import { Toggle } from './StudySettings';
import { errors } from './utils';

const api = window.focusdesk;

/**
 * Starts Google's sign-in in the browser. While the app waits for it the button gives way to a
 * note and a way to call it off, so a closed browser tab never leaves the app stuck.
 */
export function GoogleConnect({
  data,
  label = 'Google 계정 연결',
  wide = false,
  onDone,
  onError,
}: {
  data: Snapshot;
  label?: string;
  /** The full-width button of a settings section, like the one that connects Apple's. */
  wide?: boolean;
  onDone?: () => void;
  onError: (message: string) => void;
}) {
  if (data.google.waiting)
    return (
      <div className="google-waiting" role="status">
        <p>
          브라우저에서 Google 로그인을 마치면 자동으로 돌아와요.
          <br />
          <small>
            검수 전 앱이라 ‘확인되지 않은 앱’ 화면이 나오면 ‘고급’을 누르고 이동 링크로 계속하세요.
          </small>
        </p>
        <button
          type="button"
          className="secondary"
          onClick={() => void api.command('google:cancel')}
        >
          취소
        </button>
      </div>
    );
  return (
    <button
      type="button"
      className={wide ? 'secondary wide' : 'primary'}
      onClick={() => {
        onError('');
        api.command('google:connect').then(
          () => onDone?.(),
          (error) => onError(errors(error)),
        );
      }}
    >
      {wide && <CalendarDays size={15} />} {label}
    </button>
  );
}

/** Settings → Google 캘린더: sign in, choose the calendars, sign out. */
export default function GoogleSettings({ data }: { data: Snapshot }) {
  const google = data.google,
    settings = data.settings;
  const connected = !!settings.googleEnabled && google.connected;
  const [shown, setShown] = useState(settings.googleCalendarId || ''),
    [target, setTarget] = useState(settings.googlePlanCalendarId || ''),
    [copy, setCopy] = useState(settings.googlePlans),
    [clientId, setClientId] = useState(''),
    [secret, setSecret] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (error) {
      setMessage(errors(error));
    } finally {
      setBusy(false);
    }
  }
  const primary = google.calendars.find((calendar) => calendar.primary);
  return (
    <div className="settings-section" data-settings="google">
      <div className="settings-title">
        <div className="settings-icon">
          <CalendarDays />
        </div>
        <div>
          <h3>Google 캘린더</h3>
          <p>일정 옆에서 집중 기록을 확인하세요.</p>
        </div>
        <span className={`status-pill ${connected ? 'connected' : ''}`}>
          {connected ? '연결됨' : '미연결'}
        </span>
      </div>
      <p className="settings-description">
        Google 캘린더의 일정이 타임라인의 ‘계획한 시간’ 칸에 함께 보이고, 시간 계획을 Google
        캘린더에도 넣을 수 있어요. 집중 기록은 캘린더에 쓰지 않아요.
      </p>
      {!google.available ? (
        <form
          className="google-client"
          onSubmit={(event) => {
            event.preventDefault();
            void perform(async () => {
              await api.command('google:client', { clientId, clientSecret: secret });
              setClientId('');
              setSecret('');
              setMessage('연결 정보를 저장했어요. 이제 Google 계정을 연결할 수 있어요.');
            });
          }}
        >
          <p className="form-hint">
            이 빌드에는 Google 연결 정보가 들어 있지 않아요. Google Cloud에서 만든 ‘데스크톱 앱’
            OAuth 클라이언트를 넣으면 연결할 수 있어요.
          </p>
          <label className="field">
            <span>클라이언트 ID</span>
            <input
              aria-label="클라이언트 ID"
              placeholder="….apps.googleusercontent.com"
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
            />
          </label>
          <label className="field">
            <span>클라이언트 보안 비밀번호</span>
            <input
              aria-label="클라이언트 보안 비밀번호"
              type="password"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
            />
          </label>
          <div className="settings-buttons">
            <button className="primary" disabled={busy || !clientId.trim()}>
              연결 정보 저장
            </button>
          </div>
        </form>
      ) : !connected ? (
        <GoogleConnect data={data} wide onError={setMessage} />
      ) : (
        <>
          <p className="google-account">
            <span>계정</span>
            <b>{google.account || '연결됨'}</b>
          </p>
          <label className="field">
            <span>보여 줄 캘린더</span>
            <select
              aria-label="보여 줄 캘린더"
              value={shown}
              onChange={(event) => setShown(event.target.value)}
            >
              <option value="">Google 캘린더에서 표시 중인 캘린더 전체</option>
              {google.calendars.map((calendar) => (
                <option key={calendar.id} value={calendar.id}>
                  {calendar.title}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>시간 계획을 넣을 캘린더</span>
            <select
              aria-label="시간 계획을 넣을 캘린더"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            >
              <option value="">기본 캘린더{primary ? ` (${primary.title})` : ''}</option>
              {google.calendars
                .filter((calendar) => calendar.writable && !calendar.primary)
                .map((calendar) => (
                  <option key={calendar.id} value={calendar.id}>
                    {calendar.title}
                  </option>
                ))}
            </select>
          </label>
          <Toggle
            label="새 시간 계획을 Google 캘린더에도 넣기"
            hint="계획을 만들 때마다 바꿀 수도 있어요. 계획을 지우면 Google 캘린더의 일정도 지워져요."
            checked={copy}
            onChange={setCopy}
          />
          <div className="settings-buttons">
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void perform(async () => {
                  await api.command('settings:update', {
                    googleCalendarId: shown,
                    googlePlanCalendarId: target,
                    googlePlans: copy,
                  });
                  await api.command('google:sync');
                  setMessage('동기화했어요. 이후 5분마다, 그리고 앱으로 돌아올 때 확인해요.');
                })
              }
            >
              <RefreshCw size={14} className={busy ? 'spin' : ''} />
              저장하고 동기화
            </button>
            <button
              className="muted-button"
              disabled={busy}
              onClick={() =>
                void perform(async () => {
                  await api.command('google:disconnect');
                  setMessage(
                    '연결을 해제했어요. Google 캘린더의 일정과 앱의 계획은 그대로 있어요.',
                  );
                })
              }
            >
              연결 해제
            </button>
          </div>
        </>
      )}
      {google.lastSync && connected && (
        <p className="form-hint">
          마지막 동기화 {new Date(google.lastSync).toLocaleString('ko-KR')}
        </p>
      )}
      {(message || google.error) && (
        <p className="settings-message" role="status">
          {message || google.error}
        </p>
      )}
      {google.ownClient && (
        <p className="form-hint">
          직접 넣은 연결 정보를 쓰고 있어요.{' '}
          <button
            type="button"
            className="text-button"
            disabled={busy || connected}
            onClick={() =>
              void perform(async () => {
                await api.command('google:client', { clientId: '' });
              })
            }
          >
            연결 정보 지우기
          </button>
        </p>
      )}
    </div>
  );
}
