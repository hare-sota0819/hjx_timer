import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, MoreHorizontal } from 'lucide-react';
import type { DialogState, PointColour, Snapshot, Space } from './types';
import ContextMenu, { type MenuEntry, type MenuState } from './ContextMenu';
import { Section } from './StudySettings';
import { Modal } from './ui';
import { OVERLAY, placeInWindow } from './overlay';
import { errors, span } from './utils';
import { PointPicker, tryPoint } from './Point';

// Spaces: separate sets of projects and records inside the app, like folders in a library.
// One is open at a time; the settings are the app's and go along from one to the next.

const api = window.focusdesk;
// The narrowest a menu is drawn (.context-menu); the row menus here are no wider.
const MENU_WIDTH = 184;

/** "프로젝트 3개 · 업무 12개 · 집중 41시간 20분" */
export function spaceFacts(space: Space) {
  if (space.empty) return '비어 있어요';
  const parts = [`프로젝트 ${space.projects}개`, `업무 ${space.tasks}개`];
  if (space.sessions) parts.push(`집중 ${span(space.seconds)}`);
  return parts.join(' · ');
}
/** The days its records run over: "9월 2일 – 12월 20일", with the year when it is not this one. */
export function spacePeriod(space: Space, now = Date.now()) {
  if (!space.firstAt || !space.lastAt) return '';
  const first = new Date(space.firstAt),
    last = new Date(space.lastAt),
    thisYear = new Date(now).getFullYear();
  const day = (date: Date, year: boolean) =>
    `${year ? `${date.getFullYear()}년 ` : ''}${date.getMonth() + 1}월 ${date.getDate()}일`;
  const from = day(first, first.getFullYear() !== thisYear);
  if (first.toDateString() === last.toDateString()) return from;
  return `${from} – ${day(last, last.getFullYear() !== first.getFullYear())}`;
}

/** A new, empty space: its name, and the goal it starts with if there is one already. */
export function NewSpaceDialog({
  data,
  close,
  done,
}: {
  data: Snapshot;
  close: () => void;
  /** Called once the new space is open, with a line to say so. */
  done: (message: string) => void;
}) {
  const [name, setName] = useState(''),
    [goal, setGoal] = useState(''),
    [date, setDate] = useState(''),
    [colour, setColour] = useState<PointColour>('lime'),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('');
  const current = data.spaces.list.find((space) => space.current);
  // A colour that is pressed shows on the app behind at once; closing puts the open one's back.
  useEffect(() => () => tryPoint(null), []);
  return (
    <Modal title="새 워크스페이스" onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setFailure('');
          api
            .command<{ saved: boolean }>('space:add', {
              name,
              goalName: goal,
              goalDate: date,
              pointColor: colour,
            })
            .then((result) =>
              done(
                `‘${name.trim()}’ 워크스페이스에서 새로 시작해요.${result.saved ? ' 측정 중이던 세션은 저장했어요.' : ''}`,
              ),
            )
            .catch((error) => {
              setFailure(errors(error));
              setBusy(false);
            });
        }}
      >
        <p className="space-lead">
          빈 워크스페이스에서 처음부터 시작해요. ‘{current?.name}’의 프로젝트와 기록은 그대로 남고,
          언제든 다시 열 수 있어요.
        </p>
        <label className="field">
          <span>워크스페이스 이름</span>
          <input
            autoFocus
            required
            maxLength={40}
            placeholder="예: 겨울방학"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>
              목표 <small>선택 · 나중에 정해도 돼요</small>
            </span>
            <input
              maxLength={60}
              placeholder="예: 토익 900점"
              required={!!date}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
            />
          </label>
          <label className="field">
            <span>목표 날짜</span>
            <input
              type="date"
              required={!!goal.trim()}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
        </div>
        <div className="field">
          <span>
            강조색 <small>설정에서 바꿀 수 있어요</small>
          </span>
          <PointPicker
            value={colour}
            onChange={(next) => {
              setColour(next);
              tryPoint(next);
            }}
          />
        </div>
        {data.timer && (
          <p className="form-hint">측정 중인 세션은 지금 워크스페이스에 저장하고 넘어가요.</p>
        )}
        {failure && (
          <p className="field-error" role="alert">
            {failure}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={close}>
            취소
          </button>
          <button className="primary" disabled={busy || !name.trim()}>
            만들기
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Deleting a space. One with anything in it is written to a backup file first: the delete button
 * stays off until that file is saved.
 */
export function DeleteSpaceDialog({
  space,
  close,
  done,
}: {
  space: Space;
  close: () => void;
  done: (message: string) => void;
}) {
  const [backup, setBackup] = useState(''),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('');
  const perform = (work: () => Promise<void>) => {
    setBusy(true);
    setFailure('');
    work()
      .catch((error) => setFailure(errors(error)))
      .finally(() => setBusy(false));
  };
  return (
    <Modal title="워크스페이스 삭제" size="confirm" onClose={close}>
      <p className="space-ask">
        <strong>{space.name}</strong> 워크스페이스를 지울까요?
      </p>
      <p className="space-lead">
        {space.empty ? '비어 있는 워크스페이스예요.' : `${spaceFacts(space)}이 들어 있어요.`} 지우면
        앱에서 사라지고, 파일은 휴지통으로 옮겨져요.
      </p>
      {!space.empty && (
        <div className="space-backup">
          <span>
            {backup ? '백업 파일을 저장했어요' : '먼저 백업 파일을 저장해요'}
            <small>
              {backup
                ? backup.split(/[\\/]/).pop()
                : 'ZIP 파일 하나에 이 워크스페이스가 통째로 담겨요. 나중에 다시 가져올 수 있어요.'}
            </small>
          </span>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() =>
              perform(async () => {
                const saved = await api.command<{ path: string } | null>('space:export', {
                  id: space.id,
                });
                if (saved) setBackup(saved.path);
              })
            }
          >
            {backup ? '다시 저장' : 'ZIP으로 내보내기'}
          </button>
        </div>
      )}
      {failure && (
        <p className="field-error" role="alert">
          {failure}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary" onClick={close}>
          취소
        </button>
        <button
          type="button"
          className="danger-button"
          disabled={busy || (!space.empty && !backup)}
          onClick={() =>
            perform(async () => {
              await api.command('space:delete', { id: space.id });
              done(`‘${space.name}’ 워크스페이스를 지웠어요.`);
            })
          }
        >
          삭제
        </button>
      </div>
    </Modal>
  );
}

/** The spaces in the settings: open, rename, back up, bring in, delete. */
export function SpaceSettings({
  data,
  open,
  toast,
}: {
  data: Snapshot;
  /** Opens another window in the settings' place. */
  open: (dialog: DialogState) => void;
  toast: (message: string) => void;
}) {
  const [menu, setMenu] = useState<MenuState | null>(null),
    [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [failure, setFailure] = useState('');
  const perform = (work: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    setFailure('');
    work()
      .catch((error) => setFailure(errors(error)))
      .finally(() => setBusy(false));
  };
  const enter = (space: Space) =>
    perform(async () => {
      const result = await api.command<{ saved: boolean }>('space:open', { id: space.id });
      toast(
        `‘${space.name}’ 워크스페이스를 열었어요.${result.saved ? ' 측정 중이던 세션은 저장했어요.' : ''}`,
      );
    });
  const backUp = (space: Space) =>
    perform(async () => {
      const saved = await api.command<{ path: string } | null>('space:export', { id: space.id });
      if (saved)
        setMessage(`‘${space.name}’ 워크스페이스를 ${saved.path.split(/[\\/]/).pop()}에 담았어요.`);
    });
  const items = (space: Space): MenuEntry[] => [
    ...(space.current ? [] : [{ label: '열기', onSelect: () => enter(space) }]),
    { label: '이름 바꾸기', onSelect: () => setRenaming({ id: space.id, name: space.name }) },
    { label: 'ZIP으로 내보내기', onSelect: () => backUp(space) },
    null,
    {
      label: '삭제',
      danger: !space.current,
      disabled: space.current,
      onSelect: () => open({ type: 'spaceDelete', space }),
    },
  ];
  return (
    <Section page="spaces" title="워크스페이스" label="워크스페이스">
      <p className="settings-description">
        프로젝트와 업무, 집중 기록, 목표, 강조색을 워크스페이스별로 따로 담아요. 다른 설정은 모든
        워크스페이스가 함께 써요.
      </p>
      {data.spaces.list.map((space) => (
        <div className="setting-row space-row" key={space.id}>
          {renaming?.id === space.id ? (
            <form
              className="space-rename"
              onSubmit={(event) => {
                event.preventDefault();
                perform(async () => {
                  await api.command('space:rename', renaming);
                  setRenaming(null);
                });
              }}
            >
              <input
                autoFocus
                required
                maxLength={40}
                aria-label="워크스페이스 이름"
                value={renaming.name}
                onChange={(event) => setRenaming({ ...renaming, name: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return;
                  event.stopPropagation();
                  setRenaming(null);
                }}
              />
              <button className="text-button" disabled={busy || !renaming.name.trim()}>
                저장
              </button>
              <button type="button" className="text-button" onClick={() => setRenaming(null)}>
                취소
              </button>
            </form>
          ) : (
            <>
              <span className="setting-words">
                {space.name}
                {space.current && <em>열려 있음</em>}
                <small>{[spaceFacts(space), spacePeriod(space)].filter(Boolean).join(' · ')}</small>
              </span>
              <span className="setting-controls">
                {!space.current && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => enter(space)}
                  >
                    열기
                  </button>
                )}
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`${space.name} 워크스페이스 메뉴`}
                  aria-haspopup="menu"
                  title="더 보기"
                  onClick={(event) => {
                    // Under the button, ending where it ends.
                    const at = event.currentTarget.getBoundingClientRect();
                    setMenu({
                      x: at.right - MENU_WIDTH,
                      y: at.bottom + 4,
                      label: space.name,
                      items: items(space),
                    });
                  }}
                >
                  <MoreHorizontal />
                </button>
              </span>
            </>
          )}
        </div>
      ))}
      <div className="settings-buttons">
        <span>지우기 전에는 ZIP으로 내보내요. 열려 있으면 지울 수 없어요.</span>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            perform(async () => {
              const added = await api.command<Space | null>('space:import');
              if (added)
                setMessage(`‘${added.name}’ 워크스페이스를 가져왔어요. 목록에서 열 수 있어요.`);
            })
          }
        >
          ZIP 가져오기
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => open({ type: 'space', back: true })}
        >
          새 워크스페이스
        </button>
      </div>
      {(failure || message) && (
        <p className={`settings-message ${failure ? 'bad' : ''}`} role="status">
          {failure || message}
        </p>
      )}
      {menu && <ContextMenu menu={menu} close={() => setMenu(null)} />}
    </Section>
  );
}

/** Which spaces the statistics count: a button that says so, and a list to tick them in. */
export function SpacePicker({
  spaces,
  chosen: saved,
  onChange,
}: {
  spaces: Space[];
  chosen: string[];
  onChange: (ids: string[]) => void;
}) {
  const [shown, setShown] = useState(false),
    // A tick shows at once; what the app has saved follows a moment later.
    [chosen, setChosen] = useState(saved);
  useEffect(() => setChosen(saved), [saved.join('|')]);
  const button = useRef<HTMLButtonElement>(null),
    box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = box.current,
      anchor = button.current;
    if (!shown || !panel || !anchor) return;
    panel.showPopover?.();
    const rect = anchor.getBoundingClientRect(),
      at = placeInWindow(
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { left: rect.right - panel.offsetWidth, top: rect.top, bottom: rect.bottom },
      );
    panel.style.left = `${at.left}px`;
    panel.style.top = `${at.top}px`;
    panel.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
    const outside = (event: Event) => {
      if (!panel.contains(event.target as Node) && !anchor.contains(event.target as Node))
        setShown(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setShown(false);
      anchor.focus();
    };
    const away = () => setShown(false);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', away);
    window.addEventListener('blur', away);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', away);
      window.removeEventListener('blur', away);
    };
  }, [shown]);
  const label =
    chosen.length === spaces.length
      ? '모든 워크스페이스'
      : chosen.length === 1
        ? spaces.find((space) => space.id === chosen[0])?.name
        : `워크스페이스 ${chosen.length}개`;
  // Kept in the order the spaces are listed, whatever order they were ticked in.
  const pick = (ids: string[]) => {
    const next = spaces.map((s) => s.id).filter((id) => ids.includes(id));
    setChosen(next);
    onChange(next);
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className="space-pick"
        aria-haspopup="true"
        aria-expanded={shown}
        aria-label={`통계에 넣을 워크스페이스: ${label}`}
        onClick={() => setShown(!shown)}
      >
        <span>{label}</span>
        <ChevronDown />
      </button>
      {shown && (
        <div
          ref={box}
          popover="manual"
          className="context-menu space-picker"
          role="group"
          aria-label="통계에 넣을 워크스페이스"
          {...{ [OVERLAY]: '' }}
        >
          <small>통계에 넣을 워크스페이스</small>
          {spaces.map((space) => {
            const on = chosen.includes(space.id);
            return (
              <label key={space.id}>
                <input
                  type="checkbox"
                  checked={on}
                  // Statistics of no space at all would be an empty page.
                  disabled={on && chosen.length === 1}
                  onChange={() =>
                    pick(on ? chosen.filter((id) => id !== space.id) : [...chosen, space.id])
                  }
                />
                <span>{space.name}</span>
                <em>{space.sessions ? span(space.seconds) : '기록 없음'}</em>
              </label>
            );
          })}
          <hr />
          <button
            type="button"
            disabled={chosen.length === spaces.length}
            onClick={() => pick(spaces.map((space) => space.id))}
          >
            모두 선택
          </button>
        </div>
      )}
    </>
  );
}

/** The button at the top of the project list that names the open space. */
export function SpaceButton({
  space,
  onOpen,
}: {
  space?: Space;
  /** Where the menu goes: under the goal line, so that it covers no half of it. */
  onOpen: (at: { left: number; bottom: number }) => void;
}) {
  // Pressing the button while its menu is open only closes the menu, as the press outside it does.
  const wasOpen = useRef(false);
  return (
    <button
      className="space-button"
      aria-label={`워크스페이스: ${space?.name || ''}`}
      aria-haspopup="menu"
      title="워크스페이스 전환"
      onPointerDown={() => {
        wasOpen.current = !!document.querySelector('.context-menu[aria-label="워크스페이스"]');
      }}
      onClick={(event) => {
        if (!wasOpen.current)
          onOpen({
            left: event.currentTarget.getBoundingClientRect().left,
            bottom: (
              event.currentTarget.parentElement || event.currentTarget
            ).getBoundingClientRect().bottom,
          });
        wasOpen.current = false;
      }}
    >
      <span>{space?.name}</span>
      <ChevronDown />
    </button>
  );
}
