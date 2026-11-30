# AI 검색 — 계획 (2026-11-30 개정)

"설이 산책 영상"처럼 말로 검색하면 연결된 영상이 관련도 순으로 바로 뜨게 한다. 대상은 family 갤러리 영상부터.

> 개정 이유: 첫 안(Gemini 유료 API로 자동 인덱싱)은 승하 판단으로 제외. **유료 API 없이** 메타데이터는 우리가 `agy`(Ultra 구독)로 수시로 만들어 넣고, 벡터 저장과 의미 검색은 전부 NAS에서 한다.

## 결론

- **메타데이터(PC, 수시)**: 스크립트가 NAS에서 '아직 메타데이터 없는 영상'을 받아 축소본을 만들고, `agy`에 가족 맥락과 함께 넘겨 구조화 JSON을 받아 NAS에 올린다.
- **벡터 저장소(NAS)**: 새 파일 `data/search.db`에 메타데이터와 384차원 벡터를 저장한다. 임베딩 모델 `multilingual-e5-small`은 NAS의 작은 사이드카 컨테이너에서 돈다.
- **검색(NAS)**: 검색어 임베딩 1회 → 권한이 허용된 영상 벡터와 전수 비교 → 이름 키워드 보정 → 결과 그리드. 외부 호출 없이 서버 100ms 미만을 목표로 한다.

## 실측 근거 (2026-11-30)

- **NAS 임베딩 벤치**: J4125, **AVX 없음**(sse4_2까지). 임시 `python:3.12-slim` + onnxruntime CPU 컨테이너로 쟀다.

  | 모델 | 검색어 p50 / p95 | 300토큰 문서 1건 | 장난감 순위 테스트 |
  |---|---|---|---|
  | multilingual-e5-small (384d) | 22 / 26 ms | 591 ms | 5/5 |
  | paraphrase-multilingual-MiniLM-L12-v2 (384d) | 20 / 25 ms | 180 ms | 5/5 |

  순위 테스트는 질의 5개·문서 5개짜리라 정확도 근거로는 약하다. 실제 비교는 골든 질의로 다시 한다(3단계).
- **영상 규모**: 10,418개, 총 126.5시간, 평균 43.7초, 최장 47.9분. 공유 2,249개(35.3시간), HLS 생성분 10,273개.
- **agy 속도**: 21초 영상 1건을 구조화 JSON으로 받는 데 10.9초(hydrogen-low, CLI 기동 포함)가 걸렸다. 품질은 맥락을 주면 '설아~' 음성으로 인물까지 추론하는 수준이다(hydrogen-high로 확인).
- **벡터 크기**: 10,418 × 384 × 4B ≈ 16MB. 메모리에 올려 전수 비교해도 충분한 규모다.
- **family 컨테이너**: `node:20-alpine`(musl). 그래서 임베딩은 family 프로세스 안이 아니라 사이드카(glibc)에서 돌린다.

## 구성

### 1) 메타데이터 만들기 — PC, `scripts/ai-meta.mjs` (수시 실행)

```
GET  /api/search/pending?limit=50        (master 전용) → 메타 없음 또는 promptVersion이 낮은 영상 목록
  ↓  영상 받기 → ffmpeg로 480p 축소(PC)
agy -p @video.mp4 --model gemini-4-hydrogen-* --json-schema schema.json
     프롬프트: 가족 맥락(한승하=아빠, 황하람=엄마, 한설=자녀, 친척·지인 등장 가능 → 유추)
             + 촬영일 + 설이 생후 N일 + 위치(lat/lng 있으면)
  ↓  JSON {summary, people[], place, activities[], speech[], mood, tags[], queries[]}
POST /api/search/metadata                (master 전용) → NAS가 저장 + 즉시 임베딩
```

- `queries[]`는 "이 영상을 찾을 때 사람들이 칠 말"이다. 의미 검색의 적중률을 크게 올린다.
- 순서는 **공유 영상 2,249개 → 개인 영상 → (나중) 사진**이다. 직렬로 돌리면 공유분은 약 7시간, 전체는 약 32시간 걸린다. 긴 영상은 더 걸릴 수 있다(확인 전).
- 실패한 건은 건너뛰고 다음 실행 때 다시 받는다. 중간에 끊겨도 이어서 할 수 있다.

### 2) 벡터 저장소 — NAS

- **사이드카 `peanut-embed`**: python:3.12-slim + onnxruntime + e5-small. `127.0.0.1`에만 바인딩한다. `POST /embed {texts, kind: query|passage}`를 받는다. RAM은 수백 MB 수준이다(확인 전).
- **`data/search.db`**: 새 파일이고 family가 `ATTACH`한다. 기존 테이블은 바꾸지 않는다. 파생 데이터지만 agy 결과는 다시 만들기 비싸므로 **백업 대상**이다.

```sql
CREATE TABLE s.media_meta (
  mediaId INTEGER PRIMARY KEY,         -- main.media.id
  meta TEXT NOT NULL,                  -- agy JSON 원문
  searchText TEXT NOT NULL,            -- 임베딩·키워드 입력
  promptVersion INTEGER NOT NULL,
  agyModel TEXT, metaAt TEXT
);
CREATE TABLE s.media_vec (
  mediaId INTEGER PRIMARY KEY,
  model TEXT NOT NULL,                 -- 'multilingual-e5-small'
  vec BLOB NOT NULL                    -- L2 정규화 float32[384]
);
CREATE VIRTUAL TABLE s.media_fts USING fts5(grams, content='', tokenize='unicode61');  -- 2-gram (trigram은 2글자 질의 0건 실측)
```

- 미디어가 삭제되면 두 행도 같이 지운다(다른 DB라 삭제 경로에서 직접 지운다).

### 3) 검색 경로 — `GET /api/search?q=`

1. **규칙 파서(<1ms)**: `영상/사진`, 인물 별칭(`설이|아기→한설`, `엄마→황하람`, `아빠→한승하`), 날짜(`2월`, `100일`).
2. **검색어 임베딩**: 사이드카 `query:` 22ms(실측). 같은 검색어는 캐시한다.
3. **전수 비교**: family 메모리의 `Float32Array`를 **권한 허용 집합 안에서만** 훑는다(확인 전, 수 ms 예상).
4. **보정**: 파싱된 인물이 `people`에 있거나, 2-gram 키워드가 맞으면 가산점을 준다. 작은 임베딩 모델이 약한 고유명사를 보완한다.
5. 상위 60건을 기존 MediaItem 형태로 돌려준다. 기존 MediaGrid·Lightbox를 쓰고 썸네일은 이미 있는 300px webp를 쓴다.

클라이언트는 입력 250ms 디바운스와 이전 요청 취소를 쓴다.

### 권한 필터 (갤러리와 같은 규칙)

```sql
m.visibility = 'shared' OR (:role = 'master' AND m.visibility = 'private' AND m.ownerId = :me)
```

- 하람 계정 검색에 승하의 개인 영상이 나오면 안 된다. 메모리 행렬의 각 행에 visibility·ownerId를 함께 들고 스캔 중에 거른다.
- 이민 탭 사진은 `media`가 아니라 대상이 아니다.

## 구현 순서

1. **사이드카 + search.db + 메타 API** → 검증: 손으로 만든 메타 20건을 넣고 `/api/search` 결과와 지연(서버 로그 `[Search]`)을 확인한다.
2. **`scripts/ai-meta.mjs` + 공유 영상 처리** → 검증: 100건 파일럿을 눈으로 검수해 인물·장소 오류가 5% 미만인지 본다. 이때 hydrogen-low/high 중 어느 등급으로 갈지 정한다. 그다음 공유분 전체를 처리한다.
3. **골든 질의 30개로 모델 확정** → e5-small과 MiniLM의 hit@10을 비교한다. 문서 임베딩이 3배 빠른 MiniLM이 비슷하면 MiniLM으로 간다.
4. **UI**: 갤러리 상단 검색 → 결과 그리드 → 라이트박스 → 검증: 프로덕션 360(우선)·280·768·1920px, 결과 0건·로딩 상태.
5. **확장**: 개인 영상 → 사진.

## 대안과 버리는 이유

- **Qdrant·Chroma 컨테이너**: 1만 건에는 과하다. 커지면 `media_vec`만 옮기면 된다.
- **sqlite-vec**: Alpine(musl) 지원이 확인 전이고, 이 규모는 전수 비교로 충분하다.
- **bge-m3**: 품질은 더 좋지만 모델이 e5-small의 약 5배다. J4125 검색어 지연은 확인 전이다. 골든셋 결과가 부족할 때만 잰다.
- **family 프로세스 안에서 임베딩(onnxruntime-node / transformers.js WASM)**: 컨테이너가 하나 줄지만 Alpine 호환과 속도가 확인 전이다. 사이드카는 실측으로 검증됐다.
- **Gemini 유료 API 자동 인덱싱**: 승하 판단으로 제외(2026-11-30). 신규 업로드는 다음 agy 실행 때까지 검색에 안 잡히는 것을 감수한다.

## 확인 전

- agy 동시 실행·일일 한도와 자동화 사용 약관
- 긴 영상(2분 초과 593개, 최장 47.9분)의 agy 처리 시간과 성공 여부
- e5-small 대 MiniLM의 실제 정확도(골든셋)
- 사이드카 상주 메모리, 전수 비교 실제 시간(J4125)
