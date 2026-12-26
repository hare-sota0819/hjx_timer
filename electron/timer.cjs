const { randomUUID } = require('node:crypto');
class Timer {
  constructor(
    store,
    {
      now = Date.now,
      onChange = () => {},
      onComplete = () => {},
      overtime = () => false,
      onOvertime = () => {},
    } = {},
  ) {
    this.store = store;
    this.now = now;
    this.onChange = onChange;
    this.onComplete = onComplete;
    this.overtime = overtime;
    this.onOvertime = onOvertime;
    this.load();
  }
  // Takes up the session the store holds, as it was left. Also called when the store has become
  // another space's.
  load() {
    const saved = this.store.getSetting('activeTimer');
    this.state = saved || null;
    // Recovery stops at the last persisted heartbeat; never charge offline time.
    if (this.state?.status === 'running') {
      const end = Math.max(
        this.state.segmentStart,
        this.state.lastHeartbeat || this.state.segmentStart,
      );
      this.closeSegment(end);
      this.state.status = 'paused';
      this.state.recovered = true;
      this.persist();
    }
  }
  elapsed(at = this.now()) {
    if (!this.state) return 0;
    const t = this.state;
    const completed = t.segments.reduce((sum, s) => sum + (s.end - s.start) / 1000, 0);
    const value =
      completed + (t.status === 'running' ? Math.max(0, at - t.segmentStart) / 1000 : 0);
    return t.mode === 'pomo' ? Math.min(t.targetSeconds, value) : value;
  }
  snapshot() {
    return this.state
      ? { ...this.state, elapsedSeconds: this.elapsed(), serverNow: this.now() }
      : null;
  }
  persist() {
    this.store.setSetting('activeTimer', this.state);
  }
  emit() {
    this.onChange(this.snapshot());
  }
  start(taskId, mode, minutes = 30) {
    const task = this.store.task(taskId);
    if (
      !task ||
      task.archived ||
      task.completed ||
      this.store.projects().find((p) => p.id === task.projectId)?.archived
    )
      throw new Error('진행 중인 업무를 선택해 주세요.');
    if (!['pomo', 'free'].includes(mode)) throw new Error('올바른 측정 모드를 선택해 주세요.');
    if (mode === 'pomo' && (!Number.isInteger(minutes) || minutes < 1 || minutes > 240))
      throw new Error('집중 시간은 1–240분 사이로 지정해 주세요.');
    if (this.state) throw new Error('현재 세션을 종료한 후 새 세션을 시작해 주세요.');
    const now = this.now();
    this.state = {
      id: randomUUID(),
      taskId,
      // The step chosen for this task, if it is still open. Optional: most sessions have none.
      stepId:
        (task.steps || []).find((step) => step.id === task.activeStep && !step.done)?.id || '',
      mode,
      targetSeconds: mode === 'pomo' ? minutes * 60 : 0,
      startedAt: now,
      segmentStart: now,
      segments: [],
      lastHeartbeat: now,
      status: 'running',
      recovered: false,
    };
    this.persist();
    this.emit();
    return this.snapshot();
  }
  closeSegment(at) {
    const t = this.state;
    if (!t || t.status !== 'running') return;
    const past = t.segments.reduce((sum, s) => sum + (s.end - s.start) / 1000, 0);
    const end =
      t.mode === 'pomo'
        ? Math.min(at, t.segmentStart + Math.max(0, t.targetSeconds - past) * 1000)
        : at;
    if (end > t.segmentStart) t.segments.push({ start: t.segmentStart, end });
    t.segmentStart = null;
  }
  pause() {
    if (!this.state || this.state.status !== 'running') return;
    this.closeSegment(this.now());
    this.state.status = 'paused';
    this.persist();
    this.emit();
  }
  resume() {
    if (!this.state || this.state.status !== 'paused') return;
    const now = this.now();
    this.state.status = 'running';
    this.state.segmentStart = now;
    this.state.lastHeartbeat = now;
    this.state.recovered = false;
    this.persist();
    this.emit();
  }
  // Says which step the running session is for; '' takes the label off again.
  setStep(stepId) {
    const t = this.state;
    if (!t) return;
    const steps = this.store.task(t.taskId)?.steps || [];
    t.stepId = steps.some((step) => step.id === stepId) ? stepId : '';
    this.persist();
    this.emit();
  }
  stop() {
    if (!this.state) return null;
    const seconds = this.elapsed();
    this.closeSegment(this.now());
    const t = this.state;
    const step = t.stepId
      ? (this.store.task(t.taskId)?.steps || []).find((item) => item.id === t.stepId)
      : null;
    const session = {
      id: t.id,
      taskId: t.taskId,
      stepId: step ? step.id : '',
      stepTitle: step ? step.title : '',
      mode: t.mode,
      targetSeconds: t.targetSeconds,
      startedAt: t.startedAt,
      endedAt: t.segments.at(-1)?.end || this.now(),
      seconds,
      segments: t.segments,
    };
    this.store.saveSessionAndClearTimer(session);
    // Not stored: tells the caller this free session began as a pomodoro that reached its target.
    if (t.overtimeFrom) session.overtimeFrom = t.overtimeFrom;
    this.state = null;
    this.emit();
    return session;
  }
  // +5분: a pomodoro can grow up to the 240-minute limit that exported records allow.
  extend(minutes = 5) {
    const t = this.state;
    if (!t || t.mode !== 'pomo') throw new Error('진행 중인 뽀모도로가 없어요.');
    if (!Number.isInteger(minutes) || minutes < 1 || t.targetSeconds + minutes * 60 > 14400)
      throw new Error('세션은 최대 240분까지 늘릴 수 있어요.');
    t.targetSeconds += minutes * 60;
    this.persist();
    this.emit();
    return this.snapshot();
  }
  // Idle auto-pause ends the segment where the input stopped, not at the moment it was noticed.
  pauseAt(at) {
    const t = this.state;
    if (!t || t.status !== 'running') return;
    this.closeSegment(Math.min(this.now(), Math.max(t.segmentStart, at)));
    t.status = 'paused';
    this.persist();
    this.emit();
  }
  tick() {
    if (!this.state || this.state.status !== 'running') return;
    if (this.state.mode === 'pomo' && this.elapsed() >= this.state.targetSeconds) {
      // Overtime continues the same session as a free one, which keeps exported records valid.
      if (this.overtime()) {
        this.state.overtimeFrom = this.state.targetSeconds;
        this.state.mode = 'free';
        this.state.targetSeconds = 0;
        this.state.lastHeartbeat = this.now();
        this.persist();
        this.emit();
        this.onOvertime(this.snapshot());
        return;
      }
      const result = this.stop();
      this.onComplete(result);
      return;
    }
    this.state.lastHeartbeat = this.now();
    this.persist();
    this.emit();
  }
}
module.exports = { Timer };
