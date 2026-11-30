# 정적 화면 검수 artifact

Source commit: `345189ea34e1618ab4f64036484487018dff3fb3`

**이 브랜치는 DB 없는 화면 검수용 정적 산출물입니다. main 또는 행사 소스 브랜치에 병합하거나 Production으로 승격하지 마세요.** 승인 앱 소스 커밋과 별개이며 실제 인증·결제·리포트 저장을 제공하지 않습니다.

원본 `dist-december` 152개 파일을 그대로 복사한 뒤 HTML에 검수 bootstrap만 추가했습니다. 원본 앱·테스트·스크립트·export는 수정하지 않았습니다. 동영상 2개와 PDF.js·샘플별 페이지 자산을 보존합니다.

## 범위

실제 DB 연결 없음 / 실제 OAuth 없음 / Toss SDK·승인 없음 / 메일 없음. 실제 주문·결제·완료·이용권 발급 API는 모두 미검증 오류입니다. 결제 provider flags는 모두 false이고 공개 상품 표시만 true입니다. 성공 SDK stub, 가상 주문번호, 결제키 응답은 제공하지 않습니다.

로그인·쿠폰은 `sessionStorage`에만 보존되는 브라우저 가상 상태입니다. 실제 개인정보를 넣지 마세요. 유일한 auth.me 이메일은 `december-qa@example.invalid`입니다. 기간은 현재 브라우저 시각 기준 2026년 12월 KST, 쿠폰 금액은 기존 fixture parser가 shared 원본에서 추출했습니다.

`/review-reports.html`의 12·18·19쪽 PDF는 기존 로컬검증 가상예시이며 이 Preview 결제로 생성한 리포트가 아닙니다. 공개 sample-report의 기존 PDF.js와 상품별 페이지/샘플 자산은 유지하며 PDF fetch와 다운로드는 원래 공개 샘플 파일로 연결합니다. 공개 샘플은 개인 12·부부 18·부모자녀 17쪽으로 별도 검증 PDF와 구분합니다. API 다운로드 직접 진입은 403입니다.

## 방어 및 한계

fetch는 동일 origin의 명시적 tRPC fixture와 원본 정적 파일 GET/HEAD만 허용합니다. POST는 fixture 안에서만 응답하고 네트워크로 전달하지 않습니다. XHR·beacon·WebSocket·EventSource·service worker 등록·form 전송은 차단합니다. 외부 script는 CSP, 외부 anchor/window.open은 검수 안내로 차단합니다. 알려진 Kakao location.assign 경로는 Vercel 정적 로그인 페이지로 rewrite합니다. 서버/API/functions/crons/환경변수/키/고객 데이터는 포함하지 않습니다.

브라우저 CSP는 임의의 top-level location 이동 전체를 보장하지 못합니다. 따라서 이 링크를 신뢰된 인증·결제 환경으로 사용하지 말고, 어떤 기존 앱 안내 URL에도 개인정보를 넣지 마세요. 브라우저가 조작되거나 bootstrap이 제거되면 이 화면은 보안 경계가 아닙니다. API는 Vercel 정적 403 방어를 추가합니다.

Vercel 설정은 legacy `builds: [{src: "**/*", use: "@vercel/static"}]` 및 routes만 사용합니다. 운영 도메인·main·프로젝트 전역 설정 변경 없이 Preview로만 사용합니다.

## 이 artifact만의 로컬 smoke 결과

Chromium 390×844: 16/16 통과. 홈 고지/배너 → guest claim의 가상 로그인 rewrite → 쿠폰 세 종 → 각 정가/9,900·23,600·15,600원 → provider false 결제 disabled → reload 쿠폰 유지 → 기존 PDF.js iframe canvas → 별도 PDF 세 종 GET을 확인했습니다. 외부 API/Toss/메일/POST 네트워크 시도는 0입니다. 증거와 실행 스크립트는 배포 artifact 외부에 보관했습니다.

원본 SSR hydration React #418이 샘플 쿼리 직접 진입에서 관찰됐으나 UI는 복구됐습니다. 원본 export 수정 없이 재사용하는 범위이므로 해당 기존 현상은 남아 있습니다. 실제 휴대폰 실기기와 Toss 승인 검증은 아닙니다. Vercel 접속 확인 결과는 별도 배포 안내에 기록합니다.
