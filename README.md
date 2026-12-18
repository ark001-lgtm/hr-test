# 학급 앱 시험판 (홈 화면 설치 · 휴대폰 알림)

학급 앱을 구글 Apps Script 로 만들 때, **아이폰 · 안드로이드 홈 화면 설치**와 **휴대폰 알림(웹 푸시)** 이 되는지 보는 시험판입니다. 학생 정보는 없습니다.

```
폰의 아이콘 → 앱 껍데기 (이 저장소, GitHub Pages) → 안에서 구글 Apps Script 화면 (gas/)
                     └ 알림 받기 등록 ─────────────▶ Apps Script 가 서명해서 알림을 보냄
```

- 껍데기 : `index.html` · `app.js` · `sw.js` · `manifest.webmanifest` · `icons/` — 데이터 없음, 비밀 값 없음
- Apps Script : `gas/` — 올리기는 School 저장소의 "학급 앱 시험판 (Apps Script)" 워크플로가 한다 (Apps Script 열쇠가 거기 있음)
- 알림 서명(VAPID) 열쇠는 Apps Script 가 처음 쓸 때 만들어 스크립트 속성에만 둔다
- 시험 : `npm test` (RFC 6979 시험값, Node crypto 로 서명 확인, 가짜 Apps Script)
- 아이콘 다시 만들기 : `npm run icons`
