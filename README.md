# Good\_ETC

웹 기반 유틸리티 워크벤치, 멀티플레이어 미니게임 서버, 그리고 데스크톱 브라우저 호스트 및 보안 점검 도구를 하나로 통합한 올인원(All-in-One) 개발·유틸리티 프로젝트입니다.

\---

## 주요 기능 및 구성

### 1\. 웹 워크벤치 \& 생산성 도구 (`app/`)

브라우저에서 즉시 실행 가능한 다양한 개발·운영 보조 도구를 제공합니다.

* **API Tester (`app/tools/api-tester.js`)**: HTTP/API 요청 전송, 후보 페이로드 순차 검증, 응답 스펙 비교(Diff) 및 안전 상한 기반 회귀 테스트 워크벤치
* **Data Studio (`app/tools/data-studio.js`)**: 구조화 데이터 조회·가공·변환 유틸리티
* **Dev Tools (`app/tools/dev-tools.js`)**: 인코딩/디코딩, 포맷터, 개발자용 보조 유틸리티 모음
* **LAN Center (`app/tools/lan-center.js`)**: 로컬 네트워크 환경 내 기기 연결 및 허브 파일 전송 지원
* **Log Workbench (`app/tools/log-workbench.js`)**: 로그 파싱, 필터링 및 패턴 분석 도구
* **Markdown (`app/tools/markdown.js`)**: 마크다운 실시간 작성 및 미리보기 에디터
* **Ollama Chat (`app/tools/ollama-chat.js`)**: 로컬 LLM(Ollama) 연동 대화형 인터페이스
* **WPF Workbench (`app/tools/wpf-workbench.js`)**: UI/레이아웃 프로토타이핑 및 테스트 보조 도구
* **Screensaver (`app/tools/screensaver.js`, `screensaver/`)**: 3D/웹 기반 인터랙티브 스크린세이버 및 BGM 재생 지원
* **Dashboard \& Core (`app/widgets/`, `app/core/`)**: 통합 대시보드 위젯, 상태 관리, 컨텍스트 메뉴 및 공통 UI 컴포넌트

### 2\. 멀티플레이어 게임 허브 (`game/`)

웹 브라우저와 Python 백엔드를 결합한 실시간 웹 게임 모듈입니다.

* **게임 모드**: 디펜스(`defense.js`), 포트리스(`fortress.js`), 파티 게임(`party.js`), RPG(`rpg.js`) 등
* **게임 서버 (`game/server.py`)**: 로비 매칭, 방 관리, 실시간 상태 동기화 처리

### 3\. Python 데스크톱 런처 \& 보안 진단 (`pylauncher/`)

로컬 데스크톱 환경에서의 실행 편의성과 보안 점검 기능을 제공합니다.

* **Launcher \& Browser Host (`launcher.py`, `browser\_host.py`)**: 전용 데스크톱 창 구동 및 로컬 브리지 호스트
* **Security Audit (`security\_audit.py`)**: 웹/로컬 엔드포인트 대상 설정·헤더·보안 취약점 점검 모듈
* **Inspector \& Media Studio (`pylauncher/assets/`)**: 내장 인스펙터 및 미디어 스튜디오 인터페이스

\---

## 디렉터리 구조

```text
Good\_ETC/
├── index.html                  # 메인 웹 애플리케이션 진입점
├── package.json                # Node.js 의존성 및 스크립트 설정
├── docker-compose.yml          # 컨테이너 기반 통합 실행 설정
├── render.yaml                 # 배포 환경 구성 파일
├── setup-lan-windows.bat       # Windows LAN 환경 초기 설정 스크립트
├── error\_knowledge\_base.json   # 오류 패턴 및 트러블슈팅 지식 베이스
├── app/                        # 웹 워크벤치 코어, 스타일, 도구, 위젯
│   ├── core/
│   ├── styles/
│   ├── tools/
│   └── widgets/
├── game/                       # 멀티플레이어 웹 게임 클라이언트 및 Python 서버
├── pylauncher/                 # 데스크톱 런처, 브라우저 호스트, 보안 감사 도구
│   └── assets/
├── screensaver/                # 3D/웹 스크린세이버 리소스 및 오디오
├── nginx/                      # 리버스 프록시 및 정적 서빙 설정
├── tools/                      # 코드 포맷팅 및 정적 유효성 검증 스크립트
└── tests/                      # 단위(unit) 및 통합(integration) 테스트 스위트
```

\---

## 시작하기

### 사전 요구 사항

* **Node.js** (테스트 및 정적 검증 스크립트 실행용)
* **Python 3.10+** (게임 서버 및 `pylauncher` 실행용)
* *(선택)* **Docker \& Docker Compose**, **Ollama** (로컬 LLM 연동 시)

### 1\. 환경 변수 설정

`.env.example` 파일을 복사해 `.env` 파일을 생성한 뒤 환경에 맞게 값을 수정합니다.

```bash
cp .env.example .env
```

### 2\. 웹 워크벤치 및 게임 서버 실행

Python 환경에서 게임/백엔드 서버를 실행하거나, `docker-compose`를 통해 전체 서비스를 구동할 수 있습니다.

```bash
# Python 기반 게임 서버 실행 예시
python game/server.py

# 또는 Docker Compose를 이용한 전체 스택 실행
docker-compose up -d --build
```

### 3\. 데스크톱 런처 실행 (`pylauncher`)

Windows 환경에서 전용 브라우저 호스트 및 보안 점검 도구를 실행하려면 `pylauncher`를 사용합니다.

```bash
python pylauncher/launcher.py
```

\---

## 테스트 및 코드 검증

프로젝트에는 JavaScript 및 Python 모듈을 검증하기 위한 단위/통합 테스트와 정적 검증 스크립트가 포함되어 있습니다.

```bash
# Node.js 기반 단위/통합 테스트 실행
npm test

# Python 단위 테스트 (브라우저 호스트 및 보안 감사 모듈)
python -m unittest discover -s tests/unit -p "test\_\*.py"
```

\---


## 개발 후 실행하기 ---------------
## 프로세스 트리 전체 강제 종료
taskkill /F /T /IM GoodETC_Launcher.exe 2>$null
Start-Sleep -Seconds 2

## 잔여 폴더 삭제 후 재빌드
Remove-Item -LiteralPath "C:\Good_ETC\pylauncher\dist\GoodETC_Launcher" -Recurse -Force
.\pylauncher\build.ps1

## 보안 및 운영 주의사항

* **허용된 대상만 점검**: `api-tester.js`와 `pylauncher/security\_audit.py`는 본인 소유의 로컬·개발·스테이징 환경 검증을 목적으로 설계되었습니다. 사전 허가되지 않은 외부 시스템에 대한 스캔이나 대량 요청은 금지됩니다.
* **민감정보 보호**: `.env` 파일 및 API 토큰, 세션 쿠키, 내부 인증 정보는 저장소에 커밋하지 않도록 주의하세요.

\---

## 라이선스

이 프로젝트의 라이선스 정책은 저장소 내 개별 모듈 및 서드파티 에셋(`screensaver/\*/LICENSE`)의 안내를 따릅니다.

