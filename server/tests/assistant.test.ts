// The AI assistant (Smart Advisor): Arabic matching, signed confirmations,
// answer parsing, tool permissions and the built-in (local) Arabic commands.
// Pure checks: no database, no AI service.
import { normalizeArabic, bestMatches, courseCodes, firstNumber, nameTokens } from '../assistant/arabic.js';
import { signAction, verifyAction, markUsed } from '../assistant/actions.js';
import { splitReply, toSpeech, systemPrompt } from '../assistant/prompt.js';
import { speakNumbers, arabicNumber } from '../assistant/spoken.js';
import { toolsFor, TOOLS } from '../assistant/tools.js';
import { localAnswer, countAr } from '../assistant/local.js';
import { pcmToWav } from '../assistant/providers/gemini.js';
import type { AssistantCaller, ToolContext } from '../assistant/types.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string) {
  if (condition) {
    console.log(`✅ PASS: ${name}`);
    passed++;
  } else {
    console.error(`❌ FAIL: ${name}`);
    failed++;
  }
}

// ---------------------------------------------------------------- Arabic text
assert(normalizeArabic('أحْمَد') === normalizeArabic('احمد'), 'hamza and diacritics are ignored (أحْمَد = احمد)');
assert(normalizeArabic('سارة') === normalizeArabic('ساره'), 'ta marbuta = ha (سارة = ساره)');
assert(normalizeArabic('مصطفى') === normalizeArabic('مصطفي'), 'alef maqsura = ya');
assert(firstNumber('معدلهم أقل من ٢٫٥') === 2.5, 'Arabic-Indic digits and decimal comma are read (٢٫٥ → 2.5)');
assert(JSON.stringify(courseCodes('سجل له cs201 و MA-211')) === JSON.stringify(['CS 201', 'MA 211']), 'course codes are found in any spelling');
assert(JSON.stringify(nameTokens('الطالب عبد الرحمن علي')) === JSON.stringify(['عبد الرحمن', 'علي']), '«عبد الرحمن» is one name; «الطالب» is not a name');

const people = [
  { id: '1', nameAr: 'عمر فاروق عبد الرحمن', nameEn: 'Omar Farouk', code: '20230142' },
  { id: '2', nameAr: 'عمر خليل', nameEn: 'Omar Khalil', code: '2021001' },
  { id: '3', nameAr: 'سارة أحمد الكردي', nameEn: 'Sara Ahmed', code: '20210001' },
];
assert(bestMatches('عمر', people).length === 2, 'a first name shared by two students returns both (the assistant asks which)');
assert(bestMatches('عمر فاروق', people).map(p => p.id).join() === '1', 'first + family name picks one student');
assert(bestMatches('ساره الكردى', people).map(p => p.id).join() === '3', 'spelling variants still match (ساره الكردى)');
assert(bestMatches('20210001', people).map(p => p.id).join() === '3', 'the student code matches exactly');
assert(bestMatches('محمد', people).length === 0, 'no match → nobody (never a guess)');
assert(countAr(1, 'إنذار واحد', 'إنذاران', 'إنذارات', 'إنذاراً') === 'إنذار واحد' && countAr(2, 'إنذار واحد', 'إنذاران', 'إنذارات', 'إنذاراً') === 'إنذاران' && countAr(4, 'إنذار واحد', 'إنذاران', 'إنذارات', 'إنذاراً') === '4 إنذارات' && countAr(12, 'إنذار واحد', 'إنذاران', 'إنذارات', 'إنذاراً') === '12 إنذاراً', 'Arabic counted nouns (1, 2, 3-10, 11+)');

// ---------------------------------------------------------------- signed confirmations
const req = { method: 'POST' as const, path: '/advisor/registration-requests/r1/decision', body: { decision: 'APPROVE' } };
const { token } = signAction({ u: 'user_advisor', t: 'decide_registration_request', r: req, doneAr: 'تم', doneEn: 'Done' });
const ok = verifyAction(token, 'user_advisor');
assert(ok.r.path === req.path && ok.t === 'decide_registration_request', 'a confirmation token carries exactly the request to run');
const tryVerify = (tk: string, user: string, now?: number) => {
  try {
    verifyAction(tk, user, now);
    return 'OK';
  } catch (e: any) {
    return e.message;
  }
};
const [body, mac] = token.split('.');
const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), r: { ...req, path: '/users/user_admin' } })).toString('base64url');
assert(tryVerify(`${forged}.${mac}`, 'user_advisor') === 'BAD_SIGNATURE', 'changing the request inside the token is detected (HMAC)');
assert(tryVerify(token, 'user_student') === 'WRONG_USER', 'another user cannot use the token');
assert(tryVerify(token, 'user_advisor', Date.now() + 11 * 60 * 1000) === 'EXPIRED', 'the token expires after 10 minutes');
markUsed(ok);
assert(tryVerify(token, 'user_advisor') === 'ALREADY_USED', 'a confirmed change cannot run twice');

// ---------------------------------------------------------------- answers
const split = splitReply('<reply>المعدل **1.78**\n- إعادة CS 201</reply>\n<speech>معدلك 1.78.</speech>');
assert(split.text.startsWith('المعدل **1.78**') && split.speech === 'معدلك 1.78.', 'the written reply and the spoken sentence are separated');
const noTags = splitReply('**عدد الطلاب**: 12\n- أحمد\n- منى');
assert(!noTags.speech.includes('**') && noTags.speech.includes('عدد الطلاب'), 'without a <speech> part, a clean spoken version is made from the reply');
assert(toSpeech('x'.repeat(1000)).length <= 320, 'the spoken version stays short');
assert(speakNumbers('معدلك 1.78 وحضورك 66.7% في CS 210.') === 'معدلك واحد فاصلة ثمانية وسبعون وحضورك ستة وستون فاصلة سبعة بالمئة في سي إس مئتين وعشرة.', 'spoken numbers: GPA, percentage and course code in correct Arabic words');
assert(speakNumbers('المعدل 2.00 والحد 2.5') === 'المعدل اثنان والحد اثنان فاصلة خمسة', 'trailing zeros are not read (2.00 → اثنان)');
assert(arabicNumber(15) === 'خمسة عشر' && arabicNumber(101) === 'مئة وواحد' && arabicNumber(2026) === 'ألفان وستة وعشرون' && arabicNumber(39) === 'تسعة وثلاثون', 'whole numbers in words (15, 101, 2026, 39)');
assert(speakNumbers('العام 2026/2027 الساعة 10:30') === 'العام 2026/2027 الساعة 10:30', 'academic years and times are left for the voice to read');
assert(speakNumbers('GPA 1.78', 'en') === 'GPA 1.78', 'English speech is left as it is');
assert(speakNumbers('أَقَلُّ مِنْ 2.00') === 'أَقَلُّ مِنْ اثنين' && speakNumbers('أَيْ نَحْوَ 38.61%') === 'أَيْ نَحْوَ ثمانية وثلاثين فاصلة واحد وستين بالمئة', 'after a preposition the number takes the genitive (من اثنين، نحو ثمانية وثلاثين)');
assert(speakNumbers('هُوَ 39 طَالِبًا مِنْ أَصْلِ 101') === 'هُوَ تسعة وثلاثون طَالِبًا مِنْ أَصْلِ مئة وواحد' && speakNumbers('بِنِسْبَةِ 66.7%') === 'بِنِسْبَةِ ستة وستين فاصلة سبعة بالمئة', 'elsewhere it stays nominative (هو تسعة وثلاثون); بنسبة takes the genitive');
assert(speakNumbers('أَنْهَى 121 سَاعَةً وَمُعَدَّلُهُ 1.35') === 'أَنْهَى مئة وواحد وعشرين سَاعَةً وَمُعَدَّلُهُ واحد فاصلة خمسة وثلاثون' && speakNumbers('وَكَانَ 1.29 وَيَبْلُغُ 66.7%') === 'وَكَانَ واحد فاصلة تسعة وعشرين وَيَبْلُغُ ستة وستين فاصلة سبعة بالمئة', 'after a verb whose object the number is (أنهى، وكان، ويبلغ) it takes -ين; as a predicate (ومعدله 1.35) it does not');
assert(speakNumbers('مُعَدَّلُكَ 1.78 فِي CS 210.') === 'مُعَدَّلُكَ واحد فاصلة ثمانية وسبعون فِي سي إس مئتين وعشرة.', 'numbers are read correctly inside a vocalised sentence');

// ---------------------------------------------------------------- tools and permissions
const names = TOOLS.map(t => t.name);
assert(new Set(names).size === names.length, 'tool names are unique');
assert(TOOLS.every(t => t.parameters?.type === 'object' && t.description.length > 20), 'every tool has a description and an object schema');
const studentTools = toolsFor('STUDENT').map(t => t.name);
assert(!studentTools.includes('find_students') && !studentTools.includes('get_student_profile'), 'a student cannot search or read other students');
assert(!studentTools.includes('decide_registration_request') && !studentTools.includes('send_message_to_students'), 'a student cannot approve or message');
assert(toolsFor('PROCESS_OFFICER').every(t => t.kind !== 'write'), 'student affairs (read-only) gets no tool that changes data');
assert(toolsFor('ACADEMIC_ADVISOR').some(t => t.name === 'decide_registration_request'), 'an advisor can propose approving a registration');
assert(!toolsFor('TEACHING_ASSISTANT').some(t => t.name === 'save_student_grade'), 'a teaching assistant cannot enter grades');
assert(toolsFor('ADMIN').some(t => t.name === 'update_bylaw_rule'), 'the administrator can propose a bylaw change');
assert(TOOLS.filter(t => t.kind === 'write').every(t => !!t.propose && !t.run), 'tools that change data only propose (they run after confirmation)');

const advisor: AssistantCaller = { id: 'user_advisor', email: 'advisor@example.com', nameAr: 'د. محمود صقر', nameEn: 'Dr. Mahmoud', role: 'ACADEMIC_ADVISOR', advisorId: 'adv1' };
const prompt = systemPrompt(advisor, 'ar', '/advisor/dashboard');
assert(prompt.includes('Smart Advisor') && prompt.includes('advisor-registration') && prompt.includes('<speech>'), 'the instructions name the assistant, list the pages and the answer format');
assert(prompt.includes('advisor-dashboard (فرز الطلاب)'), 'the instructions say which page the user is on');
assert(prompt.includes('مشكولةً تشكيلاً كاملاً') && prompt.includes('لا GPA'), 'the spoken sentence is asked for fully vocalised (تشكيل) and without English words, so the voice reads it right');

// ---------------------------------------------------------------- built-in Arabic commands
function fakeCtx(caller: AssistantCaller, lang: 'ar' | 'en' = 'ar'): ToolContext {
  const students = [
    { id: 's1', studentCode: '2021019', nameAr: 'زياد خليل', nameEn: 'Ziad Khalil', advisorId: 'adv1', cumulativeGpa: 1.35, riskLevel: 'CRITICAL', warningCount: 2, consecutiveWarnings: 2, records: [] },
    { id: 's2', studentCode: '2021020', nameAr: 'منى سالم', nameEn: 'Mona Salem', advisorId: 'adv1', cumulativeGpa: 3.4, riskLevel: 'LOW', warningCount: 0, consecutiveWarnings: 0, records: [] },
  ];
  return {
    caller,
    lang,
    api: { get: async (path: string) => (path === '/advisor/students' ? students : null) as any, send: async () => ({}) as any },
    emit: () => {},
    memo: new Map(),
    currentPath: '/',
    stepSeq: (() => {
      let i = 0;
      return () => `s${++i}`;
    })(),
  };
}
async function local(caller: AssistantCaller, text: string) {
  const calls: { name: string; args: any }[] = [];
  const canned: Record<string, any> = {
    get_registration_followup: { term: 'خريف', counts: { REGISTERED: 5, PENDING: 0, NOT_STARTED: 2, CHANGES_REQUESTED: 0, DRAFT: 0 }, students: [{ name: 'زياد خليل' }], totalInList: 1 },
    get_student_profile: { name: 'زياد خليل', code: '2021019', level: 4, gpa: 1.35, previousGpa: 1.29, completedCredits: 121, remainingCredits: 13, warnings: 2, consecutiveWarnings: 2, risk: { level: 'CRITICAL', levelAr: 'حرج', reasons: [] }, failedCourses: [], currentCourses: [] },
    get_my_academic_summary: { name: 'عمر', gpa: 1.78, previousGpa: 2.15, completedCredits: 58, remainingCredits: 76, warnings: 2, consecutiveWarnings: 2, risk: { level: 'CRITICAL', levelAr: 'حرج', reasons: [] }, failedCourses: [{ code: 'CS 201', name: 'هياكل بيانات' }], currentCourses: [] },
    find_students: { total: 1, shown: 1, students: [{ name: 'زياد خليل', code: '2021019', gpa: 1.35, warnings: 2, risk: 'CRITICAL' }] },
  };
  const exec = async (name: string, args: any) => {
    calls.push({ name, args });
    return canned[name] ?? { ok: true };
  };
  const answer = await localAnswer(text, fakeCtx(caller), exec);
  return { answer, calls, names: calls.map(c => c.name) };
}

const student: AssistantCaller = { id: 'user_student', email: 'student@example.com', nameAr: 'عمر', nameEn: 'Omar', role: 'STUDENT', studentId: 'stu_omar' };
const officer: AssistantCaller = { id: 'user_process', email: 'process@example.com', nameAr: 'سامي', nameEn: 'Sami', role: 'PROCESS_OFFICER' };

const r1 = await local(student, 'معدلي كام ووضعي ايه؟');
assert(r1.names.includes('get_my_academic_summary') && r1.calls.some(c => c.name === 'ui_open_page' && c.args.page === 'student-dashboard'), 'student «معدلي كام» → reads the record and opens «لوحتي»');
assert(r1.answer.speech.includes('1.78') && r1.answer.speech.includes('إنذاران'), 'the spoken answer gives the GPA and the warnings in proper Arabic');

const r2 = await local(advisor, 'مين لسه ما سجلش؟ ونزلهم اكسل');
assert(r2.names.includes('get_registration_followup') && r2.calls.some(c => c.name === 'download_excel' && c.args.stage === 'NOT_STARTED'), 'advisor «مين لسه ما سجلش ونزلهم اكسل» → follow-up + Excel of those not registered');
assert(r2.calls.some(c => c.name === 'ui_click' && c.args.target === 'لم يسجّل بعد'), '…and presses the «لم يسجّل بعد» tile on the page');

const r3 = await local(advisor, 'شوف ظروف الطالب زياد خليل');
assert(r3.calls.some(c => c.name === 'get_student_profile' && c.args.student === 'زياد خليل') && r3.names.includes('ui_open_student'), 'advisor «شوف ظروف زياد خليل» → reads his file and shows him on screen');
assert(r3.answer.text.includes('التوصيات'), '…with recommendations');

const r4 = await local(advisor, 'الطلاب اللي معدلهم أقل من 2');
assert(r4.calls.some(c => c.name === 'find_students' && c.args.max_gpa === 2) && r4.calls.some(c => c.name === 'ui_click' && c.args.target === 'تحت معدل 2.00'), 'advisor «معدلهم أقل من 2» → searches GPA < 2 and presses the filter tile');

const r5 = await local(officer, 'ابعت رسالة للطلاب اللي ما سجلوش: سجلوا');
assert(r5.calls.length === 0 && r5.answer.text.includes('اطلاع فقط'), 'student affairs asking to send a message is told it is read-only (nothing runs)');

const r6 = await local(advisor, 'ابعت رسالة للطلاب اللي معدلهم أقل من 1.5: احضروا جلسة الإرشاد');
const msg = r6.calls.find(c => c.name === 'send_message_to_students');
assert(!!msg && msg.args.max_gpa === 1.5 && msg.args.message.includes('احضروا'), 'advisor message to GPA < 1.5 → a proposal with the filter and the text after «:»');

const r7 = await local(advisor, 'xyz qwe');
assert(r7.calls.length === 0 && r7.answer.text.includes('جرّب'), 'something not understood → examples, and nothing is run');

// ---------------------------------------------------------------- voice
const wav = pcmToWav(Buffer.alloc(4800), 24000);
assert(wav.toString('ascii', 0, 4) === 'RIFF' && wav.toString('ascii', 8, 12) === 'WAVE' && wav.readUInt32LE(24) === 24000 && wav.length === 44 + 4800, 'Gemini PCM speech is wrapped as a valid 24 kHz WAV');

console.log(`\nRESULTS: ${passed} PASSED, ${failed} FAILED`);
if (failed) process.exit(1);
