import { useState } from 'react';
import { isMac, keyLabel } from './platform';

export const guidePages = [
  {
    title: '프로젝트를 만들고, 할 일을 담아요',
    short: '프로젝트',
    description: '큰 작업은 프로젝트로, 오늘 할 일은 업무로 나누세요.',
    steps: [
      [
        '프로젝트 만들기',
        '왼쪽 아래 ‘+ 프로젝트 추가’를 누르고 이름과 도형을 정해 주세요. 색은 골라도 되고 안 골라도 돼요.',
      ],
      [
        '업무 추가하기',
        '프로젝트 옆 + 버튼이나 위쪽 ‘+ 새 업무’로 추가하세요. 중요도(꼭·보통·여유되면), 기간이나 마감일, 태그, 단계, 메모를 함께 적을 수 있어요.',
      ],
      [
        '완료하고 정리하기',
        '‘업무 완료’로 끝내고, 프로젝트의 ··· 에서 보관하거나 삭제할 수 있어요. 보관한 항목은 ‘보관한 업무’에서 다시 볼 수 있어요.',
      ],
    ],
    tip: '처음에는 빈 작업공간으로 시작해요. 필요한 프로젝트만 직접 만들어 주세요.',
  },
  {
    title: '할 일을 선택하고, 집중을 시작해요',
    short: '시간 측정',
    description: '정해 둔 시간만큼, 또는 원하는 만큼 자유롭게 집중하세요.',
    steps: [
      [
        '업무 선택하기',
        '왼쪽에서 업무를 누르면 오른쪽에 집중 타이머가 열려요. 타이머 위의 업무 이름을 누르면 같은 프로젝트의 다른 업무를, 프로젝트 이름을 누르면 다른 프로젝트의 업무를 그 자리에서 고를 수 있어요.',
      ],
      [
        '측정 방식 고르기',
        '뽀모도로는 1–240분을 지정해 카운트다운하고, 자율 측정은 제한 없이 시간을 측정해요. 다른 업무를 눌러도 측정은 멈추지 않아요. 바꾸려면 ‘이 업무로 전환해 시작’을 누르세요.',
      ],
      [
        '기록 확인하기',
        '종료한 세션은 타임라인에 저장돼요. 날짜 옆 ‹ › 로 지난 기록을 보고, 타임라인 아래 ‘+ 기록 추가’로 빠진 시간을 입력할 수 있어요.',
      ],
    ],
    tip: `상단 ‘미니 타이머’를 열면 다른 앱에서도 확인할 수 있어요. 미니 타이머의 색 네모는 프로젝트를, 업무 이름은 같은 프로젝트의 다른 업무를 바로 골라 시작하고, 가장자리나 모서리를 창처럼 끌면 크기와 모양이 바뀌어요. 동시에 한 세션만 측정하며, 일시정지와 ${isMac ? 'Mac 잠자기' : 'PC 절전'} 시간은 제외돼요. 하루 목표와 휴식 타이머는 설정에서 정하고, 오늘 할 순서는 ‘모든 업무’의 오늘 큐에, 한 달 일정은 ‘달력’에, 쌓인 기록은 ‘통계’에서 볼 수 있어요. 새 버전이 나오면 상단에 ‘새 버전 적용’ 버튼이 떠요.`,
  },
  isMac
    ? {
        title: '미리알림과 캘린더를 연결해요',
        short: 'Apple 연동',
        description: '연동은 선택이에요. 연결하지 않아도 모든 집중 기록을 사용할 수 있어요.',
        steps: [
          [
            '이 Mac에서 접근 허용하기',
            '오른쪽 위 ‘설정 및 연동 → Apple 연동 → Apple 접근 권한 연결’을 누르고 미리알림·캘린더 접근을 허용해 주세요.',
          ],
          [
            '목록을 선택하고 저장하기',
            '기본 미리알림 목록과 캘린더를 선택한 뒤 ‘저장하고 동기화’를 누르세요. ‘프로젝트별 미리알림 연동’에서 별도 목록과 프로젝트도 연결할 수 있어요.',
          ],
          [
            '업무와 일정 연결하기',
            '연결한 미리알림의 제목·메모·마감일·완료 상태는 양방향 반영돼요. 캘린더 일정은 타임라인에 표시되고, 타이머 아래 ‘작업 시간 예약’으로 일정을 만들 수 있어요.',
          ],
        ],
        tip: '각 Mac에서 직접 권한을 허용해야 해요. 집중 기록은 이 Mac에 저장되며, 다른 Mac으로 옮길 때는 설정의 ‘기록과 저장’을 사용하세요.',
      }
    : // Apple Reminders/Calendar are macOS-only. Windows explains the tray and local records instead.
      {
        title: '창을 닫아도 기록은 이어져요',
        short: '트레이·보관',
        description: 'archive는 작업 표시줄 트레이에서 계속 실행되고, 기록은 이 PC에 저장돼요.',
        steps: [
          [
            '트레이에서 열고 끄기',
            '창을 닫아도 측정은 계속되고, 측정 중이면 미니 타이머가 나타나요. 트레이 아이콘을 누르면 다시 열리고, 우클릭 메뉴의 ‘archive 종료’로 완전히 끌 수 있어요.',
          ],
          [
            '이 PC에 보관하기',
            '프로젝트와 집중 기록은 이 PC에만 저장돼요. ‘설정 → 기록과 저장 → 저장 폴더 열기’로 위치를 열 수 있고, 앱을 종료한 뒤 폴더를 복사하면 백업이 돼요.',
          ],
          [
            '다른 기기로 옮기기',
            '‘설정 → 기록과 저장’에서 종료한 세션을 파일로 내보내고, 다른 PC나 Mac의 archive에서 가져와 합칠 수 있어요.',
          ],
        ],
        tip: '트레이 아이콘이 안 보이면 작업 표시줄의 ‘숨겨진 아이콘 표시(∧)’를 확인하세요. Apple 미리알림·캘린더 연동은 macOS 전용이에요.',
      },
  {
    title: '손이 덜 가게 써요',
    short: '단축키·편집',
    description: '자주 하는 일은 키 하나, 클릭 한 번으로 끝나요.',
    steps: [
      [
        '단축키',
        `${keyLabel('B')} 프로젝트 목록 여닫기 · ${keyLabel('N')} 새 업무 · ${keyLabel('K')} 검색 · ${keyLabel('E')} 선택한 업무 수정 · ${keyLabel('P')} 업무 바꾸기 · ${keyLabel('1')}–${keyLabel('5')} 화면 전환 · ${keyLabel(',')} 설정`,
      ],
      [
        '목록 정리하기',
        '프로젝트와 업무를 끌어서 순서를 바꾸세요. 우클릭하면 수정·완료·보관·옮기기가 나와요. 목록 위 ‘정렬’에서 마감순·이름순을 고를 수 있고, 직접 옮기면 그때부터는 옮긴 순서가 남아요. 프로젝트를 우클릭해 ‘구성 저장’을 해 두면 비슷한 프로젝트를 만들 때 업무와 단계를 그대로 불러올 수 있어요.',
      ],
      [
        '기간과 단계',
        '달력에서 날짜를 누르면 마감일, ‘시작’을 누르고 고르거나 날짜를 끌면 기간이 돼요. 단계는 Enter로 다음 단계, Shift+Enter로 줄을 바꿔 쓰고, 타이머의 ‘단계’에서 지금 하는 단계를 골라 두면 기록에 남아요.',
      ],
    ],
    tip: '입력 창을 저장하지 않고 닫아도 쓰던 내용은 보관돼요. 다시 열면 이어서 쓸 수 있어요.',
  },
];

export function GuidePage({ index }: { index: number }) {
  const page = guidePages[index];
  return (
    <section className="guide-page" aria-label={page.short}>
      <h2 tabIndex={-1}>{page.title}</h2>
      <p className="guide-description">{page.description}</p>
      <ol className="guide-steps">
        {page.steps.map(([title, body], i) => (
          <li key={title}>
            <span>{i + 1}</span>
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
      <nav className="guide-tabs" aria-label="안내 항목">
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
        <button type="button" className="guide-next" onClick={() => setPage(page + 1)}>
          다음: {guidePages[page + 1].short} ›
        </button>
      )}
    </div>
  );
}
