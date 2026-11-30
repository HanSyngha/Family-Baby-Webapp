# AI 검색 — 스택 계획 (2026-11-30)

"설이 산책 영상"처럼 말로 검색하면 관련 사진·영상이 관련도 순으로 바로 뜨게 한다. 대상은 family 갤러리.

## 결론 (추천 스택)

무거운 일은 **미리** 하고, 검색할 때는 **가벼운 계산만** 한다.

- **인덱싱(업로드 시점 + 1회 백필)**: NAS 컨테이너가 사진은 768px, 영상은 360p 축소본을 만들어 **Gemini API(Flash)** 에 가족 맥락 프롬프트와 함께 보낸다. 신규 업로드는 즉시 처리하고, 백필은 Batch API로 돌린다. 받은 구조화 JSON(요약·인물·장소·행동·대사·태그·"찾을 때 쓸 말")을 저장하고 **Gemini 임베딩**으로 벡터화한다.
- **검색 경로(LLM 호출 0회)**: 질의 → 규칙 파서(영상/사진·인물 별칭·날짜) → 두 검색을 병렬로 돌린다.
  - 질의 임베딩 1회(캐시) + 메모리 내 벡터 전수 비교
  - SQLite FTS5 **2-gram** 키워드 검색

  두 결과를 RRF로 합치고, 권한 필터를 적용한 뒤 기존 300px 썸네일로 그리드를 그린다.
- **저장소**: 새 파일 `data/search.db`(파생 데이터라 지워도 재생성 가능)를 같은 연결에 `ATTACH`한다. 기존 테이블은 바꾸지 않는다.
- `agy`(Ultra 구독)는 프롬프트를 다듬는 **파일럿용**으로만 쓴다. 상시 인덱서는 NAS에서 바로 호출할 수 있는 API여야 한다.

## 데이터 규모 (2026-11-30 NAS 실측)

| | 개수 | 용량 | 비고 |
|---|---|---|---|
| 사진 | 58,222 (local 57,272 + 땅콩땅콩 950) | 177.5 GB | |
| 영상 | 10,418 (local 9,109 + 땅콩땅콩 1,309) | 2,665.6 GB | 총 **126.5시간**, 평균 43.7초, 30초 이하 5,719개, 2분 초과 593개, 최장 47.9분 |
| 공유(`visibility='shared'`) | 6,399 (사진 4,150 · 영상 2,249/35.3시간) | | |
| 개인(`private`) | 62,241 | | 승하 41,496 · 하람 20,745 |
| 위치(lat/lng) | 10,203 | | `place` 컬럼은 0건 |
| 촬영시각(`takenAt`) | 63,771 | | 범위 2009-05-28 ~ 2026-11-30 |
| 최근 월 유입 | 767 ~ 2,535건/월 | | 2026-08~11 |

- NAS: Celeron J4125 4코어, RAM 9.8 GB(가용 8.4 GB). 이미 썸네일 73,020개와 HLS 10,273개가 있다.
- 이 PC: RTX 4070 Laptop 8 GB. 다만 상시 켜져 있지 않으므로 상시 인덱서로는 쓰지 않는다.
- family `llm_configs`는 **비어 있다**(활성 LLM 없음). 기존 `llm-client.ts`(OpenAI 호환 chat)는 영상 입력을 다루지 않으므로 새 클라이언트가 필요하다.

### 비용·시간 추정 (근거 포함, 가격은 확인 전)

- **입력 토큰**
  - 영상: 455,400초 × (영상 70 + 오디오 32 토큰/초, low 해상도) ≈ 46.5M
  - 사진: 58,222 × 약 280토큰(low, 확인 전) ≈ 16.3M
  - 프롬프트: 약 300토큰 × 68,640 ≈ 20.6M
  - 합계 **약 83M**
- **출력 토큰**: 약 300토큰 × 68,640 ≈ **20.6M**
- **Flash 단가(Google 가격 페이지)**: 입력 $1.50 / 출력 $7.50 per 1M. 2026-12-31까지는 소개가 $0.75 / $3.75.
  - 백필 1회 표준가 ≈ $125 + $155 = **약 $280**
  - 소개가로는 **약 $140**
  - Batch API 할인(통상 50%, 현 모델은 확인 전)을 받으면 **$70~140**
- **임베딩**: 68,640 × 약 500토큰 ≈ 34M × $0.15/1M ≈ **$5**
- **월 유지비**: 월 800~2,500건 → **$3~10/월**
- **백필 시간**: 병목은 NAS의 축소본 생성이다.
  - 영상 126.5시간(VAAPI 속도 확인 전, 5~15배속이면 8~25시간)
  - 사진 58k(sharp 리사이즈 확인 전, 3~8시간)
  - Batch 처리(최대 24시간, 확인 전)
  - 전체 **1~3일**
- **agy 실측**: 21초 영상 1건을 구조화 JSON으로 받는 데 **10.9초**(hydrogen-low, CLI 기동 포함)가 걸렸다. 68,640건을 직렬로 돌리면 약 8.7일이다. 품질은 좋았다(인물을 '한설·황하람'으로 추론, 대사 '설아·졸려'를 뽑아냄).

## 아키텍처

### 1) 인덱싱 파이프라인 (NAS 컨테이너 내 워커)

```
업로드 완료(upload-queue) ─┐
백필 스크립트 ─────────────┼─▶ search_jobs(pending)
재색인(프롬프트 버전↑) ─────┘          │
                                       ▼
   축소본 생성: 사진 768px webp(sharp) / 영상 360p·모노 16kHz mp4(ffmpeg VAAPI→SW 폴백)
                                       ▼
   Gemini Flash (responseSchema=JSON, media_resolution=low)
     프롬프트: 가족 맥락(한승하=아빠, 황하람=엄마, 한설=자녀, 친척·지인 등장 가능)
             + 촬영일 + 설이 생후 N일(아기 정보 birthDate) + 위치(lat/lng 있으면)
                                       ▼
   JSON {summary, people[], place, activities[], objects[], speech[], mood, tags[], queries[]}
     queries[] = "사람들이 이걸 찾을 때 칠 말" (doc2query — 키워드 적중률을 크게 올림)
                                       ▼
   searchText 조립(필드 + "2026년 2월", "설이 3개월", "영상" 같은 파생어)
     ├─▶ FTS5: 앱이 2-gram으로 쪼개 넣음
     └─▶ gemini-embedding-001 (768차원, RETRIEVAL_DOCUMENT) → media_ai_vec
```

- 실패하면 지수 백오프로 3회 재시도한 뒤 `failed`로 남긴다. 로그 접두사는 `[Search]`.
- 미디어가 삭제되면 `search.db` 행도 같이 지운다(다른 DB라 FK가 없으므로 삭제 경로에서 직접 지운다).
- 축소본은 Gemini로 보낸 뒤 바로 지운다. 원본은 읽기만 한다.

### 2) 검색 경로 — `GET /api/search?q=&scope=`

1. **질의 파싱(규칙, <1ms)**
   - `영상|동영상|비디오` → type=video, `사진` → image
   - 인물 별칭 사전: `설이|설|한설|아기` → 한설, `엄마|하람` → 황하람, `아빠|승하` → 한승하
   - 날짜: `2월`, `작년 여름`, `100일`(생일 기준) → takenAt 범위

   LLM으로 질의를 해석하면 1~2초가 붙으므로 쓰지 않는다.
2. **병렬 실행**
   - (a) 키워드: FTS5 2-gram BM25 상위 200 — 수 ms
   - (b) 의미: 질의 임베딩(캐시 우선, 타임아웃 800ms) → 메모리 행렬과 내적, 상위 200

   두 검색 모두 **권한 필터가 걸린 후보 집합** 안에서만 돈다.
3. **RRF 합산** + 가산점(파싱된 인물이 people에 있으면, 타입이 정확히 맞으면) → 상위 60건을 기존 MediaItem 형태로 돌려준다.
4. **클라이언트**: 입력 250ms 디바운스, 이전 요청 취소(AbortController). 기존 MediaGrid·Lightbox를 그대로 쓰고, 썸네일은 이미 있는 300px webp(immutable 캐시)를 쓴다.

**벡터 엔진**: Node 프로세스 메모리에 `Float32Array`(68,640 × 768 × 4B ≈ 211 MB, int8로 양자화하면 ≈ 53 MB)를 올리고 전수 비교한다. 각 행에 visibility·ownerId를 같이 들고 스캔 중에 거른다. 네이티브 의존성이 없어서 Alpine(musl) 이미지에서도 문제가 없다.

### 3) 지연 예산 (목표, NAS에서 측정해 확정)

| 단계 | 목표 |
|---|---|
| 파싱 + FTS5 | < 20 ms |
| 질의 임베딩 | 캐시 0 ms / API 확인 전(타임아웃 800 ms 후 키워드만) |
| 벡터 전수 비교(J4125, ~50k 허용 행) | < 100 ms (확인 전) |
| RRF + 행 조회 | < 10 ms |
| **서버 합계** | **p50 < 300 ms, p95 < 800 ms** |
| 첫 썸네일 표시 | 응답 + 캐시된 webp |

## 스키마 초안 — `data/search.db` (새 파일, 기존 테이블 무변경)

```sql
-- 연결 시: ATTACH DATABASE 'data/search.db' AS s;
CREATE TABLE s.media_ai (
  mediaId       INTEGER PRIMARY KEY,          -- main.media.id
  status        TEXT NOT NULL DEFAULT 'pending', -- pending|done|failed|skipped
  model         TEXT,
  promptVersion INTEGER NOT NULL DEFAULT 1,   -- 올리면 재색인 대상
  summary TEXT, people TEXT, place TEXT, activities TEXT, objects TEXT,
  speech TEXT, mood TEXT, tags TEXT, queries TEXT,   -- 배열은 JSON 문자열
  searchText    TEXT,                         -- FTS·임베딩 입력 원문
  error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  indexedAt TEXT, updatedAt TEXT
);
CREATE INDEX s.idx_media_ai_status ON media_ai(status);

-- contentless FTS, rowid = mediaId, 텍스트는 앱이 2-gram 공백열로 넣음
CREATE VIRTUAL TABLE s.media_ai_fts USING fts5(grams, content='', tokenize='unicode61');

CREATE TABLE s.media_ai_vec (
  mediaId INTEGER PRIMARY KEY,
  model   TEXT NOT NULL,
  dim     INTEGER NOT NULL,
  vec     BLOB NOT NULL                       -- L2 정규화 float32
);

CREATE TABLE s.query_cache (                  -- 같은 질의는 임베딩 API를 다시 안 부름
  q TEXT PRIMARY KEY, vec BLOB NOT NULL, hits INTEGER NOT NULL DEFAULT 1, lastAt TEXT
);
```

**권한 필터(모든 후보에 적용, 갤러리와 같은 규칙):**

```sql
WHERE m.id = :candidate
  AND ( m.visibility = 'shared'
     OR (:role = 'master' AND m.visibility = 'private' AND m.ownerId = :me) )
```

- 공유 목록 기준(`m.visibility='shared'`, `server/routes/media.ts:57`)과 서빙 게이트(`assertMediaAccess`, ownerId 기준, `media.ts:30`)를 그대로 따른다. 하람 계정 검색에 승하의 개인공간 사진이 나오면 안 된다.
- 벡터 검색도 **허용 집합 안에서만** 상위 k개를 뽑는다(전체에서 뽑은 뒤 거르면 결과가 비어 보인다).
- 이민 탭 사진(`imm_photos`, `data/immigration/`)은 `media`가 아니므로 구조적으로 대상이 아니다.
- **결정 필요**: 개인공간 62,241장(전체의 91%)도 Gemini API로 보낼지. 추천은 포함이다. 유료 API는 학습에 쓰이지 않는다고 알려져 있지만 확인 전이다. 공유분만 하면 6,399장뿐이다.

## 구현 순서 (단계별 검증)

1. **파일럿(agy, 비용 0)**: 다양한 100건(신생아·외출·친척·싱가포르·긴 영상)으로 프롬프트와 JSON 스키마를 확정한다. 동시에 **골든 질의 30개**(예: 설이 산책 영상, 목욕, 할머니랑, 바다, 호커센터, 100일)와 정답 id를 만든다.
   → 검증: 사람이 눈으로 보고 100건 중 인물·장소 오류가 5% 미만.
2. **search.db + 인덱서(신규 업로드만)**: Gemini API 키는 NAS `.env`에 둔다. 축소본 → 호출 → 저장 → 임베딩 순서다.
   → 검증: 새 업로드 10건이 5분 안에 `done`, `[Search]` 로그, 실패 건 재시도 확인.
3. **백필(Batch API)**: 공유분 → 개인분 순서로 진행한다.
   → 검증: 커버리지 = done/전체가 99% 이상, failed 목록 0 또는 사유 기록.
4. **검색 API**
   → 검증: (a) 권한 — 하람 토큰으로 승하 개인 id 0건, non-master는 shared만. (b) 골든셋 hit@10 ≥ 0.8. (c) NAS에서 p50/p95 지연 측정.
5. **UI**: 갤러리 상단 검색 → 결과 그리드 → 라이트박스.
   → 검증: 프로덕션에서 360(우선)·280·768·1920px로 확인. 결과 0건·오프라인·로딩 상태도 디자인한다.
6. **(나중) 인물 정확도**: 할머니·친척 이름은 문맥만으로 알기 어렵다. 이 PC GPU로 얼굴 클러스터링을 하고 클러스터에 이름을 한 번 붙여 people에 병합한다.

## 대안과 버리는 이유

- **agy(Ultra)로 전량 인덱싱**: 추가 비용은 0이다. 하지만 PC가 켜져 있어야 하고, 직렬로 약 8.7일이 걸리며, 구독 CLI를 자동 대량 처리에 쓰는 데 대한 한도·약관이 확인 전이다. 신규 업로드를 NAS에서 바로 처리할 수 없다. → 파일럿과 프롬프트 튜닝에만 쓴다.
- **로컬 VLM(RTX 4070 8 GB, 예: Qwen-VL 계열)**: 비용은 0이다. 하지만 오디오를 못 들어서 '설아~' 같은 단서를 놓친다(Whisper를 따로 붙여야 함). 한국어 품질이 낮고 PC가 상시 켜져 있어야 한다.
- **멀티모달 임베딩만 사용(캡션 없이 이미지·영상을 바로 벡터화)**: 장면 유사도는 되지만 이름·대사·가족 맥락이 없어서 "설이"나 "할머니" 질의에 약하다. 영상 초당 비용도 든다.
- **sqlite-vec**: 1순위 대안이다. `node:20-alpine`(musl)용 프리빌드가 있는지와 허용 집합 필터 성능이 확인 전이다. 이 규모(≤70k)에서는 JS 전수 비교로 충분할 것으로 보여 의존성을 늘리지 않는다.
- **FTS5 `trigram` 토크나이저**: 실측해 보니 '산책'·'설이' 같은 **2글자 질의는 0건**이었다(3글자 이상만 매칭). 그래서 앱에서 2-gram으로 쪼갠다.
- **Meilisearch·Elasticsearch(nori)·Postgres+pgvector**: 컨테이너가 추가되고 NAS RAM을 차지한다. 7만 건에는 과하다.
- **질의를 LLM으로 해석하거나 재정렬**: 1~2초가 붙어 "즉시"가 깨진다. 필요하면 나중에 "더 정확히" 버튼으로만 넣는다.

## 확장

- **relatives**: 땅콩땅콩 업로드는 이미 family에 `source='peanut'`(2,259건)으로 들어오므로 family 인덱스에 포함된다. relatives 앱 자체 검색은 범위 밖이다.
- **peanut-world**: family DB를 `:ro`로 읽으므로 `search.db`도 `:ro`로 마운트하고 `PUBLIC_MEDIA_WHERE` 후보만 검색하면 된다. 범위 밖이다.

## 확인 전 항목

- 현재 Gemini Flash의 영상·오디오 입력 단가와 Batch 할인율, Flash-Lite 가격
- Gemini 3 계열 **이미지** low 해상도 토큰 수(280으로 가정)
- 유료 Gemini API의 데이터 학습 미사용 조항(개인공간 사진 전송 결정 전에 읽기)
- NAS에서 Gemini 임베딩 API 왕복 지연, J4125에서 50k×768 JS 전수 비교 시간
- NAS VAAPI 360p 축소 속도, sharp 768px 리사이즈 속도
- Gemini Files API·인라인 크기 한도(긴 영상 593개 처리 방식)
- agy(Ultra)의 동시 실행·일일 한도와 자동화 사용 약관
- sqlite-vec의 Alpine(musl) 지원

## 출처

- Gemini 미디어 해상도(영상 low 70토큰/프레임): https://ai.google.dev/gemini-api/docs/media-resolution
- Gemini 토큰 계산(영상 263·오디오 32 토큰/초): https://ai.google.dev/gemini-api/docs/generate-content/tokens
- Gemini API 가격: https://ai.google.dev/gemini-api/docs/pricing
- Vertex AI 생성형 AI 가격(영상 258토큰/초): https://cloud.google.com/vertex-ai/generative-ai/pricing
- Gemini Embedding GA(100+언어, 3072→1536/768, $0.15/1M): https://developers.googleblog.com/en/gemini-embedding-available-gemini-api/
- sqlite-vec: https://github.com/asg017/sqlite-vec
- FTS5 trigram 2글자 미매칭: 이 PC의 better-sqlite3(SQLite 3.49.2) 실측
- 데이터 규모·NAS 사양: 2026-11-30 NAS `sqlite3 -readonly` / `/proc/cpuinfo` / `free -m` 실측
