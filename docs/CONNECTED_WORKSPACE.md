# Connected Workspace — PILOT × WANN Planner 공통 명세

이 문서는 `pastry-pilot`과 `wann-planner` 두 저장소에 같은 내용으로 둔다. 한쪽을 고치면 다른 쪽도 같은 PR 묶음에서 고친다.

## 1. 구조

Thought Library가 상위 작업 환경이고 Moodboard, Mindmap, Value Matrix는 그 안의 작업 도구다. 레이아웃 기준은 WANN Thought Library, 캔버스 편집 기준은 PILOT 보드다.

| 영역 | 내용 |
|---|---|
| 왼쪽 | Inbox, All Items, Graph View, Themes, Pinned, Recent, Forgotten, Sources, Archive, Workspace Tools, 검색과 필터 |
| 중앙 | 선택한 자료의 편집기 또는 Graph View |
| 오른쪽 | 연결된 노트, 보드, 작업, Backlinks, Themes, Tags, Sources, 속성 |

진입 메뉴는 PILOT `DESIGN BOARD`(`/design-moodboard`), WANN `Thought Library`(`/thoughts`)를 유지한다.

## 2. 데이터 소유권

- 사업 노트와 보드는 SHCS 프로젝트, 개인과 가족 노트와 보드는 WANN 프로젝트에만 저장한다. 서로 복제하지 않는다.
- Planner 작업의 원본은 항상 WANN `planner_tasks`다. 다른 곳에는 작업 ID만 저장하고 상태는 매번 읽는다.
- 권한: PILOT은 `auth.uid() = user_id`, WANN은 여기에 `is_household_member`를 더한다.
- 노트 이미지는 두 프로젝트 모두 비공개 버킷 `thought-images`의 `{user_id}/...` 경로에 저장한다. PILOT의 공개 버킷 `order-moodboards`에는 넣지 않는다.
- PILOT `knowledge_entries`, `reference_entries`는 검증된 지식용으로 그대로 둔다.

## 3. 데이터 모델

두 DB에서 테이블과 컬럼 이름이 같다.

| 구분 | 테이블 | PILOT | WANN |
|---|---|---|---|
| 노트 | `thought_*` 8개, RPC `thought_list_notes` | Phase 1에서 추가 | 있음 |
| 보드 | `design_moodboards`, `design_moodboard_items` | 있음 | Phase 2에서 추가(이미지는 비공개 버킷 `design-board-images`) |
| 연결 | `workspace_links` | Phase 3 | Phase 3 |
| 보드의 Theme, Tag | `design_board_themes`, `design_board_tags` | Phase 3 | Phase 3 |
| 자료의 Theme | `thought_source_themes` | Phase 3 | Phase 3 |
| 보드 상태 | `design_moodboards`의 `pinned`, `archived`, `in_progress`, `last_opened_at`, `content_version` | Phase 3 | Phase 3 |

### 연결의 단일 원본

- 노트와 노트: 기존 `thought_note_links`만 사용한다.
- 노드나 카드와 작업: 기존 보드 JSON의 `meta.taskIds`만 사용한다. 새 테이블로 옮기지 않는다.
- 노트와 보드(노드, 카드, 아이템 포함), 노트와 작업, 보드 전체와 작업: `workspace_links`.
- `workspace_links`는 `note_id`, `board_id`, `task_id`를 따로 두고 노트와 보드에는 `(id, user_id)` 복합 외래키를 건다. 다른 소유자의 자료는 연결할 수 없고, 연결을 지워도 원본은 남는다.
- 보드 안의 세부 요소는 JSON의 기존 ID(`element_id`)로 가리킨다. 요소가 사라지면 연결은 남겨 두고 "보드에서 지워짐"으로 표시한다. 실행 취소로 요소가 돌아오면 연결도 다시 보인다.
- 같은 연결을 두 번 만들어도 한 줄만 남는다. 연결 해제는 연결 줄만 지운다.
- Moodboard에 놓은 노트 이미지는 `thought-image:<경로>`로 원본을 가리킨다. 파일을 복사하지 않으므로 PILOT의 공개 버킷에 올라가지 않는다. 배경 제거는 새 파일을 만들기 때문에 이 이미지에는 제공하지 않는다
- 화면의 제목은 항상 원본에서 읽으므로 제목을 바꿔도 연결이 유지된다.

### 진행 상태와 잊은 생각

- In Progress는 사용자가 직접 정한 상태 또는 연결된 작업의 실제 상태로만 판단한다. 수정일로 추정하지 않는다.
- 마지막으로 본 날은 `last_opened_at`, `updated_at`, `created_at` 중 가장 늦은 날이다. Recent와 Forgotten은 이 날짜로 나누고, 기간은 사용자가 고른다.
- 보드를 열면 `last_opened_at`만 저장한다. 내용, 버전, 수정일은 바뀌지 않는다.
- 노트 체크리스트, Goal Board 진행률, Planner 작업 진행률은 서로 다른 이름으로 표시한다.

## 4. 유지해야 하는 동작

- 딥링크 `/design-moodboard?board=&node=&tab=`. Planner 작업에 저장된 주소이므로 바꾸지 않는다. `tab`이 없으면 Moodboard다.
- `sync-work-session-to-planner`의 `mindmap` 동작(get, search, create, complete)과 중복 생성 방지 규칙(링크 주소와 제목).
- 보드 전체에서 만든 작업은 `?board=&tab=`, 노트에서 만든 작업은 `?note=`로 돌아온다.
- Mindmap과 Value Matrix는 불러온 `content_version`이 그대로일 때만 저장한다. 다르면 저장을 멈추고 사용자가 어느 쪽을 남길지 고른다.
- 노트의 `[[uuid]]` 저장 형식, 빠른 기록 단축키 Ctrl/⌘+Shift+K.
- 보드 JSON의 모르는 필드는 지우지 않는다.

## 5. 공유 파일

별도 저장소나 패키지는 만들지 않는다. 두 앱의 빌드와 배포가 분리되어 있어 파일을 같게 유지하는 편이 안전하다.

- `src/components/thoughts`, `src/lib/thoughts`, `src/components/boards`, `src/lib/boards`는 두 저장소에서 같은 파일이다.
- 앱마다 다른 파일은 세 개뿐이다. `lib/thoughts/config.ts`(경로, 이름, 화면 높이), `lib/boards/backend.ts`(테이블 조회, 이미지 저장), `lib/boards/planner.ts`(Planner 작업 접근).
- 한쪽을 고치면 다른 쪽에 같은 파일을 복사하고 `scripts/check-shared-workspace.sh ../<다른 저장소>`로 확인한다.
- PILOT의 타입 검사가 더 엄격하므로 공유 파일은 PILOT에서도 통과해야 한다.
- PILOT 오더 무드보드(`OrderMoodboardSection`)도 같은 캔버스를 쓴다. 캔버스를 고치면 오더 화면도 확인한다.

## 6. 데이터 보존과 복구

1. 모든 마이그레이션은 추가만 한다. 기존 테이블의 행, JSON, Storage 경로를 바꾸지 않는다.
2. 운영 DB를 바꾸기 전에 해당 테이블을 내보내고, 행 수와 내용 해시를 기록한다. 자동 백업에 의존하지 않는다.
3. 적용 직후 행 수와 해시를 다시 비교한다. 다르면 멈추고 원인을 확인한다.
4. 문제가 생기면 먼저 앱을 되돌린다. 새 테이블은 남겨 둬도 기존 기능에 영향이 없다.
5. 새 테이블을 지우는 롤백 SQL은 사용자가 승인한 뒤에만 실행한다.

### 확인된 위험

| 위험 | 대응 |
|---|---|
| 기존 Mindmap과 Value Matrix는 열기만 해도 전체 JSON을 다시 저장했고, 수정 직후 화면을 옮기면 마지막 수정이 빠질 수 있었다. | 고쳤다(`use-autosave.ts`). 내용이 바뀐 때만 저장하고 화면을 떠날 때 남은 수정을 저장한다. |
| 같은 보드를 두 창에서 고치면 나중 저장이 앞 저장을 덮는다. | 고쳤다(`save.ts`, `content_version`). Moodboard는 아이템마다 따로 저장하므로 해당하지 않는다. |
| 보드 삭제는 안의 내용까지 바로 지운다. | 보드에 Archive와 복원을 추가했다. DELETE는 확인을 거친 뒤에만 지운다. |
| PILOT 보드 이미지는 공개 버킷에 있다. | 기존 경로는 보존한다. WANN 보드 이미지는 처음부터 비공개 버킷을 쓴다. |
| PILOT은 main에 합치면 앱이 바로 배포되고 DB 변경은 별도 승인을 기다린다. | 새 테이블이나 컬럼이 없어도 노트와 보드는 계속 열리고 연결 기능만 숨겨진다. |

## 7. 단계와 상태

| 단계 | 내용 | 상태 |
|---|---|---|
| 0 | 코드와 DB 조사, 명세 | 완료 |
| 1 | PILOT에 Thought Library | 운영 중(2026-12-29) |
| 2 | WANN에 보드 3종, 공유 파일 일치 | 운영 중(2026-12-29) |
| 3 | 양방향 연결, Theme에 모든 자료 소속, 동시 편집 보호 | 운영 중(2026-12-29) |
| 4 | 통합 Graph View, Recent, Forgotten Thoughts, In Progress | 운영 중(2026-12-29) |
| 5 | 두 앱 비교 테스트와 회귀 테스트 | 모의 데이터로 완료. 운영 환경은 6단계에서 확인 |
| 6 | 배포와 운영 확인 | 배포, 자료 대조, 권한 확인 완료. 로그인한 화면 확인 남음 |

## 8. 테스트 기준

두 앱에서 같은 항목을 확인한다.

| 항목 | PILOT | WANN |
|---|---|---|
| 빠른 기록, 노트 열기, 연결 패널 | 모의 데이터로 통과 | 기존 기능 |
| 연결 없는 노트가 Graph에 보임 | 모의 데이터로 통과 | 기존 기능 |
| 보드 딥링크 3종, 뒤로 가기 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 보드를 열어도 노드와 선이 그대로 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 보드를 열기만 하면 저장하지 않음, 수정 직후 나가도 저장됨 | 열기만 확인 | 모의 데이터로 통과 |
| 노드에서 Planner 작업 생성과 되돌아오는 링크 | 서버 함수는 배포 후 확인 | 모의 데이터로 통과 |
| 다른 소유자의 읽기, 연결, 업로드 차단 | 임시 DB로 통과 | 임시 DB로 통과(보드) |
| 한글과 영어 부분 검색 | 임시 DB로 통과 | 기존 기능 |
| 390px 모바일에서 가로 넘침 없음 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 노트를 새 노드, 기존 카드, 아이템에 연결하고 양쪽에서 이동 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 노드 아이디어를 새 노트로 만들고 바뀐 제목이 노드에 보임 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 노트 이미지를 복사 없이 Moodboard에 놓음 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 보드와 노트에 작업 연결, 중복 없음, 해제해도 작업 유지 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| Theme에 보드, 자료, 작업 표시. 보드 보관과 복원 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 두 창에서 같은 보드를 고쳐도 앞의 저장이 남음 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 새 테이블이 없을 때 노트와 보드가 열림 | 모의 데이터로 통과 | 같은 코드 |
| Graph에 노트, 보드, 연결된 작업만 표시. 보드 세부 요소는 펼칠 때만 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| Graph 보기 7가지, 종류와 Theme 필터, 제목 검색, 이름 숨기기 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 클릭 강조, 더블클릭으로 원본 열기, Local graph, 뒤로 가면 위치와 필터 유지 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| Recent, Forgotten, In Progress 목록에 보드 포함 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| Graph에서 Planner 작업 열기 | 주소와 새 창만 확인 | 모의 데이터로 통과 |
| 위키 링크 자동완성, 새 노트로 옮기기, 이름을 바꿔도 연결 유지 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 체크리스트, 연결된 목표 진행률, 실행 취소, 자동 저장 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 노트 이미지가 비공개 저장소로 감 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 유형, Theme, 하위 Theme, Tag, Source 인용과 해석, 관계 설명 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 본문 검색, Pin, Archive와 복원, 삭제 확인, Focus mode | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 보드 추가, 복제, 이름 변경, 삭제. 노드, 카드, 메모 추가 뒤 기존 내용 유지 | 모의 데이터로 통과 | 모의 데이터로 통과 |
| 다른 계정으로 읽으면 노트, 보드가 0개 | 운영 DB에서 읽기로 확인 | 운영 DB에서 읽기로 확인 |
| 배포 뒤 기존 자료가 백업과 같음, 새 테이블 권한 | 운영 DB에서 확인 | 운영 DB에서 확인 |
| 로그인한 화면에서 사용 | 사용자 확인 필요 | 사용자 확인 필요 |

## 9. Graph View

- 노드는 노트(원, 노트 유형 색), 보드 3종(사각형과 아이콘), 연결된 Planner 작업(빈 상자 또는 체크)이다. 보드 안의 노드, 카드, 아이템은 그 보드를 펼쳤을 때만 보인다.
- 작업은 이 작업 공간에 연결된 것만 읽는다. 플래너에서 지워진 작업은 그리지 않는다.
- 선은 `thought_note_links`, `workspace_links`, 보드 JSON의 `meta.taskIds`에서 만든다. 그래프는 아무것도 저장하지 않는다.
- 보기: All Workspace(기본), All Thoughts, Unlinked, Recent, Forgotten, In Progress, Pinned. 여기에 Theme, Tag, 종류, 노트 유형, 보관 자료 필터를 더한다.
- 클릭은 선택과 강조, 더블클릭이나 선택한 항목을 다시 누르면 원본을 연다. 필터, 확대, 위치는 앱을 닫을 때까지 기억한다(`lib/thoughts/graph-state.ts`).
- 규칙은 `lib/thoughts/graph.ts`에 있고 PILOT `tests/workspace-graph.test.mjs`로 확인한다.
- Planner 작업 주소는 WANN `/?task=<id>`다. 플래너 첫 화면에서 그 작업의 수정 창을 연다.
