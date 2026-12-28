import { useState, type CSSProperties } from 'react';
import { isMac } from './platform';
import { isWeb } from './phone';
import { webGuide } from './WebGuide';
import { Marked } from './ui';

const desktopPages = [
  {
    title: '프로젝트를 만들고, 할 일을 담아요',
    mark: '프로젝트',
    short: '프로젝트',
    description: '큰 작업은 프로젝트로, 오늘 할 일은 업무로 나누세요.',
    steps: [
      ['프로젝트 만들기', '왼쪽 ‘프로젝트’ 옆 + 버튼을 누르고 이름과 색상을 정해 주세요.'],
      [
        '업무 추가하기',
        '프로젝트 옆 + 버튼으로 업무를 추가하세요. 마감일, 태그, 메모도 함께 적을 수 있어요.',
      ],
      [
        '완료하고 정리하기',
        '업무 완료 버튼으로 체크하고, 프로젝트의 ··· 메뉴에서 보관하거나 삭제할 수 있어요. 보관한 항목은 아카이브에서 다시 볼 수 있어요.',
      ],
    ],
    tip: '처음에는 빈 워크스페이스로 시작해요. 필요한 프로젝트만 직접 만들어 주세요. 프로젝트와 업무는 끌어서 순서를 바꾸고, 우클릭하면 수정·바로 시작·오늘 큐·구성 저장 메뉴가 열려요.',
  },
  {
    title: '할 일을 선택하고, 집중을 시작해요',
    mark: '집중',
    short: '시간 측정',
    description: '정해 둔 시간만큼, 또는 원하는 만큼 자유롭게 집중하세요.',
    steps: [
      [
        '업무 선택하기',
        '왼쪽에서 업무를 누르면 오른쪽에 업무 내용이, 아래쪽 타이머에 업무 이름이 나와요.',
      ],
      [
        '측정 방식 고르기',
        '뽀모도로는 1–240분을 지정해 카운트다운하고, 자율 측정은 제한 없이 시간을 측정해요. 시작·일시정지·종료 버튼으로 조절하세요.',
      ],
      [
        '기록 확인하기',
        '종료한 세션은 타임라인에 저장돼요. 상단 날짜로 지난 기록을 보고, 시간표 위 ‘기록 추가’로 빠진 시간을 입력할 수 있어요.',
      ],
    ],
    tip: `아래쪽 ‘미니 타이머’를 열면 다른 앱에서도 확인할 수 있어요. 미니 타이머는 평소에 작은 표시로 접혀 있고, 마우스를 올리면 펼쳐져요. 동시에 한 세션만 측정하며, 일시정지와 ${isMac ? 'Mac 잠자기' : 'PC 절전'} 시간은 제외돼요. 휴식 타이머·하루 목표·오늘 큐는 설정의 ‘공부 방식’에서 켜고, 쌓인 기록은 왼쪽 ‘통계’에서, 한 달의 마감과 계획은 ‘달력’에서 볼 수 있어요. 오른쪽 업무 이름을 누르면 다른 업무로 바로 바꿀 수 있어요.`,
  },
  isMac
    ? {
        title: '미리알림과 캘린더를 연결해요',
        mark: '캘린더',
        short: 'Apple 연동',
        description: '연동은 선택이에요. 연결하지 않아도 모든 집중 기록을 사용할 수 있어요.',
        steps: [
          [
            '이 Mac에서 접근 허용하기',
            '왼쪽 아래 ‘설정 및 연동 → Apple 접근 권한 연결’을 누르고 미리알림·캘린더 접근을 허용해 주세요.',
          ],
          [
            '목록을 선택하고 저장하기',
            '기본 미리알림 목록과 캘린더를 선택한 뒤 ‘저장하고 동기화’를 누르세요. ‘프로젝트별 미리알림 연동’에서 별도 목록과 프로젝트도 연결할 수 있어요.',
          ],
          [
            '업무와 일정 연결하기',
            '연결한 미리알림의 제목·메모·마감일·완료 상태는 양방향 반영돼요. 캘린더 일정은 타임라인에 표시되고, 업무 내용의 ‘작업 시간 예약’으로 일정을 만들 수 있어요.',
          ],
        ],
        tip: '각 Mac에서 직접 권한을 허용해야 해요. 집중 기록은 이 Mac에 저장되며, 다른 Mac으로 옮길 때는 설정의 ‘집중 기록 옮기기’를 사용하세요.',
      }
    : // Apple Reminders/Calendar are macOS-only. Windows explains the tray and local records instead.
      {
        title: '창을 닫아도 기록은 이어져요',
        mark: '기록',
        short: '트레이·보관',
        description: `${__APP_NAME__}는 작업 표시줄 트레이에서 계속 실행되고, 기록은 이 PC에 저장돼요.`,
        steps: [
          [
            '트레이에서 열고 끄기',
            `창을 닫아도 측정은 계속되고, 측정 중이면 미니 타이머가 나타나요. 트레이 아이콘을 누르면 다시 열리고, 우클릭 메뉴의 ‘${__APP_NAME__} 종료’로 완전히 끌 수 있어요.`,
          ],
          [
            '이 PC에 보관하기',
            '프로젝트와 집중 기록은 이 PC에만 저장돼요. ‘설정 → 저장 폴더’로 위치를 열 수 있고, 앱을 종료한 뒤 폴더를 복사하면 백업이 돼요.',
          ],
          [
            '워크스페이스를 나눠 새로 시작하기',
            '왼쪽 위 워크스페이스 이름을 누르면 빈 워크스페이스를 새로 만들 수 있어요. 지난 워크스페이스의 프로젝트와 기록은 그대로 남고, ‘설정 → 워크스페이스’에서 ZIP으로 내보내거나 지울 수 있어요.',
          ],
          [
            '다른 기기로 옮기기',
            `‘설정 → 집중 기록 옮기기’에서 종료한 세션을 파일로 내보내고, 다른 PC나 Mac의 ${__APP_NAME__}에서 가져와 합칠 수 있어요.`,
          ],
        ],
        tip: '트레이 아이콘이 안 보이면 작업 표시줄의 ‘숨겨진 아이콘 표시(∧)’를 확인하세요. Apple 미리알림·캘린더 연동은 macOS 전용이에요.',
      },
];

// A browser is told its own way around: a phone's when the window is a phone's width.
export const guidePages = isWeb ? webGuide(matchMedia('(max-width: 719px)').matches) : desktopPages;

const example = { '--pc': '#4f83cc' } as CSSProperties;

/** The part of the app a page is about, drawn small. The last page has none: it is not on screen. */
function Preview({ index }: { index: number }) {
  if (index === 0)
    return (
      <div className="guide-preview guide-list" aria-hidden="true">
        <p className="pc" style={example}>
          <i />내 프로젝트
          <b>＋</b>
        </p>
        <span>첫 번째 업무</span>
        <span className="done">완료한 업무</span>
      </div>
    );
  if (index === 1)
    return (
      <div className="guide-preview guide-bar pc" style={example} aria-hidden="true">
        <i>
          <svg viewBox="0 0 16 16">
            <path d="M3 0.5v15l12-7.5z" />
          </svg>
        </i>
        <div>
          <strong className="num">30:00</strong>
          <span>뽀모도로 · 시작</span>
        </div>
      </div>
    );
  return null;
}

export function GuidePage({ index }: { index: number }) {
  const page = guidePages[index];
  return (
    <section className="guide-page" aria-label={page.short}>
      <h2 tabIndex={-1}>
        <Marked text={page.title} word={page.mark} />
      </h2>
      <p className="guide-description">{page.description}</p>
      <Preview index={index} />
      <ol className="guide-steps">
        {page.steps.map(([title, body], i) => (
          <li key={title}>
            <span className="num">{i + 1}</span>
            <div>
              <h3>{title}</h3>
              <p>{body}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="guide-tip">{page.tip}</p>
    </section>
  );
}

export default function UsageGuide() {
  const [page, setPage] = useState(0);
  return (
    <div className="usage-guide">
      <nav className="guide-tabs segmented" aria-label="안내 항목">
        {guidePages.map((item, index) => (
          <button
            type="button"
            key={item.short}
            aria-pressed={page === index}
            onClick={() => setPage(index)}
          >
            {item.short}
          </button>
        ))}
      </nav>
      <GuidePage index={page} />
      {page < guidePages.length - 1 && (
        <button type="button" className="secondary guide-next" onClick={() => setPage(page + 1)}>
          다음: {guidePages[page + 1].short}
        </button>
      )}
    </div>
  );
}
