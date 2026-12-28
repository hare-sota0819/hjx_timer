import { useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { Snapshot } from './types';
import { Toggle } from './StudySettings';
import { errors, timeOf } from './utils';

const api = window.focusdesk;

/** One line on where the update stands. */
export function updateLine(update: Snapshot['update']) {
  switch (update.status) {
    case 'checking':
      return '새 버전을 확인하고 있어요…';
    case 'downloading':
      return `${update.latest} 버전을 내려받고 있어요… ${Math.round(update.progress * 100)}%`;
    case 'ready':
      return `${update.latest} 버전을 받아 뒀어요. 다시 시작하면 바뀌고, 그냥 꺼도 다음에 켤 때 바뀌어요.`;
    case 'available':
      return `${update.latest} 버전이 나왔어요.`;
    case 'latest':
      return '최신 버전이에요.';
    case 'error':
      return '업데이트를 확인하지 못했어요.';
    default:
      return update.mode === 'none' ? '이 실행 방식에서는 업데이트를 확인하지 않아요.' : '';
  }
}

export default function UpdateSettings({ data }: { data: Snapshot }) {
  const update = data.update;
  const [message, setMessage] = useState('');
  const run = (name: string, payload?: unknown) => {
    setMessage('');
    api.command(name, payload).catch((error) => setMessage(errors(error)));
  };
  const busy = update.status === 'checking' || update.status === 'downloading';
  return (
    <div className="settings-section" data-settings="update">
      <div className="settings-title">
        <div className="settings-icon">
          <Download />
        </div>
        <div>
          <h3>업데이트</h3>
          <p>지금 버전 {update.current}</p>
        </div>
        <span className={`status-pill ${update.status === 'latest' ? 'connected' : ''}`}>
          {update.status === 'ready' || update.status === 'available'
            ? `새 버전 ${update.latest}`
            : update.status === 'latest'
              ? '최신'
              : busy
                ? '확인 중'
                : '확인 전'}
        </span>
      </div>
      <p className="settings-description">
        {update.mode === 'manual'
          ? 'GitHub에 새 버전이 올라오면 알려 드려요. 내려받기 페이지에서 받아 바꿔 주세요.'
          : 'GitHub에 새 버전이 올라오면 내려받아 GitHub에 기록된 값과 맞는지 확인한 뒤, 다시 시작할 때 앱 파일만 바꿔요. 집중 기록과 설정은 따로 보관돼 그대로 남아요.'}
      </p>
      <p className="update-line" role="status">
        {updateLine(update)}
        {update.checkedAt > 0 && update.status === 'latest' && (
          <small> · {timeOf(update.checkedAt)} 확인</small>
        )}
      </p>
      {update.status === 'downloading' && (
        <progress className="update-progress" value={update.progress} max={1} />
      )}
      {update.error && <p className="field-error">{update.error}</p>}
      <div className="settings-buttons update-actions">
        {update.status === 'ready' && update.mode === 'auto' ? (
          <button className="primary" onClick={() => run('update:apply')}>
            <Download size={14} />
            지금 다시 시작해 적용
          </button>
        ) : (
          <button
            className="primary"
            disabled={busy || update.mode === 'none'}
            onClick={() => run('update:check')}
          >
            <RefreshCw size={14} className={busy ? 'spin' : ''} />
            업데이트 확인
          </button>
        )}
        {update.mode !== 'none' && (
          <button className="text-button" onClick={() => run('update:open')}>
            {update.status === 'available' ? '내려받기 페이지 열기' : '바뀐 점 보기'}
          </button>
        )}
      </div>
      {update.mode !== 'none' && (
        <Toggle
          label={update.mode === 'auto' ? '자동으로 확인하고 내려받기' : '자동으로 확인하기'}
          hint="켤 때와 여섯 시간마다 확인해요."
          checked={data.settings.autoUpdate}
          onChange={(value) => run('settings:update', { autoUpdate: value })}
        />
      )}
      {message && <p className="field-error">{message}</p>}
    </div>
  );
}
