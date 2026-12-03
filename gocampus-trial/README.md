# 고캠퍼스 AI 맞춤 지문 체험 페이지

학부모가 자녀의 관심사와 학년을 고르면 AI가 바로 지문을 만들어 보여 주고, 결과 화면에서 1주일 무료체험 신청을 받는 페이지입니다.
신청 내역은 메인 사이트와 별개로 Google 스프레드시트에 기록됩니다.

- 체험 페이지 주소: `https://gocampusone.netlify.app/` (메인 사이트와 별도 Netlify 프로젝트)
- 메인 사이트: `https://gocampusedu.netlify.app/` (이 프로젝트를 배포해도 메인 사이트는 바뀌지 않음)
- 화면 흐름: ① 관심사 선택 → ② 구체적으로 입력 → ③ 학년 선택 → ④ 생성 중 → ⑤ 완성된 지문 + 신청 팝업

---

## 1. 폴더 구성

```
gocampus-trial/
├─ site/                           ← Netlify 공개 폴더 (체험 페이지)
│  ├─ index.html                   ← 화면 ①~⑤ + 신청 팝업
│  ├─ trial.css                    ← 메인 사이트와 같은 색·폰트
│  ├─ trial.js                     ← 화면 전환, 지문 요청, 지문 복사
│  ├─ apply-modal.js               ← 신청 팝업 입력 검증·제출
│  ├─ logo.png                     ← 상단 로고 (누르면 메인 사이트로 이동)
│  └─ og-image.png                 ← 체험 페이지 주소를 카카오톡 등으로 보낼 때 뜨는 미리보기 이미지 (1200×630)
├─ prompts/                        ← AI 프롬프트 (공개되지 않음, 서버 함수만 읽음)
│  ├─ passage-system.md            ← 지문 작성 규칙
│  ├─ passage-user.md              ← 요청마다 입력값이 채워지는 틀
│  ├─ grade-levels.json            ← 학년별 문단 수·분량·어휘 수준
│  └─ style-example.md             ← 문체 기준 예시 (판 구조론 샘플)
├─ netlify/functions/
│  ├─ generate-passage.mjs         ← POST /api/generate : AI 지문 생성
│  └─ submit-application.mjs       ← POST /api/apply    : 신청 내역 저장
├─ apps-script/
│  └─ Code.gs                      ← Google 스프레드시트에 붙여 넣을 코드
├─ netlify.toml
└─ package.json
```

## 2. 메인 사이트와 연결하기

메인 사이트(gocampusedu) 하단 '지문 체험하기' 섹션만 아래처럼 고치면 됩니다.

- 안내 문구: `자녀에게 제공될 샘플 지문과 문제들을 확인해 보세요` → `자녀에게 제공될 샘플 지문을 확인해 보세요`
- '바로 확인하기' 링크: `https://naver.me/5HyfAn8S` → `https://gocampusone.netlify.app/?utm_source=main`

```html
<a href="https://gocampusone.netlify.app/?utm_source=main" class="...기존 클래스...">바로 확인하기</a>
```

체험 페이지 주소가 바뀌면 `site/index.html`의 `og:url`, `og:image` 주소도 같이 바꿔 주세요.

## 3. Google 스프레드시트 연결

1. Google 드라이브에서 새 스프레드시트를 만듭니다. (예: `고캠퍼스 체험 신청`)
2. **파일 > 설정**에서 시간대를 `(GMT+09:00) 서울`로 바꿉니다.
3. **확장 프로그램 > Apps Script**를 열고, 기본 코드를 지운 뒤 `apps-script/Code.gs` 내용을 붙여 넣고 저장합니다.
4. 왼쪽 **프로젝트 설정(톱니바퀴)**에서
   - 시간대를 `Asia/Seoul`로 바꿉니다.
   - **스크립트 속성 추가**: `SHEET_SECRET` = 길고 임의적인 문자열 (예: 비밀번호 생성기로 만든 32자)
   - (선택) `NOTIFY_EMAIL` = 새 신청 알림을 받을 이메일
5. 편집기 위쪽에서 함수 `setup`을 선택하고 **실행**합니다. 권한 승인 창이 뜨면 허용합니다.
   → `신청내역` 시트가 만들어지고, 1년 지난 신청을 매일 새벽 3시에 지우는 작업이 예약됩니다.
6. **배포 > 새 배포 > 유형: 웹 앱**
   - 실행 계정: **나**
   - 액세스 권한: **모든 사용자**
   - 배포 후 나오는 웹 앱 주소(`https://script.google.com/macros/s/…/exec`)를 복사합니다.
   - 주소는 서버 환경 변수에만 넣기 때문에 외부에 노출되지 않고, `SHEET_SECRET`이 맞지 않으면 기록되지 않습니다.
7. 스프레드시트 공유는 담당자 계정에만 하고, '링크가 있는 모든 사용자' 공유는 꺼 둡니다.

> `Code.gs`를 수정한 뒤에는 **배포 > 배포 관리 > 수정(연필) > 버전: 새 버전**으로 다시 배포해야 반영됩니다.

## 4. Netlify 환경 변수

Netlify 사이트 설정 > **Environment variables**에 등록합니다.

| 이름 | 필수 | 값 |
|---|---|---|
| `ANTHROPIC_API_KEY` | 필수 | Claude API 키 (https://console.anthropic.com) |
| `SHEET_WEBHOOK_URL` | 필수 | 3-6에서 복사한 Apps Script 웹 앱 주소 |
| `SHEET_SECRET` | 필수 | 3-4에서 정한 값과 똑같이 |
| `ANTHROPIC_MODEL` | 선택 | 기본 `claude-haiku-5-5` (가장 빠름). 품질을 높이려면 `claude-sonnet-5-5` |
| `DAILY_LIMIT_PER_IP` | 선택 | 같은 IP의 하루 최대 생성 횟수, 기본 `10` |
| `IP_HASH_SALT` | 선택 | 임의 문자열 (IP를 그대로 저장하지 않기 위한 값) |

## 5. 배포

서버 함수가 있어서 **드래그 앤 드롭 배포로는 올라가지 않습니다.** 둘 중 하나로 배포해 주세요.

- **GitHub 연결**: 이 폴더를 GitHub 저장소에 올리고 Netlify 프로젝트에 연결하면, 푸시할 때마다 자동 배포됩니다.
- **Netlify CLI**:
  ```bash
  npm install
  npm install -g netlify-cli
  netlify login
  netlify link        # gocampus-trial 프로젝트 선택 (메인 gocampusedu 아님)
  netlify deploy --prod
  ```

로컬에서 미리 확인하려면 `netlify dev`를 실행한 뒤 `http://localhost:8888/`을 엽니다. (환경 변수는 `netlify link` 후 자동으로 불러옵니다)

### 실행 시간 제한

Netlify 일반 서버 함수는 약 10초가 지나면 중단됩니다. 지문 생성은 10초를 넘길 때가 많아서, `generate-passage.mjs`는 **스트리밍 응답**(실행 제한이 더 긴 방식)으로 결과를 보냅니다. AI 응답은 최대 25초(`AI_TIMEOUT_MS`)까지 기다립니다. 더 큰 모델로 바꾸거나 분량을 크게 늘려 '생성 시간이 길어지고 있어요' 오류가 잦아지면 모델·분량을 조정해 주세요.

## 6. 프롬프트 수정하기

`prompts/` 폴더의 파일만 고치고 다시 배포하면 됩니다. 코드는 건드리지 않아도 됩니다.

- **문체·구성·금지 규칙** → `passage-system.md`
- **학년별 분량** → `grade-levels.json` (`기타`는 `sameAs`에 적은 학년 기준을 따름)
- **문체 예시** → `style-example.md` (주제는 따라 하지 않고 문체만 참고하도록 되어 있음)
- **입력값 틀** → `passage-user.md` (`{{interest}}`, `{{detail}}`, `{{grade}}`, `{{paragraphs}}`, `{{chars}}`, `{{level}}` 사용 가능)

AI는 결과를 `submit_passage` 도구(제목 `title`, 문단 목록 `paragraphs`)로 제출하도록 되어 있습니다. `passage-system.md`의 "거절"과 "출력 형식" 부분은 바꾸지 말아 주세요.

## 7. 체험 횟수

- **1인 3회**: 브라우저 기준이며 `site/trial.js` 맨 위 `MAX_TRIALS`로 바꿀 수 있습니다.
- **같은 IP 하루 10회**: 남용 방지용 서버 제한입니다. 휴대폰 통신사·학교처럼 여러 사람이 같은 IP를 쓰는 경우가 있어서 1인 기준보다 넉넉하게 잡았습니다. `DAILY_LIMIT_PER_IP`로 바꿀 수 있습니다.
- 생성에 성공한 경우에만 횟수가 줄어듭니다.

## 8. 신청 시트 열 구성

| 신청일시 | 학생명 | 보호자 연락처 | 학년 | 관심사 | 관심사 상세 | 체험 지문 제목 | 신청 위치 | 유입 경로 | 개인정보 동의 | 처리 상태 | 메모 |
|---|---|---|---|---|---|---|---|---|---|---|---|

- **신청 위치**: `cta_main`(일반) / `cta_limit`(체험 3회 소진 후)
- **유입 경로**: `main`(메인 사이트), `direct`(직접 접속) 등. 주소 뒤에 `?utm_source=이름`을 붙이면 그 이름으로 기록됩니다 (예: 블로그 링크에 `?utm_source=blog`)
- **개인정보 동의**: 동의 일시 · 동의 문구 버전(`v1`). 동의 문구를 바꾸면 `apply-modal.js`의 `CONSENT_VERSION`을 `v2`로 올려 주세요.
- **처리 상태**: 접수 / 연락 완료 / Test 응시 / 체험 중 / 등록 / 보류 (드롭다운)
- 같은 연락처로 24시간 안에 다시 신청하면 기록하지 않고 '이미 신청이 접수되어 있어요'로 안내합니다.

## 9. 배포 전 확인

- [ ] 개인정보 동의 문구 최종 검토 (대상 학년 대부분이 만 14세 미만이라 보호자 동의 문장이 들어가 있어요)
- [ ] Apps Script 웹 앱 주소를 브라우저로 열었을 때 `{"ok":true,...}`가 보이는지
- [ ] 체험 페이지에서 지문 생성 → 신청까지 한 번 해 보고 시트에 기록되는지
- [ ] 카카오톡으로 체험 페이지 주소를 보내 미리보기 이미지가 뜨는지
