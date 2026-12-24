// 영상 HLS의 첫 두 조각을 다시 인코딩하지 않고 잘게 나눠, 첫 장면이 빨리 뜨는 재생목록을 '더해' 둔다.
// 폴더(data/hls/<파일>)에 fast_000.m4s … 와 playlist.fast.m3u8 만 추가하고, 기존 파일은 고치거나 지우지 않는다.
// 뒤쪽 조각과 init.mp4는 기존 것을 그대로 가리킨다.
//
// 컨테이너의 /app 에서(실행 이미지에는 scripts/가 없어 폴더를 붙여 따로 띄운다):
//   docker compose run -d --rm --no-deps -v "$PWD/scripts:/app/scripts:ro" peanut-family \
//     node scripts/hls_faststart.mjs --window 01:00-08:00
// 대상: (없음)=전체 | --ids 1,2,3 | --private-of <uploaderId> | --sample N(연도 고루, --private-of와 같이 쓸 수 있음)
// 그 밖: --remove(이 스크립트가 만든 것만 지움) --window --max-load --pause-ms --min-free-gb --limit --dry-run
//
// 주의: 키프레임으로 시작하지 않는 조각이 있는 영상에서, 아직 안 받은 앞부분으로 바로 옮기면 hls.js가 같은 조각을 끝없이
// 다시 받으며 멈춘다. 그래서 세 앱 뷰어의 src/lib/hlsFastSeek.ts가 그런 이동을 0초부터 이어 받게 막는다 — 이것을 빼지 말 것.
//
// 멈추기: data/prewarm-hold. 중간에 꺼도 다시 켜면 남은 것부터 한다(playlist.fast.m3u8을 검사 뒤 맨 마지막에 놓는다).
// 건너뛴 영상은 data/fix-logs/hls-faststart-skipped.jsonl 에 까닭을 적고, HLS를 다시 만들기 전에는 다시 보지 않는다.
//
// 나누기는 ffmpeg로 다시 담지 않고 조각의 상자(moof)를 직접 다시 쓴다. ffmpeg -c copy로 자르면 기존 init과 맞지 않게
// B프레임·소리의 시각이 밀리는 영상이 있었다(합성 영상 실측). 직접 나누면 표본의 바이트·시각이 원래 값 그대로다.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { COMMON_OPTIONS, DATA, NightRun, SkipList, dataDirOf, log, main, median, num, readMedia, requireDirs } from './night-common.mjs';

const execFileAsync = promisify(execFile);
const FAST_LIST = 'playlist.fast.m3u8';
const FAST_TMP = '.playlist.fast.tmp';
const FAST_CHUNK = /^fast_\d{3}\.m4s$/;
const KEY_FIRST_MAX = 1.2;      // 키프레임에서만 잘라 첫 조각이 이보다 길면 키프레임이 아닌 곳에서도 자른다
const MAX_BYTES = 300e6;        // 앞 조각들이 이보다 크면 메모리 때문에 건너뜀

/** 이 영상은 하지 않는다. temporary면 기록하지 않고 다음에 다시 본다. */
class Skip extends Error {
  constructor(reason, temporary = false) { super(reason); this.temporary = temporary; }
}

// ───────── fMP4 상자 ─────────

function* boxes(b, from = 0, to = b.length) {
  for (let o = from; o < to;) {
    if (o + 8 > to) throw new Skip('조각 구조를 알 수 없음');
    let size = b.readUInt32BE(o), head = 8;
    if (size === 1) { size = Number(b.readBigUInt64BE(o + 8)); head = 16; }
    if (size < head || o + size > to) throw new Skip('조각 구조를 알 수 없음');
    yield { type: b.toString('latin1', o + 4, o + 8), start: o, body: o + head, end: o + size };
    o += size;
  }
}
const child = (b, box, type) => [...boxes(b, box.body, box.end)].filter(x => x.type === type);

function box(type, ...parts) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0));
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, ...parts]);
}
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };

/** init.mp4 → 트랙별 { id, kind: 'video'|'audio', timescale, 기본값 } */
function readInit(b) {
  const moov = [...boxes(b)].find(x => x.type === 'moov');
  if (!moov) throw new Skip('init을 읽을 수 없음');
  const tracks = new Map();
  for (const trak of child(b, moov, 'trak')) {
    const tkhd = child(b, trak, 'tkhd')[0], mdia = child(b, trak, 'mdia')[0];
    const mdhd = child(b, mdia, 'mdhd')[0], hdlr = child(b, mdia, 'hdlr')[0];
    const stsd = child(b, child(b, child(b, mdia, 'minf')[0], 'stbl')[0], 'stsd')[0];
    const id = b.readUInt32BE(tkhd.body + (b[tkhd.body] === 1 ? 20 : 12));
    const timescale = b.readUInt32BE(mdhd.body + (b[mdhd.body] === 1 ? 20 : 12));
    const kind = { vide: 'video', soun: 'audio' }[b.toString('latin1', hdlr.body + 8, hdlr.body + 12)];
    const codec = b.toString('latin1', stsd.body + 12, stsd.body + 16);
    if (kind === 'video' && !['avc1', 'avc3'].includes(codec)) throw new Skip('h264가 아님');
    if (!kind || (kind === 'audio' && codec !== 'mp4a')) throw new Skip('다루지 않는 트랙');
    if (b.readUInt32BE(stsd.body + 4) !== 1) throw new Skip('다루지 않는 트랙');
    tracks.set(id, { id, kind, timescale });
  }
  for (const trex of child(b, child(b, moov, 'mvex')[0] ?? { body: 0, end: 0 }, 'trex')) {
    const t = tracks.get(b.readUInt32BE(trex.body + 4));
    if (t) [t.duration, t.size, t.flags] = [12, 16, 20].map(o => b.readUInt32BE(trex.body + o));
  }
  const kinds = [...tracks.values()].map(t => t.kind).sort().join();
  if (kinds !== 'video' && kinds !== 'audio,video') throw new Skip('다루지 않는 트랙');
  if ([...tracks.values()].some(t => t.flags === undefined || !t.timescale)) throw new Skip('init을 읽을 수 없음');
  return tracks;
}

/** 조각 하나 → { styp, seq, tracks: Map(id → [{ dts, pts, dur, cts, flags, size, at }]) } */
function readSegment(b, init) {
  const seg = { styp: Buffer.alloc(0), seq: 0, tracks: new Map([...init.keys()].map(id => [id, []])) };
  for (const top of boxes(b)) {
    if (top.type === 'styp') { seg.styp = b.subarray(top.start, top.end); continue; }
    if (['sidx', 'mdat', 'free'].includes(top.type)) continue;
    if (top.type !== 'moof') throw new Skip('조각 구조를 알 수 없음');
    for (const part of boxes(b, top.body, top.end)) {
      if (part.type === 'mfhd') { seg.seq ||= b.readUInt32BE(part.body + 4); continue; }
      if (part.type !== 'traf') throw new Skip('조각 구조를 알 수 없음');
      readTraf(b, top, part, init, seg);
    }
  }
  return seg;
}

function readTraf(b, moof, traf, init, seg) {
  let def, list, dts = null, at = null;
  for (const x of boxes(b, traf.body, traf.end)) {
    const flags = b.readUIntBE(x.body + 1, 3);
    let o = x.body + 4;
    const u = () => { o += 4; return b.readUInt32BE(o - 4); };
    if (x.type === 'tfhd') {
      const id = u();
      def = { ...init.get(id) };
      list = seg.tracks.get(id);
      // 위치 기준이 'moof 시작'으로 분명한 것만 다룬다(0x1 = 파일 절대 위치, 0x10000 = 빈 구간)
      if (!list || !(flags & 0x20000) || flags & 0x10001) throw new Skip('조각 구조를 알 수 없음');
      if (flags & 0x2 && u() !== 1) throw new Skip('조각 구조를 알 수 없음');
      if (flags & 0x8) def.duration = u();
      if (flags & 0x10) def.size = u();
      if (flags & 0x20) def.flags = u();
    } else if (x.type === 'tfdt') {
      dts = b[x.body] === 1 ? Number(b.readBigUInt64BE(o)) : b.readUInt32BE(o);
    } else if (x.type === 'trun') {
      if (!def || dts === null) throw new Skip('조각 구조를 알 수 없음');
      const n = u();
      if (flags & 0x1) { at = moof.start + b.readInt32BE(o); o += 4; }
      if (at === null) throw new Skip('조각 구조를 알 수 없음');
      const first = flags & 0x4 ? u() : null;
      for (let i = 0; i < n; i++) {
        const dur = flags & 0x100 ? u() : def.duration;
        const size = flags & 0x200 ? u() : def.size;
        const fl = flags & 0x400 ? u() : i === 0 && first !== null ? first : def.flags;
        let cts = 0;
        if (flags & 0x800) { cts = b[x.body] === 0 ? b.readUInt32BE(o) : b.readInt32BE(o); o += 4; }
        if (at < 0 || at + size > b.length) throw new Skip('조각 구조를 알 수 없음');
        if (list.length && dts < list.at(-1).dts) throw new Skip('시각이 뒤섞임');
        list.push({ dts, pts: dts + cts, dur, cts, flags: fl, size, at });
        dts += dur; at += size;
      }
      if (o > x.end) throw new Skip('조각 구조를 알 수 없음');
    } else throw new Skip('조각 구조를 알 수 없음');   // 암호화·표본 묶음 등
  }
}

/** 표본 일부만 담은 새 조각. 바이트와 시각(tfdt·길이·cts)은 원래 값 그대로 옮긴다. */
function writeChunk(b, seg, parts) {
  parts = parts.filter(p => p.samples.length);
  const build = dataStart => {
    let at = dataStart;
    return box('moof', box('mfhd', u32(0, seg.seq)), ...parts.map(({ id, samples }) => {
      const tfdt = Buffer.alloc(12);
      tfdt[0] = 1;
      tfdt.writeBigUInt64BE(BigInt(samples[0].dts), 4);
      const rows = Buffer.alloc(samples.length * 16);
      samples.forEach((s, i) => {
        rows.writeUInt32BE(s.dur, i * 16);
        rows.writeUInt32BE(s.size, i * 16 + 4);
        rows.writeUInt32BE(s.flags, i * 16 + 8);
        rows.writeInt32BE(s.cts, i * 16 + 12);
      });
      const trun = box('trun', u32(0x01000f01, samples.length, at), rows);
      at += samples.reduce((n, s) => n + s.size, 0);
      return box('traf', box('tfhd', u32(0x020000, id)), box('tfdt', tfdt), trun);
    }));
  };
  const moof = build(build(0).length + 8);
  const data = parts.flatMap(p => p.samples.map(s => b.subarray(s.at, s.at + s.size)));
  return Buffer.concat([seg.styp, moof, box('mdat', ...data)]);
}

// ───────── 자를 자리 고르기 ─────────

/**
 * 잘라도 되는 자리 [{ i, t, key }] — i번째 영상 표본 앞, t는 조각 시작부터의 초.
 * 앞쪽 프레임이 모두 뒤쪽 프레임보다 먼저 보이는 곳만 고른다. 그래야 B프레임이 있어도
 * 조각마다 화면 순서가 끊기지 않고 EXTINF가 정확하다.
 */
function cutPoints(video, timescale) {
  const later = new Array(video.length);
  let min = Infinity;
  for (let i = video.length - 1; i >= 0; i--) later[i] = min = Math.min(min, video[i].pts);
  const cuts = [];
  let max = -Infinity;
  for (let i = 1; i < video.length; i++) {
    max = Math.max(max, video[i - 1].pts);
    if (max < later[i]) cuts.push({ i, t: (later[i] - later[0]) / timescale, key: !(video[i].flags & 0x10000) });
  }
  return cuts;
}

/** 목표 시각마다 가장 가까운 자리를 고른다. 키프레임이 0.25초 안에 있으면 그쪽으로. */
function pick(cuts, targets, length) {
  const near = (list, t) => list.reduce((a, c) => (!a || Math.abs(c.t - t) < Math.abs(a.t - t) ? c : a), null);
  const out = [];
  for (const t of targets) {
    const key = near(cuts.filter(c => c.key), t);
    const c = key && Math.abs(key.t - t) <= 0.25 ? key : near(cuts, t);
    if (c && c.t >= (out.at(-1)?.t ?? 0) + 0.25 && c.t <= length - 0.4) out.push(c);
  }
  return out;
}

function targetsFrom(first, length) {
  const out = [];
  for (let t = first; t < length; t += Math.min(2, Math.max(first, t))) out.push(t);   // 0.5 → 1 → 2 → 4 → 6 …
  return out;
}

/** 초당 1.5MB 회선에서 멈추는 시간의 합(초). 요청당 시간은 싱가포르 실측(처음 0.391, 이어서 0.125 가정). */
function stall(chunks) {
  let now = 0.391 + chunks[0].bytes / 1.5e6, playEnd = now + chunks[0].dur, total = 0;
  for (const c of chunks.slice(1)) {
    now += 0.125 + c.bytes / 1.5e6;
    if (now > playEnd) { total += now - playEnd; playEnd = now; }
    playEnd += c.dur;
  }
  return total;
}

function splitSegment(seg, init, cuts) {
  const [vid, aid] = ['video', 'audio'].map(k => [...init.values()].find(t => t.kind === k)?.id);
  const video = seg.tracks.get(vid), audio = aid === undefined ? [] : seg.tracks.get(aid);
  const vt = init.get(vid).timescale, at = aid === undefined ? 1 : init.get(aid).timescale;
  const edges = [0, ...cuts.map(c => c.i), video.length];
  const base = video.reduce((m, s) => Math.min(m, s.pts), Infinity) / vt;
  let a = 0;
  return edges.slice(1).map((to, k) => {
    const last = k === cuts.length, from = a;
    // 소리는 영상 끝을 덮을 만큼까지(그래야 첫 조각만으로 재생이 시작된다)
    while (a < audio.length && (last || audio[a].dts / at < base + cuts[k].t)) a++;
    return [{ id: vid, samples: video.slice(edges[k], to) }, ...(aid === undefined ? [] : [{ id: aid, samples: audio.slice(from, a) }])];
  });
}

const bytesOf = parts => parts.reduce((n, p) => n + p.samples.reduce((m, s) => m + s.size, 0), 0);

/** 재생목록 읽기. 아는 표기만 다루고, 모르는 것이 하나라도 있으면 건너뛴다. */
function readPlaylist(text) {
  const head = [], segs = [];
  let dur = null, ended = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const inf = /^#EXTINF:([0-9.]+),/.exec(line);
    if (inf) dur = Number(inf[1]);
    else if (line === '#EXT-X-ENDLIST') ended = true;
    else if (line.startsWith('#')) {
      const ok = /^#EXTM3U$|^#EXT-X-(VERSION:\d+|TARGETDURATION:\d+|MEDIA-SEQUENCE:\d+|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS|MAP:URI="init\.mp4")$/.test(line);
      if (!ok || segs.length || dur !== null) throw new Skip('재생목록에 모르는 표기');
      head.push(line);
    } else {
      if (dur === null || !/^seg\d+\.m4s$/.test(line)) throw new Skip('재생목록에 모르는 표기');
      segs.push({ dur, uri: line });
      dur = null;
    }
  }
  if (!ended) throw new Skip('HLS가 아직 덜 만들어짐', true);
  if (!segs.length || !head.some(l => l.startsWith('#EXT-X-MAP'))) throw new Skip('재생목록에 모르는 표기');
  return { head, segs };
}

function playlistText(head, segs, independent) {
  const target = Math.max(1, ...segs.map(s => Math.round(s.dur)));
  return [
    ...head.filter(l => independent || l !== '#EXT-X-INDEPENDENT-SEGMENTS')
      .map(l => (l.startsWith('#EXT-X-TARGETDURATION') ? `#EXT-X-TARGETDURATION:${target}` : l)),
    ...segs.flatMap(s => [`#EXTINF:${s.dur.toFixed(6)},`, s.uri]),
    '#EXT-X-ENDLIST', '',
  ].join('\n');
}

/** 나눌 계획과 새 조각 내용을 만든다(파일은 쓰지 않음). */
function plan(dir) {
  const { head, segs } = readPlaylist(fs.readFileSync(path.join(dir, 'playlist.m3u8'), 'utf8'));
  if (segs[0].dur <= KEY_FIRST_MAX) throw new Skip('첫 조각이 이미 짧음');
  const sizes = segs.slice(0, 5).map(s => {
    const st = fs.statSync(path.join(dir, s.uri), { throwIfNoEntry: false });
    if (!st) throw new Skip('조각 파일이 없음');
    return st.size;
  });
  if (sizes[0] < 300e3) throw new Skip('첫 조각이 이미 작음');
  if (sizes[0] + (sizes[1] ?? 0) + (sizes[2] ?? 0) > MAX_BYTES) throw new Skip('조각이 너무 큼');

  const init = readInit(fs.readFileSync(path.join(dir, 'init.mp4')));
  const vid = [...init.values()].find(t => t.kind === 'video');
  const parsed = segs.slice(0, 2).map(s => {
    const buf = fs.readFileSync(path.join(dir, s.uri));
    const seg = readSegment(buf, init);
    if (!seg.tracks.get(vid.id).length) throw new Skip('영상 표본이 없는 조각');
    return { ...s, buf, seg, cuts: cutPoints(seg.tracks.get(vid.id), vid.timescale) };
  });

  const keyOnly = parsed[0].cuts.some(c => c.key && c.t <= KEY_FIRST_MAX);
  if (values['keyframe-only'] && !keyOnly) throw new Skip('키프레임 간격이 넓음(--keyframe-only)', true);
  const usable = parsed.map(p => (keyOnly ? p.cuts.filter(c => c.key) : p.cuts));
  const second = parsed[1] && parsed[1].dur >= 3 ? pick(usable[1], targetsFrom(2, parsed[1].dur), parsed[1].dur) : [];

  const layout = first => {
    const cutSets = [pick(usable[0], targetsFrom(first, parsed[0].dur), parsed[0].dur), second];
    if (!cutSets[0].length) return null;
    const out = [];
    parsed.forEach((p, k) => {
      const cuts = cutSets[k];
      if (!cuts.length) { out.push({ dur: p.dur, bytes: sizes[k], uri: p.uri }); return; }   // 안 나누는 조각은 기존 것을 가리킨다
      const ends = [...cuts.map(c => c.t), p.dur];
      splitSegment(p.seg, init, cuts).forEach((parts, j) => out.push({
        dur: ends[j] - (j ? ends[j - 1] : 0), bytes: bytesOf(parts), parts, from: p, key: j === 0 || cuts[j - 1].key,
      }));
    });
    segs.slice(2, 5).forEach((s, k) => out.push({ dur: s.dur, bytes: sizes[k + 2], uri: s.uri }));
    return out;
  };
  // 끊기지 않는 가장 짧은 첫 조각. 어떻게 해도 끊기는 무거운 영상은 1초로 둔다.
  const tried = [0.5, 0.75, 1, 1.5, 2].map(layout);
  if (!tried.some(Boolean)) throw new Skip('자를 자리가 없음');
  const smaller = tried.map(o => (o && o[0].bytes <= sizes[0] * 0.8 ? o : null));
  const best = smaller.find(o => o && stall(o) === 0) ?? smaller[2] ?? smaller.find(Boolean);
  if (!best) throw new Skip('나눠도 첫 조각이 줄지 않음');

  const front = best.slice(0, best.length - segs.slice(2, 5).length);
  let n = 0;
  for (const c of front) if (c.parts) c.uri = `fast_${String(n++).padStart(3, '0')}.m4s`;
  const chunks = front.filter(c => c.parts);
  return {
    chunks,
    text: playlistText(head, [...front, ...segs.slice(2)], chunks.every(c => c.key)),
    checkA: playlistText(head, segs.slice(0, 3), false),
    checkB: playlistText(head, [...front, ...segs.slice(2, 3)], false),
    before: sizes[0], after: best[0].bytes, firstDur: best[0].dur, keyOnly,
  };
}

// ───────── 검사 ─────────

/** 앞 세 조각 구간의 모든 패킷(시각·크기·키프레임·해시)을 ffprobe로 따로 읽는다. 재생목록 해석까지 함께 본다. */
async function packets(dir, text) {
  const tmp = path.join(os.tmpdir(), `faststart-${process.pid}-${Math.random().toString(36).slice(2)}.m3u8`);
  fs.writeFileSync(tmp, text.replace(/URI="init\.mp4"/, `URI="${dir}/init.mp4"`).replace(/^(?=(seg|fast_)\d+\.m4s$)/gm, `${dir}/`));
  try {
    const { stdout, stderr } = await execFileAsync('ffprobe', ['-v', 'error', '-threads', '1', '-allowed_extensions', 'ALL',
      '-show_entries', 'packet=stream_index,pts,dts,size,flags,data_hash', '-show_data_hash', 'md5', '-of', 'csv=p=0', tmp],
    { maxBuffer: 64 * 1024 * 1024, timeout: 180_000 });
    const streams = {};
    for (const line of stdout.split('\n')) if (line) (streams[line.split(',', 1)[0]] ??= []).push(line);
    return { streams, errors: stderr.trim() };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function verify(dir, p) {
  const [a, b] = [await packets(dir, p.checkA), await packets(dir, p.checkB)];
  if (a.errors || !Object.keys(a.streams).length) throw new Skip('원래 재생목록부터 읽기 오류');
  if (b.errors || JSON.stringify(a.streams) !== JSON.stringify(b.streams)) throw new Skip('검사 불일치');
}

// ───────── 한 폴더 ─────────

function removeFast(dir) {
  let n = 0;
  const names = fs.readdirSync(dir).filter(f => f === FAST_LIST || f === FAST_TMP || FAST_CHUNK.test(f));
  names.sort((x, y) => (y === FAST_LIST) - (x === FAST_LIST));   // 재생목록부터 치워 없는 조각을 가리키는 순간이 없게
  for (const f of names) { fs.rmSync(path.join(dir, f), { force: true }); n++; }
  return n;
}

function writeSynced(file, data) {
  const fd = fs.openSync(file, 'w');
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

async function makeFast(dir, mtime, dry) {
  const p = plan(dir);
  if (dry) return { ...p, added: p.chunks.reduce((n, c) => n + c.bytes, 0) };
  let added = 0;
  try {
    removeFast(dir);   // 지난번에 끊긴 조각, 또는 HLS를 다시 만들기 전의 옛것
    for (const c of p.chunks) {
      const data = writeChunk(c.from.buf, c.from.seg, c.parts);
      writeSynced(path.join(dir, c.uri), data);
      added += data.length;
    }
    await verify(dir, p);
    if (fs.statSync(path.join(dir, 'playlist.m3u8')).mtimeMs !== mtime) throw new Skip('만드는 동안 HLS가 바뀜', true);
    writeSynced(path.join(dir, FAST_TMP), p.text);
    fs.renameSync(path.join(dir, FAST_TMP), path.join(dir, FAST_LIST));
  } catch (e) {
    if (fs.existsSync(dir)) removeFast(dir);
    throw e;
  }
  return { ...p, added };
}

// ───────── 실행 ─────────

const { values } = parseArgs({
  options: {
    ...COMMON_OPTIONS,
    ids: { type: 'string' },
    'private-of': { type: 'string' },
    sample: { type: 'string' },
    remove: { type: 'boolean', default: false },
    'keyframe-only': { type: 'boolean', default: false },
  },
});
if (values.help) {
  console.log('쓰는 법은 이 파일 맨 위 설명을 보세요.');
  process.exit(0);
}

const dirOf = row => path.join(dataDirOf(row.source), 'hls', row.filename);
const mtimeOf = f => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs;

/** 연도마다 돌아가며 한 개씩, 그 해 안에서는 고르게 퍼지도록 고른다. 같은 자료면 늘 같은 것을 고른다. */
function sampleByYear(rows, n) {
  const byYear = new Map();
  for (const r of rows) byYear.set(r.year, [...(byYear.get(r.year) ?? []), r]);
  const years = [...byYear.values()];
  const quota = years.map(() => 0);
  for (let left = Math.min(n, rows.length); left > 0;) {
    for (let y = 0; y < years.length && left > 0; y++) if (quota[y] < years[y].length) { quota[y]++; left--; }
  }
  return years.flatMap((list, y) => Array.from({ length: quota[y] }, (_, k) => list[Math.floor(((k + 0.5) * list.length) / quota[y])]));
}

const run = new NightRun(values.remove ? '빠른 재생목록 지우기' : '빠른 재생목록', values);
await main(run, async () => {
  let rows = readMedia("type = 'video'");
  if (values.ids !== undefined) {
    const ids = new Set(values.ids.split(',').map(Number));
    rows = rows.filter(r => ids.has(r.id));
    if (rows.length !== ids.size) log(`[${run.name}] --ids 중 영상이 아니거나 없는 것 ${ids.size - rows.length}개는 뺌`);
  }
  if (values['private-of'] !== undefined) {
    const who = num(values, 'private-of');
    rows = rows.filter(r => r.visibility === 'private' && r.uploaderId === who);
  }
  rows = [...new Map(rows.map(r => [`${r.source === 'peanut'}/${r.filename}`, r])).values()];
  if (rows.length) requireDirs(rows, 'hls');
  const all = rows.length;
  rows = rows.filter(r => fs.existsSync(path.join(dirOf(r), 'playlist.m3u8')));
  const reasons = new Map([['HLS가 없음', all - rows.length]]);
  const skip = why => reasons.set(why, (reasons.get(why) ?? 0) + 1);
  if (values.sample !== undefined) {
    rows = sampleByYear(rows, num(values, 'sample'));
    log(`[${run.name}] 고른 영상 id: ${rows.map(r => r.id).join(',')}`);
  }

  if (values.remove) {
    rows = rows.filter(r => fs.readdirSync(dirOf(r)).some(f => f === FAST_LIST || f === FAST_TMP || FAST_CHUNK.test(f)));
    log(`[${run.name}] 지울 폴더 ${rows.length}`);
    if (run.dry) return;
    let files = 0;
    await run.each(rows, async r => { files += removeFast(dirOf(r)); return true; });
    log(`[${run.name}] 끝: 폴더 ${run.made}개에서 파일 ${files}개를 지움`);
    return;
  }

  const skipped = new SkipList('hls-faststart-skipped.jsonl', run.dry);
  let already = 0;
  const todo = rows.filter(r => {
    const mtime = mtimeOf(path.join(dirOf(r), 'playlist.m3u8'));
    if ((mtimeOf(path.join(dirOf(r), FAST_LIST)) ?? 0) >= mtime) { already++; return false; }
    const old = skipped.get(r.id);
    if (old && old.playlistAt === mtime) { skip(old.reason); return false; }
    return true;
  });
  log(`[${run.name}] 할 것 ${todo.length} (이미 있음 ${already}, 전에 건너뜀 ${rows.length - todo.length - already}, HLS 없음 ${reasons.get('HLS가 없음')})`);

  const before = [], after = [], firstDur = [];
  let added = 0, byKey = 0;
  await run.each(todo, async r => {
    const dir = dirOf(r), mtime = mtimeOf(path.join(dir, 'playlist.m3u8'));
    if (mtime === undefined) { skip('HLS가 없음'); return false; }
    run.checkFree(dir);
    try {
      const p = await makeFast(dir, mtime, run.dry);
      before.push(p.before); after.push(p.after); firstDur.push(p.firstDur);
      added += p.added;
      if (p.keyOnly) byKey++;
      return true;
    } catch (e) {
      if (run.stopping) return false;
      const why = e instanceof Skip ? e : ['ENOSPC', 'EROFS', 'EACCES', 'EPERM', 'EMFILE', 'ENOMEM'].includes(e.code) || e.syscall?.startsWith('spawn') ? null
        : e.code === 'ENOENT' ? new Skip('만드는 동안 HLS가 바뀜', true) : new Skip(e.killed ? '시간 초과' : '읽기 오류');
      if (!why) throw e;
      skip(why.message);
      if (!why.temporary) skipped.add({ id: r.id, reason: why.message, playlistAt: mtime });
      return false;
    }
  });

  const mb = n => `${(n / 1e6).toFixed(2)}MB`;
  log(`[${run.name}] 끝${run.dry ? '(시험 — 파일은 안 씀)' : ''}: 만든 것 ${run.made} (키프레임에서만 자른 것 ${byKey}), 더한 용량 ${mb(added)}`);
  if (run.made) log(`[${run.name}] 첫 조각 크기 중앙값 ${mb(median(before))} → ${mb(median(after))}, 첫 조각 길이 중앙값 ${median(firstDur).toFixed(2)}초`);
  for (const [why, n] of [...reasons].sort((x, y) => y[1] - x[1])) if (n) log(`[${run.name}] 건너뜀 — ${why}: ${n}`);
});
