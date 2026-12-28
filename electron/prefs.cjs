// Preferences added for study-style options. Every value is validated here so
// the renderer can send a partial patch and older databases get defaults.
const SPEC = {
  // What the app is used for. Empty on installs from before the question existed; treated as study.
  useMode: { type: 'enum', values: ['', 'study', 'work'], fallback: '' },
  studyStyle: { type: 'enum', values: ['', 'pomodoro', 'quota', 'free'], fallback: '' },
  defaultMode: { type: 'enum', values: ['pomo', 'free'], fallback: 'pomo' },
  defaultMinutes: { type: 'int', min: 1, max: 240, fallback: 30 },
  // When a pomodoro reaches its target, keep measuring instead of stopping.
  overtime: { type: 'bool', fallback: false },
  breakMode: { type: 'enum', values: ['off', 'fixed', 'ratio'], fallback: 'off' },
  breakMinutes: { type: 'int', min: 1, max: 60, fallback: 5 },
  longBreakMinutes: { type: 'int', min: 1, max: 90, fallback: 15 },
  longBreakEvery: { type: 'int', min: 2, max: 12, fallback: 4 },
  // 'ratio' rests one minute for every N minutes of focus.
  breakRatio: { type: 'int', min: 2, max: 10, fallback: 5 },
  autoStartBreak: { type: 'bool', fallback: true },
  autoStartNext: { type: 'bool', fallback: false },
  // Free sessions notify once after this many minutes. 0 turns the cap off.
  freeCapMinutes: { type: 'int', min: 0, max: 600, fallback: 0 },
  clockDisplay: { type: 'enum', values: ['default', 'elapsed', 'hidden'], fallback: 'default' },
  sound: { type: 'enum', values: ['system', 'chime', 'bell', 'soft', 'none'], fallback: 'system' },
  soundVolume: { type: 'int', min: 0, max: 100, fallback: 60 },
  // Pause after this many minutes without keyboard or mouse input. 0 turns it off.
  idleMinutes: { type: 'int', min: 0, max: 60, fallback: 0 },
  // Records before this hour count toward the previous day.
  dayStartHour: { type: 'int', min: 0, max: 12, fallback: 0 },
  dailyGoalType: { type: 'enum', values: ['none', 'time', 'sessions', 'tasks'], fallback: 'none' },
  dailyGoalTarget: { type: 'int', min: 1, max: 1440, fallback: 180 },
  dailyGoalMin: { type: 'int', min: 0, max: 1440, fallback: 0 },
  queueCarryOver: { type: 'bool', fallback: false },
  shortcuts: { type: 'bool', fallback: true },
  openAtLogin: { type: 'bool', fallback: false },
  autoExportDir: { type: 'string', max: 1000, fallback: '' },
  // The day's queue in the order tasks were added, or with must-do tasks first.
  queueSort: { type: 'enum', values: ['added', 'priority'], fallback: 'added' },
  taskSort: { type: 'enum', values: ['recent', 'priority', 'due'], fallback: 'recent' },
  // The project list: as arranged by hand, or kept in an order the app works out. Dragging
  // anything while an automatic order is on turns that order into the hand-made one.
  projectSort: { type: 'enum', values: ['manual', 'name', 'created'], fallback: 'manual' },
  listSort: {
    type: 'enum',
    values: ['manual', 'due', 'priority', 'name', 'recent'],
    fallback: 'manual',
  },
  // With Google Calendar connected, new time plans are copied into it unless the user unticks this.
  googlePlans: { type: 'bool', fallback: true },
  autoUpdate: { type: 'bool', fallback: true },
  // Light or dark, or whichever the computer is set to.
  theme: { type: 'enum', values: ['system', 'light', 'dark'], fallback: 'system' },
  // The mini timer folds to a small mark while the pointer is away. Off keeps the bar open.
  miniFold: { type: 'bool', fallback: true },
  // The colour the app marks with. A space's own: each can be marked in another.
  pointColor: {
    type: 'enum',
    values: ['lime', 'yellow', 'orange', 'pink', 'violet', 'sky', 'mint'],
    // Or any other, as #rrggbb.
    colour: true,
    fallback: 'lime',
  },
};

function valid(spec, value) {
  if (spec.type === 'bool') return typeof value === 'boolean';
  if (spec.type === 'int') return Number.isInteger(value) && value >= spec.min && value <= spec.max;
  if (spec.type === 'enum')
    return (
      spec.values.includes(value) ||
      (!!spec.colour && typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value))
    );
  return typeof value === 'string' && value.length <= spec.max;
}

// Returns only the study preferences present in `input`, rejecting bad values.
function pickPreferences(input) {
  const picked = {};
  for (const [key, spec] of Object.entries(SPEC)) {
    if (input?.[key] === undefined) continue;
    if (!valid(spec, input[key])) throw new Error('설정 값을 확인해 주세요.');
    picked[key] = input[key];
  }
  return picked;
}

function withDefaults(preferences = {}) {
  const result = { ...preferences };
  for (const [key, spec] of Object.entries(SPEC))
    if (!valid(spec, result[key])) result[key] = spec.fallback;
  return result;
}

module.exports = { pickPreferences, withDefaults };
