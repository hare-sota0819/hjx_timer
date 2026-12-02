# archive 개인정보처리방침

archive는 컴퓨터에서만 동작하는 집중 타이머 앱입니다. 운영자가 따로 두는 서버가 없고, 사용자의 데이터를 수집하거나 다른 곳으로 보내지 않습니다.

## 컴퓨터에 저장되는 것

- 프로젝트, 업무, 집중 기록, 시간 계획, 설정은 사용자의 컴퓨터에 있는 데이터 파일(Windows는 `%APPDATA%\archive`, macOS는 `~/Library/Application Support/archive`)에만 저장됩니다.
- 기록 내보내기 기능은 사용자가 고른 위치에 파일을 만들 뿐, 어디로도 전송하지 않습니다.

## Google 캘린더 연동

사용자가 **설정 → Google 캘린더**에서 직접 연결했을 때만 동작합니다.

- **요청하는 권한:** 구독 중인 캘린더 목록 보기(`calendar.calendarlist.readonly`), 일정 보기 및 수정(`calendar.events`).
- **읽는 것:** 캘린더 목록과, 과거 30일부터 앞으로 60일까지의 일정 제목·시간. 앱의 타임라인에 보여 주는 데만 쓰고, 화면을 그리는 동안 메모리에만 둡니다.
- **쓰는 것:** 사용자가 ‘Google 캘린더에도 넣기’를 켠 시간 계획만 일정으로 만듭니다. 그 계획을 앱에서 지우면 그 일정도 지웁니다. 다른 일정은 바꾸거나 지우지 않습니다.
- **로그인 정보:** Google이 발급한 갱신 토큰은 그 컴퓨터의 데이터 폴더에 운영체제의 암호화(Windows DPAPI, macOS 키체인)로 잠가 저장합니다. 앱과 Google 사이에서만 쓰이며 다른 곳으로 보내지 않습니다.
- **연결 해제:** 설정의 **연결 해제**를 누르면 Google에 접근 권한 취소를 요청하고 컴퓨터에 저장된 로그인 정보를 지웁니다. [Google 계정의 서드 파티 연결 페이지](https://myaccount.google.com/connections)에서도 언제든 취소할 수 있습니다.

Google API에서 받은 정보의 사용과 다른 앱으로의 전송은 [Google API 서비스 사용자 데이터 정책](https://developers.google.com/terms/api-services-user-data-policy)(제한적 사용 요구사항 포함)을 따릅니다. 받은 정보를 광고에 쓰거나 다른 사람에게 넘기지 않으며, 사람이 직접 읽지 않습니다.

## Apple 미리알림·캘린더 연동 (macOS)

macOS가 허용한 범위 안에서 그 Mac의 미리알림·캘린더와만 주고받으며, 다른 곳으로 보내지 않습니다.

## 문의

[GitHub 이슈](https://github.com/hare-sota0819/hjx_timer/issues) 또는 utormpt0819@gmail.com으로 연락해 주세요.

최종 수정: 2026년 12월 2일
