# 여섯 칸 승부

## 내 컴퓨터에서 실행
1. Node.js 18 이상을 설치해요.
2. 이 폴더에서 `npm install` 후 `npm start`
3. 브라우저에서 http://localhost:3000 (창 2개를 열면 2인, 4개를 열면 4인 온라인 대전을 시험할 수 있어요)

같은 와이파이의 친구는 `http://내컴퓨터IP:3000` 으로 접속해요.

## 인터넷에 올리기 (GitHub → Render)
1. 이 폴더의 파일을 GitHub 저장소에 올려요 (`node_modules`는 제외).
2. Render에서 New → Web Service → 저장소 선택
3. Build Command: `npm install` / Start Command: `npm start`
4. 생긴 주소를 친구에게 보내면 돼요.

무료 플랜은 15분 동안 접속이 없으면 잠들고, 다시 깨어나는 데 1분 정도 걸려요.
서버가 다시 시작되면 진행 중인 게임과 방은 사라져요.

## 4인 대전
온라인에서만 할 수 있어요. 무작위로 정한 사람부터 시계 방향으로 돌고, 마지막까지 살아남은 사람이 이겨요.

## 파일
- `public/index.html` : 화면, 3D, AI 대전
- `server.js` : 접속, 랜덤 매칭, 방
- `game.js` : 온라인 대전 규칙

규칙을 바꿀 때는 `index.html`(AI 대전)과 `game.js`(온라인)를 둘 다 고쳐야 해요.

## 프레임
화면은 최대 120fps로 그려져요. 실제 프레임은 모니터 주사율과 그래픽 성능에 따라 달라요.
