// A lived-in workspace for screenshots: `?seed=demo` on a database nobody has used yet.
const MIN = 60000;
const pad = (n) => String(n).padStart(2, '0');
const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const at = (h, m = 0, n = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};

function seedDemo(store) {
  store.updateProfile(
    { username: '소타', goalName: '', goalDate: '' },
    { completeOnboarding: true },
  );
  store.setSetting('preferences', {
    ...store.getSetting('preferences', {}),
    breakMode: 'fixed',
    breakMinutes: 5,
    dailyGoalType: 'time',
    dailyGoalTarget: 180,
    dailyGoalMin: 60,
    goalName: '기말고사',
    goalDate: day(9),
    goalEndDate: day(12),
  });
  const math = store.addProject({ name: '공학수학', color: '#4a7fd0' }),
    shop = store.addProject({ name: '밤식빵 가게 납품', color: '#d1911a' }),
    circuit = store.addProject({ name: '회로이론', color: '#2f9e77' }),
    old = store.addProject({ name: '가을 축제 부스', color: '#cc92a6' }),
    next = store.addProject({ name: '겨울 계절학기', color: '#ac9ae6' });
  const add = (p, title, dueDate = '', extra = {}) =>
    store.addTask({ projectId: p.id, title, tags: [], dueDate, ...extra });
  const laplace = add(math, '라플라스 변환 3장 문제', day(0), { tags: ['과제'] }),
    quote = add(shop, '거래처 견적 정리', day(0), { tags: ['거래처'] }),
    rlc = add(circuit, 'RLC 회로 과제', day(2), {
      tags: ['과제', '실험'],
      notes: '공진 주파수 그래프는 로그 눈금으로 다시 그리기. 3번은 조교님께 질문.',
    }),
    jan = add(shop, '1월 납품 일정표', day(3), { tags: ['일정'] }),
    review = add(math, '기말 오답 정리', day(1), { tags: ['복습'] }),
    contract = add(shop, '납품 계약서 검토', day(4), { tags: ['거래처'] }),
    fourier = add(math, '푸리에 급수 요약', day(7), { startDate: day(3) }),
    cost = add(shop, '밤식빵 신제품 원가표', day(9));
  add(circuit, '연산증폭기 예습', '', { tags: ['예습'] });
  const late = add(circuit, '실험 보고서 재제출', day(-2), { tags: ['실험'] });
  const booth = add(old, '부스 배치도 그리기', day(-40)),
    menu = add(old, '밤식빵 시식 메뉴 정하기', day(-38));
  add(old, '정산표 마무리', day(-30));
  const shelved = add(math, '지난 학기 필기 스캔');
  add(next, '교재 1장 훑어보기');
  add(next, '수강 신청 확인', day(5));

  store.updateTaskExtras(rlc.id, {
    priority: 2,
    steps: [
      { title: '회로도 다시 그리기' },
      { title: '공진 주파수 계산' },
      { title: '그래프와 결론 쓰기' },
    ],
  });
  const { steps } = store.task(rlc.id);
  store.updateTaskExtras(rlc.id, { toggleStep: steps[0].id });
  store.updateTaskExtras(rlc.id, { activeStep: steps[1].id });
  store.updateTaskExtras(review.id, {
    priority: 2,
    progressTotal: 120,
    progressDone: 45,
    progressUnit: '문제',
    reviewCount: 2,
    queueDay: day(0),
  });
  store.updateTaskExtras(contract.id, { priority: 1, queueDay: day(0) });
  store.updateTaskExtras(cost.id, { priority: 0, queueDay: day(0) });
  store.setQueueOrder([review.id, contract.id, cost.id]);
  store.updateTaskExtras(late.id, { stuck: true });

  const plan = (t, startAt, endAt) => store.addPlan({ taskId: t.id, startAt, endAt });
  plan(laplace, at(9), at(10));
  plan(quote, at(10, 30), at(11, 30));
  plan(rlc, at(15), at(16));
  plan(jan, at(16, 30), at(17, 30));
  plan(review, at(10, 0, 1), at(11, 30, 1));
  plan(contract, at(14, 0, 1), at(15, 0, 1));
  plan(fourier, at(9, 0, 3), at(10, 0, 3));
  plan(laplace, at(13, 0, -4), at(14, 0, -4));

  // Opened in the morning, today's records that would still lie ahead are left out.
  const rec = (t, startedAt, endedAt) => {
    if (endedAt <= Date.now()) store.addManualSession({ taskId: t.id, startedAt, endedAt });
  };
  rec(laplace, at(9, 5), at(9, 55));
  rec(quote, at(10, 35), at(11, 5));
  rec(rlc, at(13, 10), at(13, 30));
  // Three weeks and a bit of records, uneven on purpose; the same ones every run.
  const pool = [laplace, quote, rlc, review, contract];
  for (let d = 1; d <= 24; d++) {
    if (d % 7 === 5) continue; // a day off
    let t = at(8 + (d % 3), (d * 13) % 40, -d);
    const count = 1 + ((d * 5) % 4);
    for (let i = 0; i < count; i++) {
      const m = 22 + ((d * 17 + i * 31) % 58);
      rec(pool[(d + i) % pool.length], t, t + m * MIN);
      t += (m + 20 + ((d + i) % 3) * 45) * MIN;
    }
  }
  rec(booth, at(15, 0, -36), at(16, 20, -36));
  rec(menu, at(19, 0, -35), at(19, 50, -35));
  rec(shelved, at(20, 0, -33), at(20, 40, -33));

  const done = (t, when) =>
    store.db
      .prepare('UPDATE tasks SET completed=1, completedAt=? WHERE id=?')
      .run(Math.min(when, Date.now()), t.id);
  done(laplace, at(10));
  done(quote, at(11, 10));
  done(booth, at(17, 0, -36));
  done(menu, at(20, 0, -35));
  done(add(shop, '납품처에 전화하기'), at(12, 20));
  store.updateTask(shelved.id, { archived: true });
  store.saveTemplate(math.id, '과목 한 학기 구성');
  store.saveTemplate(shop.id, '신규 거래처 준비');
  store.archiveProject(old.id, true);
  // Lists sorted by 'last changed' must not depend on ties.
  store.db.prepare('UPDATE tasks SET updatedAt = ? + position * 1000').run(Date.now() - 3600000);
}

/** The demo with a day nobody could get through: short and long plans, two at once, long names. */
function seedBusy(store) {
  seedDemo(store);
  const projects = store.projects(),
    by = (name) => projects.find((project) => project.name === name);
  const shop = by('밤식빵 가게 납품'),
    math = by('공학수학'),
    circuit = by('회로이론');
  const long = store.addProject({
    name: '거다이맥스 최고급 밤식빵 출시 준비 위원회',
    color: '#c65b4a',
  });
  const add = (p, title) => store.addTask({ projectId: p.id, title, tags: [], dueDate: day(0) });
  const plan = (t, startAt, endAt) => store.addPlan({ taskId: t.id, startAt, endAt });
  // Half done and left: the colour stops right where the capsule's letter stands.
  const mail = add(shop, '아침 메일 확인');
  plan(mail, at(8), at(8, 15));
  if (at(8, 8) <= Date.now())
    store.addManualSession({ taskId: mail.id, startedAt: at(8), endedAt: at(8, 8) });
  plan(add(math, '점심 전 10분 암기'), at(11, 30), at(11, 45));
  plan(
    add(
      long,
      '거다이맥스 최고급 밤식빵 신제품 출시 전에 거래처 세 곳에 보낼 견적서와 납품 일정표를 한 번에 정리해서 보내기',
    ),
    at(12, 30),
    at(14, 30),
  );
  plan(add(circuit, '조교님 면담'), at(15, 30), at(16));
  plan(add(math, '기말 대비 모의고사 한 회 통으로 풀기'), at(18), at(21));
  plan(add(shop, '내일 납품 상자 확인'), at(21), at(21, 30));
  plan(add(math, '오답 다시 보기'), at(21, 30), at(22));
}

/** Someone who has used the app for a while, on a day with nothing in it yet. */
function seedEmpty(store) {
  seedDemo(store);
  for (const plan of store.plans())
    if (plan.startAt >= at(0) && plan.startAt < at(24)) store.deletePlan(plan.id);
  store.db.prepare('DELETE FROM sessions WHERE startedAt >= ?').run(at(0));
}
module.exports = { seedDemo, SEEDS: { demo: seedDemo, busy: seedBusy, empty: seedEmpty } };
