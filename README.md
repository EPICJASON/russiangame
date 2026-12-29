# 러시안룰렛

## 내 컴퓨터에서 실행
1. Node.js 18 이상을 설치해요.
2. 이 폴더에서 `npm install` 후 `npm start`
3. 브라우저에서 http://localhost:3000

## 인터넷에 올리기 (GitHub → Render)
1. 아래 파일을 GitHub 저장소에 올려요 (`node_modules`는 제외).
2. Render에서 New → Web Service → 저장소 선택
3. Build Command: `npm install` / Start Command: `npm start`

무료 플랜은 15분 동안 접속이 없으면 잠들고, 깨어나는 데 1분 정도 걸려요.
서버가 다시 시작되면 진행 중인 게임은 사라져요.

## 로비
- 컴퓨터: WASD 이동, 마우스로 끌어 둘러보기, E 앉기, Shift 달리기
- 휴대폰: 화면 왼쪽을 밀어 이동, 오른쪽을 밀어 둘러보기, 테이블을 누르면 앉기
- 2인 테이블 4개, 4인 테이블 4개. 처음 앉은 사람이 방장이고, 그 사람부터 시계 방향으로 돌아요.
- 방장은 AI 추가, 일반전/데스매치 선택, 비밀번호 잠금을 할 수 있어요.

## 파일
- `public/index.html` : 로비, 게임 화면
- `server.js` : 접속, 테이블, 게임 진행
- `game.js` : 규칙
- `bot.js` : AI 좌석의 판단

서버 없이 `index.html`만 열어도 AI와의 2인전·4인전을 할 수 있어요. 오프라인 4인전용으로 `index.html` 안에 `game.js`, `bot.js`가 그대로 들어 있으니, 규칙을 고치면 양쪽을 함께 고쳐야 해요.
