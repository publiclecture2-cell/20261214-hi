# 사랑 카드뉴스 편집기

1080×1350 카드 네 장을 편집합니다. 프로젝트는 D1의 `sarang_card_projects`에 저장합니다. R2의 `cards/` 아래에 업로드 이미지와 내려받기용 PNG를 저장합니다. `/admin`과 저장 API는 관리자 세션이 필요합니다.

## 운영 배포

운영 계정에서 `wrangler whoami`로 인증 상태를 확인합니다. 기존 Worker의 이름과 도메인 연결 방식, 기존 D1 데이터베이스와 R2 버킷을 확인합니다. `wrangler.production.example.toml`을 `wrangler.production.toml`로 복사해서 실제 설정을 입력합니다. 저장소가 없다면 운영 계정에서 D1과 R2를 만든 뒤 바인딩에 연결합니다.

실습실에서 정적 파일을 준비합니다.

```bash
python3 build_assets.py --site /workspace/newsroom-public --editor ../editor-static --examples ../card-news
```

GitHub 체크아웃의 `editor/`에서 준비할 때는 공개 홈페이지 루트와 체크아웃에 포함된 편집기 파일을 사용합니다.

```bash
python3 build_assets.py --site .. --editor static --examples examples
```

마이그레이션 대상과 Worker 이름을 확인하고 운영 D1에 적용합니다. 관리자 비밀번호는 Wrangler 시크릿 입력 프롬프트에서 설정합니다.

```bash
wrangler d1 migrations apply EDITOR_DB --config wrangler.production.toml --remote
wrangler secret put ADMIN_PASSWORD --config wrangler.production.toml
wrangler deploy --config wrangler.production.toml
```

배포 후 `/`에서 공개 기사를 연 다음, `/admin`에 로그인해 카드의 저장·재열기·PNG 내려받기를 확인합니다. 브라우저에서 로그아웃한 뒤 관리자 API가 `401`을 반환하는지 확인합니다.

## 로컬 확인

`wrangler.local.toml`은 로컬 D1과 로컬 R2용 설정입니다. `ADMIN_PASSWORD`가 든 개인 환경 파일을 만들고 `wrangler dev`의 `--env-file`로 전달합니다. 실습실의 일반 미리보기는 `/workspace/research-watch/server.py`와 같은 폴더의 `editor.py`, `editor-static/`, `card-news/`를 사용합니다.

미리보기 변경을 기존 실습실 서버에 반영할 때는 `preview/editor.py`를 `research-watch/editor.py`에, `static/`을 `research-watch/editor-static/`에, `examples/`의 PNG를 `research-watch/card-news/`에 복사합니다. `preview/integration.patch`는 서버와 편집실 메뉴의 연결을 담고 있습니다.
