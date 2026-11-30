/**
 * POST /api/apply
 * 체험 페이지 신청 팝업의 내용을 검증한 뒤 Google 스프레드시트(Apps Script)에 기록합니다.
 *
 * 요청: {
 *   studentName, phone, grade, interest, detail, passageTitle,
 *   ctaPosition, utmSource, consent, consentVersion, website(스팸 방지용 숨은 칸)
 * }
 *
 * 환경 변수
 *   SHEET_WEBHOOK_URL  (필수) Apps Script 웹 앱 배포 주소 (…/exec)
 *   SHEET_SECRET       (필수) Apps Script 스크립트 속성의 SHEET_SECRET 과 같은 값
 *   ALLOWED_ORIGINS    (선택) 다른 도메인에서 호출을 허용할 때, 쉼표로 구분
 */
const GRADES = ['초5', '초6', '중1', '중2', '중3', '기타'];
const INTERESTS = ['게임', '연예인', 'SNS', '스포츠', 'Youtube', '웹툰', '직접 입력', ''];
const CTA_POSITIONS = ['cta_main', 'cta_limit'];
const NAME_RE = /^[가-힣a-zA-Z·\s]{2,20}$/;

const json = (status, body) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

function cleanText(v, max) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function formatPhone(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  if (!/^01[016789]\d{7,8}$/.test(d)) return null;
  return d.length === 10
    ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`
    : `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}

function validate(b) {
  if (!b || typeof b !== 'object') return { error: 'body' };
  const studentName = cleanText(b.studentName, 20);
  if (!NAME_RE.test(studentName)) return { error: 'studentName' };
  const phone = formatPhone(b.phone);
  if (!phone) return { error: 'phone' };
  const grade = String(b.grade || '');
  if (!GRADES.includes(grade)) return { error: 'grade' };
  const interest = String(b.interest || '');
  if (!INTERESTS.includes(interest)) return { error: 'interest' };
  if (b.consent !== true) return { error: 'consent' };

  return {
    data: {
      studentName,
      phone,
      grade,
      interest: interest || '-',
      detail: cleanText(b.detail, 100),
      passageTitle: cleanText(b.passageTitle, 80),
      ctaPosition: CTA_POSITIONS.includes(b.ctaPosition) ? b.ctaPosition : 'cta_main',
      utmSource: /^[\w-]{1,40}$/.test(String(b.utmSource || '')) ? b.utmSource : 'direct',
      consentVersion: /^v\d{1,3}$/.test(String(b.consentVersion || '')) ? b.consentVersion : 'v1',
    },
  };
}

function originAllowed(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    if (new URL(origin).host === new URL(req.url).host) return true;
  } catch { return false; }
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return allowed.includes(origin);
}

export default async (req) => {
  if (req.method !== 'POST') return json(405, { code: 'method_not_allowed' });
  if (!originAllowed(req)) return json(403, { code: 'forbidden' });

  let body;
  try { body = await req.json(); } catch { return json(400, { code: 'invalid_input' }); }

  // 숨은 칸이 채워져 있으면 봇으로 보고 저장하지 않음 (봇에게는 성공처럼 응답)
  if (body && body.website) return json(200, { ok: true });

  const v = validate(body);
  if (v.error) return json(400, { code: 'invalid_input', field: v.error });

  const url = process.env.SHEET_WEBHOOK_URL;
  const secret = process.env.SHEET_SECRET;
  if (!url || !secret) {
    console.error('apply: missing SHEET_WEBHOOK_URL or SHEET_SECRET');
    return json(500, { code: 'config' });
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret, ...v.data }),
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let out = null;
    try { out = JSON.parse(text); } catch { /* Apps Script 오류 페이지 등 */ }
    if (!out) throw new Error(`sheet bad response (HTTP ${res.status})`);
    if (out.ok) return json(200, { ok: true });
    if (out.code === 'duplicate') return json(409, { code: 'duplicate' });
    throw new Error(`sheet error: ${out.code || 'unknown'}`);
  } catch (e) {
    // 이름·연락처는 로그에 남기지 않습니다.
    console.error('apply failed:', e.name, e.message);
    return json(502, { code: 'save_failed' });
  }
};

export const config = { path: '/api/apply' };
