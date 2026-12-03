/**
 * POST /api/generate
 * 체험 페이지에서 받은 관심사·학년으로 AI 지문을 만들어 돌려줍니다.
 *
 * 요청: { interest: "연예인", detail: "요즘 리센느라는 그룹에 푹 빠져 있어요", grade: "초5" }
 * 응답: { title: "...", paragraphs: ["...", "..."] }
 *
 * 프롬프트는 /prompts 폴더의 파일을 읽어 씁니다. (코드 수정 없이 프롬프트만 고칠 수 있음)
 *
 * 환경 변수
 *   ANTHROPIC_API_KEY   (필수) Claude API 키
 *   ANTHROPIC_MODEL     (선택) 기본 claude-haiku-5-5
 *   DAILY_LIMIT_PER_IP  (선택) 같은 IP의 하루 최대 생성 횟수, 기본 10 (0이면 제한 없음)
 *   AI_TIMEOUT_MS       (선택) AI 응답 대기 한도, 기본 25000
 *   IP_HASH_SALT        (선택) IP를 저장할 때 섞는 임의 문자열
 *   ALLOWED_ORIGINS     (선택) 다른 도메인에서 호출을 허용할 때, 쉼표로 구분
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const GRADES = ['초5', '초6', '중1', '중2', '중3', '기타'];
const INTERESTS = ['게임', '연예인', 'SNS', '스포츠', 'Youtube', '웹툰', '직접 입력'];
const CUSTOM = '직접 입력';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT_PER_IP ?? 10);
const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 25000);

const json = (status, body) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

// ---------- 프롬프트 파일 읽기 ----------
let promptCache = null;

async function findPromptDir() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'prompts'),
    process.env.LAMBDA_TASK_ROOT && path.resolve(process.env.LAMBDA_TASK_ROOT, 'prompts'),
    path.resolve(here, 'prompts'),
    path.resolve(here, '..', 'prompts'),
    path.resolve(here, '..', '..', 'prompts'),
    path.resolve(here, '..', '..', '..', 'prompts'),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      await fs.access(path.join(dir, 'passage-system.md'));
      return dir;
    } catch { /* 다음 후보 */ }
  }
  throw new Error('prompts_not_found');
}

async function loadPrompts() {
  if (promptCache) return promptCache;
  const dir = await findPromptDir();
  const read = (f) => fs.readFile(path.join(dir, f), 'utf8');
  const [system, user, levels, example] = await Promise.all([
    read('passage-system.md'),
    read('passage-user.md'),
    read('grade-levels.json'),
    read('style-example.md'),
  ]);
  promptCache = { system, user, levels: JSON.parse(levels), example };
  return promptCache;
}

const fill = (tpl, vars) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ''));

function buildPrompt(p, input) {
  let level = p.levels[input.grade] || p.levels['중1'];
  if (level && level.sameAs) level = p.levels[level.sameAs];
  const system = `${p.system.trim()}\n\n# 문체 예시\n${p.example.trim()}`;
  const user = fill(p.user, {
    interest: input.interest,
    detail: input.detail || '없음',
    grade: input.grade,
    paragraphs: level.paragraphs,
    chars: level.chars,
    level: level.level,
  });
  return { system, user };
}

// ---------- 입력 검증 ----------
function cleanText(v, max) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f<>{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function validate(body) {
  if (!body || typeof body !== 'object') return null;
  const interest = String(body.interest || '');
  const grade = String(body.grade || '');
  const detail = cleanText(body.detail, 100);
  if (!INTERESTS.includes(interest) || !GRADES.includes(grade)) return null;
  if (interest === CUSTOM && detail.length < 2) return null;
  return { interest, grade, detail };
}

// ---------- 같은 IP 하루 생성 횟수 제한 (Netlify Blobs) ----------
async function checkQuota(ip) {
  if (!ip || !DAILY_LIMIT) return { ok: true };
  let getStore;
  try {
    ({ getStore } = await import('@netlify/blobs'));
  } catch {
    return { ok: true };                        // 로컬 등 Blobs가 없는 환경
  }
  try {
    const store = getStore('trial-usage');
    const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);   // 한국 날짜
    const hash = crypto.createHash('sha256').update(ip + (process.env.IP_HASH_SALT || 'gocampus')).digest('hex').slice(0, 32);
    const key = `${day}/${hash}`;
    const current = (await store.get(key, { type: 'json' })) || { n: 0 };
    if (current.n >= DAILY_LIMIT) return { ok: false };
    return { ok: true, commit: () => store.setJSON(key, { n: current.n + 1 }) };
  } catch (e) {
    console.error('quota check skipped:', e.name);
    return { ok: true };
  }
}

// ---------- 다른 사이트에서의 호출 막기 ----------
function originAllowed(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    if (new URL(origin).host === new URL(req.url).host) return true;
  } catch { return false; }
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return allowed.includes(origin);
}

// ---------- AI 호출 ----------
// 결과를 '도구 입력' 형식으로 받아서, 지문 속 따옴표 등 때문에 JSON이 깨지는 일을 막습니다.
const PASSAGE_TOOL = {
  name: 'submit_passage',
  description: '완성한 지문을 제출한다. 지문을 만들 수 없으면 refused를 true로 하고 reason만 채운다.',
  input_schema: {
    type: 'object',
    properties: {
      refused: { type: 'boolean', description: '지문을 만들 수 없으면 true, 지문을 제출하면 false' },
      reason: { type: 'string', enum: ['unsafe', 'unclear'], description: 'refused가 true일 때 거절 사유' },
      title: { type: 'string', description: '지문 제목' },
      paragraphs: { type: 'array', items: { type: 'string' }, description: '지문 문단 목록 (항목 하나가 문단 하나)' },
    },
    required: ['refused'],
  },
};

const RETRY_STATUS = [408, 429, 500, 502, 503, 504, 529];

async function callClaude({ system, user }, timeoutMs) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw Object.assign(new Error('missing ANTHROPIC_API_KEY'), { code: 'config' });

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 4096,
      system,
      messages: [{ role: 'user', content: user }],
      tools: [PASSAGE_TOOL],
      tool_choice: { type: 'tool', name: PASSAGE_TOOL.name },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`AI HTTP ${res.status}: ${detail.slice(0, 300)}`), {
      code: 'ai_error',
      detail: `http_${res.status}`,
      retry: RETRY_STATUS.includes(res.status),
    });
  }
  return res.json();
}

function parsePassage(data) {
  const blocks = data?.content || [];
  let obj = blocks.find((b) => b.type === 'tool_use' && b.name === PASSAGE_TOOL.name)?.input;

  // 혹시 도구 대신 글로 답한 경우를 위한 예비 처리
  if (!obj) {
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    try { obj = JSON.parse(text.slice(start, end + 1)); } catch { obj = null; }
  }
  if (!obj) throw Object.assign(new Error(`no passage (stop_reason: ${data?.stop_reason})`), { code: 'ai_format', detail: 'format', retry: true });
  if (obj.refused === true) return { refused: true, reason: obj.reason === 'unclear' ? 'unclear' : 'unsafe' };

  const title = cleanText(obj.title, 80);
  const paragraphs = Array.isArray(obj.paragraphs)
    ? obj.paragraphs.map((p) => String(p ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 8)
    : [];
  if (!title || !paragraphs.length) {
    throw Object.assign(new Error(`empty passage (stop_reason: ${data?.stop_reason})`), { code: 'ai_format', detail: 'format', retry: true });
  }
  return { title, paragraphs };
}

// 일시적인 오류(서버 혼잡, 형식 오류)는 시간이 남아 있으면 한 번 더 시도합니다.
async function generateWithRetry(prompt) {
  const started = Date.now();
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const remaining = AI_TIMEOUT_MS - (Date.now() - started);
    if (remaining < 6000) break;
    try {
      return parsePassage(await callClaude(prompt, remaining));
    } catch (e) {
      lastError = e;
      console.error(`generate attempt ${attempt} failed:`, e.code || e.name, e.message);
      if (!e.retry || attempt === 2 || Date.now() - started > 12000) break;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastError || Object.assign(new Error('no time left'), { name: 'TimeoutError' });
}

// ---------- 핸들러 ----------
export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { code: 'method_not_allowed' });
  if (!originAllowed(req)) return json(403, { code: 'forbidden' });

  let body;
  try { body = await req.json(); } catch { return json(400, { code: 'invalid_input' }); }
  const input = validate(body);
  if (!input) return json(400, { code: 'invalid_input' });

  const quota = await checkQuota(context?.ip);
  if (!quota.ok) return json(429, { code: 'limit_reached' });

  let prompts;
  try {
    prompts = await loadPrompts();
  } catch (e) {
    console.error('prompt load failed:', e.message);
    return json(500, { code: 'config' });
  }

  // AI 응답을 기다리는 부분은 스트리밍 응답으로 보냅니다.
  // 일반 함수는 실행 제한이 약 10초라 긴 지문이 중간에 끊기지만, 스트리밍 응답은 더 오래 기다릴 수 있습니다.
  return streamJson(async () => {
    try {
      const passage = await generateWithRetry(buildPrompt(prompts, input));
      if (passage.refused) {
        return { code: passage.reason === 'unclear' ? 'unclear_topic' : 'unsafe_topic' };
      }
      if (quota.commit) await quota.commit().catch(() => {});
      return passage;
    } catch (e) {
      // 입력값(관심사 등)은 로그에 남기지 않습니다.
      console.error('generate failed:', e.code || e.name, e.message);
      if (e.name === 'TimeoutError') return { code: 'timeout' };
      if (e.code === 'config') return { code: 'config' };
      return { code: 'ai_error', detail: e.detail || 'unknown' };   // detail: 원인 확인용 (http_429, format 등)
    }
  });
};

/**
 * 결과 JSON을 스트리밍으로 보냅니다.
 * 바로 공백 한 칸을 보내 응답을 시작하고, 기다리는 동안 몇 초마다 공백을 보낸 뒤 마지막에 JSON을 보냅니다.
 * (JSON 앞의 공백은 해석할 때 무시됩니다)
 * 성공: { title, paragraphs } / 실패: { code }
 */
function streamJson(work) {
  const enc = new TextEncoder();
  let timer = null;
  const body = new ReadableStream({
    async start(controller) {
      const push = (s) => { try { controller.enqueue(enc.encode(s)); } catch { /* 연결 끊김 */ } };
      push(' ');
      timer = setInterval(() => push(' '), 4000);
      let out;
      try { out = await work(); } catch { out = { code: 'ai_error' }; }
      clearInterval(timer);
      push(JSON.stringify(out));
      try { controller.close(); } catch { /* 이미 닫힘 */ }
    },
    cancel() { clearInterval(timer); },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export const config = { path: '/api/generate' };
