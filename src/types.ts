export type Project = {
  id: string;
  name: string;
  /** '' when no colour was chosen, otherwise #rrggbb. */
  color: string;
  /** The shape drawn before the project's name. */
  mark: string;
  createdAt: number;
  archived: boolean;
  isInbox: boolean;
  /** Where it sits in the project list. */
  position: number;
};
export type Task = {
  id: string;
  projectId: string;
  title: string;
  notes: string;
  tags: string[];
  dueDate: string;
  /** The first day it is meant to be worked on; '' when only a deadline was set. */
  startDate: string;
  completed: boolean;
  completedAt: number | null;
  archived: boolean;
  reminderId: string | null;
  reminderListId: string | null;
  dirty: boolean;
  progressDone: number;
  progressTotal: number;
  /** What the amount counts (문제, 쪽, 강…); '' for a bare number. */
  progressUnit: string;
  /** Loaded from a saved make-up that had dates there; its own are still to be set. */
  needsDate: boolean;
  reviewCount: number;
  stuck: boolean;
  queueDay: string;
  queuedAt: number;
  /** 2 must, 1 normal, 0 optional. */
  priority: number;
  postponed: number;
  steps: Step[];
  /** The step the next session counts toward; '' when none was chosen. */
  activeStep: string;
  /** Where it sits inside its project. */
  position: number;
};
export type Step = { id: string; title: string; done: boolean };
/** A project's saved make-up, as it is listed: the tasks themselves stay in the main process. */
export type TemplateSummary = {
  id: string;
  name: string;
  savedAt: number;
  taskCount: number;
  stepCount: number;
};
export type Plan = {
  id: string;
  taskId: string;
  startAt: number;
  endAt: number;
  /** The Google Calendar event the plan was copied to, if any. */
  googleEventId?: string;
  googleCalendarId?: string;
};
export type Segment = { start: number; end: number };
export type Session = {
  id: string;
  taskId: string;
  mode: 'pomo' | 'free' | 'manual';
  targetSeconds: number;
  startedAt: number;
  endedAt: number;
  seconds: number;
  segments: Segment[];
  /** The step it was spent on, if one was chosen. The title outlives the step itself. */
  stepId: string;
  stepTitle: string;
};
export type TimerState = {
  id: string;
  taskId: string;
  stepId?: string;
  mode: 'pomo' | 'free';
  targetSeconds: number;
  startedAt: number;
  status: 'running' | 'paused';
  segments: Segment[];
  segmentStart: number | null;
  elapsedSeconds: number;
  serverNow: number;
  recovered: boolean;
  overtimeFrom?: number;
};
export type CalendarEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  calendar: string;
  /** Google events made from one of this app's time plans carry the plan's ID. */
  planId?: string;
};
export type ReminderLink = { listId: string; projectId: string };
// Study options. The main process fills in defaults, so these are always present in a snapshot.
export type StudyPreferences = {
  useMode: '' | 'study' | 'work';
  studyStyle: '' | 'pomodoro' | 'quota' | 'free';
  defaultMode: 'pomo' | 'free';
  defaultMinutes: number;
  overtime: boolean;
  breakMode: 'off' | 'fixed' | 'ratio';
  breakMinutes: number;
  longBreakMinutes: number;
  longBreakEvery: number;
  breakRatio: number;
  autoStartBreak: boolean;
  autoStartNext: boolean;
  freeCapMinutes: number;
  clockDisplay: 'default' | 'elapsed' | 'hidden';
  sound: 'system' | 'chime' | 'bell' | 'soft' | 'none';
  soundVolume: number;
  idleMinutes: number;
  dayStartHour: number;
  dailyGoalType: 'none' | 'time' | 'sessions' | 'tasks';
  dailyGoalTarget: number;
  dailyGoalMin: number;
  queueCarryOver: boolean;
  shortcuts: boolean;
  openAtLogin: boolean;
  autoExportDir: string;
  queueSort: 'added' | 'priority';
  taskSort: 'recent' | 'priority' | 'due';
  projectSort: 'manual' | 'name' | 'created';
  listSort: 'manual' | 'due' | 'priority' | 'name' | 'recent';
  googlePlans: boolean;
  /** Look for a new version now and then, and download it on Windows. */
  autoUpdate: boolean;
  /** Light or dark, or whichever the computer is set to. */
  theme: 'system' | 'light' | 'dark';
  /** The mini timer folds to its mark while the pointer is away. */
  miniFold: boolean;
  /** The colour the app marks with in this workspace. */
  pointColor: PointColour;
};
/** One of the app's own markers by name, or any colour as #rrggbb. */
export type PointColour =
  'lime' | 'yellow' | 'orange' | 'pink' | 'violet' | 'sky' | 'mint' | `#${string}`;
export type Preferences = StudyPreferences & {
  username?: string;
  reminderLinks?: ReminderLink[];
  goalName?: string;
  goalDate?: string;
  /** Set when the goal runs over several days; goalDate is then its first day. */
  goalEndDate?: string;
  notifications: boolean;
  reminderListId: string;
  eventCalendarId: string;
  appleEnabled: boolean;
  googleEnabled?: boolean;
  /** The calendar whose events are shown. Empty: every calendar ticked in Google Calendar. */
  googleCalendarId?: string;
  /** The calendar time plans are copied to. Empty: the account's own. */
  googlePlanCalendarId?: string;
};
export type Rest = {
  seconds: number;
  long: boolean;
  taskId: string;
  mode: 'pomo' | 'free';
  minutes: number;
};
/** One of the separate sets of records kept in the app, with what it holds in a few numbers. */
export type Space = {
  id: string;
  name: string;
  createdAt: number;
  /** The one that is open. */
  current: boolean;
  projects: number;
  tasks: number;
  sessions: number;
  seconds: number;
  /** When its first record began and its last one ended. */
  firstAt: number | null;
  lastAt: number | null;
  goalName: string;
  goalDate: string;
  goalEndDate: string;
  /** Nothing in it at all: it can be deleted without a backup. */
  empty: boolean;
};
/** The records of a space that is not open, as statistics over several spaces read them. */
export type SpaceRecords = {
  id: string;
  name: string;
  projects: Project[];
  tasks: Task[];
  sessions: Session[];
};
export type Snapshot = {
  /** The spaces, the open one, and the ones statistics count. */
  spaces: { current: string; stats: string[]; list: Space[] };
  projects: Project[];
  tasks: Task[];
  sessions: Session[];
  plans: Plan[];
  templates: TemplateSummary[];
  settings: Preferences;
  onboarded: boolean;
  timer: TimerState | null;
  widgetVisible: boolean;
  rest:
    | (Rest & { startedAt: number; endsAt: number; remainingSeconds: number; serverNow: number })
    | null;
  pendingRest: Rest | null;
  shortcuts: { toggle: string; stop: string; widget: string };
  apple: {
    available: boolean;
    connected: boolean;
    lists: { id: string; title: string }[];
    calendars: { id: string; title: string; writable: boolean }[];
    events: CalendarEvent[];
    lastSync: number | null;
    error: string | null;
    busy: boolean;
  };
  google: {
    /** An OAuth client is at hand, shipped with the build or typed into settings. */
    available: boolean;
    ownClient: boolean;
    connected: boolean;
    account: string;
    calendars: {
      id: string;
      title: string;
      writable: boolean;
      primary: boolean;
      selected: boolean;
    }[];
    events: CalendarEvent[];
    lastSync: number | null;
    error: string | null;
    busy: boolean;
    /** Waiting for the sign-in in the browser. */
    waiting: boolean;
  };
  update: UpdateState;
};
/** New versions from GitHub. */
export type UpdateState = {
  /** auto: downloaded and applied (Windows); manual: only announced (macOS); none: never asked. */
  mode: 'auto' | 'manual' | 'none';
  status: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error';
  current: string;
  latest: string;
  /** 0 to 1 while downloading. */
  progress: number;
  error: string;
  /** The release's page. */
  url: string;
  checkedAt: number;
};
export type API = {
  platform: string;
  command: <T = unknown>(name: string, payload?: unknown) => Promise<T>;
  onState: (callback: (state: Snapshot) => void) => () => void;
  onNotice: (callback: (message: string) => void) => () => void;
  onSound: (callback: (kind: string) => void) => () => void;
  /** Null while the mini timer's bar is open; folded, how far along the bar its mark is drawn. */
  onFold: (callback: (fold: { shift: number } | null) => void) => () => void;
};
declare global {
  interface Window {
    focusdesk: API;
  }
}

export type SettingsPage =
  | 'screen'
  | 'study'
  | 'timer'
  | 'rest'
  | 'sound'
  | 'goal'
  | 'desktop'
  | 'spaces'
  | 'records'
  | 'apple'
  | 'google'
  | 'update'
  | 'about';
/** The window opened over the workspace, if any. */
export type DialogState =
  | { type: 'task'; task?: Task; projectId?: string }
  | { type: 'project'; project?: Project }
  | { type: 'addSession' }
  | { type: 'plan'; taskId?: string }
  | { type: 'planDetail'; plan: Plan }
  | { type: 'editSession'; session: Session }
  | { type: 'deleteSession'; session: Session }
  | { type: 'goal' }
  | { type: 'settings'; page?: SettingsPage }
  | { type: 'profile' }
  | { type: 'guide' }
  | { type: 'schedule'; task: Task }
  | { type: 'template'; mode: 'save' | 'load'; project: Project }
  | { type: 'dates'; taskIds: string[] }
  // `back`: opened from the settings, which come back when it closes.
  | { type: 'space'; back?: boolean }
  | { type: 'spaceDelete'; space: Space }
  | null;
