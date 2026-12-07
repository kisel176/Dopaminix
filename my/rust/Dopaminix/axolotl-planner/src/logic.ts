import type { Lang } from "./i18n";

export type Priority = "high" | "med" | "low";
export type Theme = "light" | "dark";

export type Sub = { id: string; text: string; done: boolean };
export type Task = {
  id: string;
  title: string;
  subs: Sub[];
  mins: number;
  priority: Priority;
  due?: string;
  startAt?: string;
  done: boolean;
  touched: number;
};
export type Ev = { id: string; date: string; text: string };
export type Attachment = { name: string; path: string };
export type Note = {
  id: string;
  text: string;
  at: number;
  attachments?: Attachment[];
  ideaPath?: string;
};
export type ScheduleSlot = {
  id: string;
  date: string;
  start: string;
  end: string;
  label: string;
  taskId?: string;
};
export type Settings = {
  theme: Theme;
  lang: Lang;
  shortcut: string;
  excludedWindows: string[];
};
export type State = {
  notes: Note[];
  tasks: Task[];
  events: Ev[];
  hunger: number;
  lastHungerAt: number;
  schedule: ScheduleSlot[];
  scheduleCustom: boolean;
  settings: Settings;
  lastRemindAt: number;
};

/** 24 часа от 0 до 100 голода = 864 000 мс на 1% */
export const HUNGER_STEP_MS = 864_000;

export const uid = () => Math.random().toString(36).slice(2, 9);
export const iso = (d: Date) => d.toLocaleDateString("sv");
const hhmm = (d: Date) =>
  `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

export const PRIORITY_ORDER: Record<Priority, number> = { high: 0, med: 1, low: 2 };

export const defaultSettings: Settings = {
  theme: "light",
  lang: "ru",
  shortcut: "Ctrl+Alt+Space",
  excludedWindows: [],
};

export function createInitialState(): State {
  const now = Date.now();
  const tasks: Task[] = [
    {
      id: uid(),
      title: "Подготовить проект",
      subs: [
        { id: uid(), text: "Собрать информацию", done: false },
        { id: uid(), text: "Написать черновик", done: false },
        { id: uid(), text: "Оформить презентацию", done: false },
        { id: uid(), text: "Проверить факты", done: false },
        { id: uid(), text: "Сделать диаграммы", done: false },
        { id: uid(), text: "Подготовить выводы", done: false },
        { id: uid(), text: "Отправить на проверку", done: false },
      ],
      mins: 105,
      priority: "high",
      due: iso(new Date()),
      done: false,
      touched: now,
    },
    { id: uid(), title: "Купить продукты", subs: [], mins: 35, priority: "med", done: false, touched: now },
    { id: uid(), title: "Позвонить маме", subs: [], mins: 20, priority: "low", done: false, touched: now },
  ];
  return {
    notes: [],
    tasks,
    events: [],
    hunger: 20,
    lastHungerAt: now,
    schedule: buildSchedule(tasks),
    scheduleCustom: false,
    settings: defaultSettings,
    lastRemindAt: now,
  };
}

export function applyElapsedHunger(state: State, now = Date.now()): State {
  const last = state.lastHungerAt || now;
  const steps = Math.floor((now - last) / HUNGER_STEP_MS);
  if (steps <= 0) return state;
  return {
    ...state,
    hunger: Math.min(100, state.hunger + steps),
    lastHungerAt: last + steps * HUNGER_STEP_MS,
  };
}

export function normalizeState(raw: Partial<State> | null | undefined): State {
  const base = createInitialState();
  if (!raw) return base;
  const tasks = (raw.tasks ?? base.tasks).map(t => ({
    ...t,
    priority: t.priority ?? "med",
    subs: t.subs ?? [],
  }));
  const settings: Settings = {
    ...defaultSettings,
    ...(raw.settings ?? {}),
    excludedWindows: raw.settings?.excludedWindows ?? [],
  };
  const schedule = raw.schedule && raw.schedule.length ? raw.schedule : buildSchedule(tasks);
  return applyElapsedHunger({
    notes: raw.notes ?? [],
    tasks,
    events: raw.events ?? [],
    hunger: typeof raw.hunger === "number" ? raw.hunger : 20,
    lastHungerAt: raw.lastHungerAt ?? Date.now(),
    schedule,
    scheduleCustom: Boolean(raw.scheduleCustom),
    settings,
    lastRemindAt: raw.lastRemindAt ?? Date.now(),
  });
}

/** Разбор текста заметки/задачи. */
export function parse(text: string, priority: Priority = "med"): Task {
  const lines = text.split("\n").map(s => s.trim()).filter(Boolean);
  let title = lines[0] || "Новое задание";
  let rawSubs = lines.slice(1).map(s => s.replace(/^[-*•\d.)]+\s*/, ""));

  if (!rawSubs.length && title.includes(":")) {
    const [head, tail] = title.split(/:(.+)/);
    const parts = (tail || "").split(/[,;]/).map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      title = head.trim();
      rawSubs = parts;
    }
  }

  const subs: Sub[] = rawSubs.map(s => ({ id: uid(), text: s, done: false }));
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(ч|час|часа|часов|м|мин|минут)/i);
  const mins = m
    ? Math.max(10, Math.round(parseFloat(m[1].replace(",", ".")) * (m[2].toLowerCase().startsWith("ч") ? 60 : 1)))
    : Math.max(25, subs.length * 15);

  const tm = text.match(/(?:в\s*)?(\d{1,2}):(\d{2})/);
  const startAt = tm && +tm[1] < 24 && +tm[2] < 60
    ? `${tm[1].padStart(2, "0")}:${tm[2]}`
    : undefined;

  const d = new Date();
  let due: string | undefined;
  if (/послезавтра/i.test(text)) { d.setDate(d.getDate() + 2); due = iso(d); }
  else if (/завтра/i.test(text)) { d.setDate(d.getDate() + 1); due = iso(d); }
  else if (/сегодня/i.test(text) || startAt) due = iso(d);

  return {
    id: uid(),
    title,
    subs,
    mins,
    priority,
    due,
    startAt,
    done: false,
    touched: Date.now(),
  };
}

/** Разбор строки расписания вида "14:00-15:00 Встреча" или "14:00 Встреча". */
export function parseSlotInput(text: string): ScheduleSlot {
  const range = text.match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})\s*(.*)/);
  if (range) {
    return {
      id: uid(),
      date: iso(new Date()),
      start: range[1].padStart(5, "0"),
      end: range[2].padStart(5, "0"),
      label: range[3].trim() || "Дело",
    };
  }
  const single = text.match(/(\d{1,2}):(\d{2})\s*(.*)/);
  if (single) {
    const h = +single[1], m = +single[2];
    const start = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    const endMins = h * 60 + m + 30;
    const end = `${String(Math.floor(endMins / 60) % 24).padStart(2, "0")}:${String(endMins % 60).padStart(2, "0")}`;
    return { id: uid(), date: iso(new Date()), start, end, label: single[3].trim() || "Дело" };
  }
  const now = new Date();
  now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
  const start = hhmm(now);
  now.setMinutes(now.getMinutes() + 30);
  return { id: uid(), date: iso(now), start, end: hhmm(now), label: text.trim() };
}

export function suggestSubtasks(title: string): string[] {
  const t = title.toLowerCase();
  if (/проект|презентац|отч[её]т|доклад|project|report/.test(t)) {
    return ["Собрать информацию", "Написать черновик", "Оформить результат", "Финальная проверка"];
  }
  if (/купить|магазин|продукт|покуп|buy|shop/.test(t)) {
    return ["Составить список", "Сходить в магазин", "Разобрать покупки"];
  }
  if (/убор|комнат|дом|поряд|clean/.test(t)) {
    return ["Убрать лишнее со стола", "Протереть поверхности", "Пропылесосить"];
  }
  if (/уч[её]б|курс|экзамен|книг|подготов|study/.test(t)) {
    return ["Изучить материалы", "Сделать краткий конспект", "Закрепить на практике"];
  }
  return ["Подготовка", "Основной этап", "Проверка и завершение"];
}

export function buildSchedule(tasks: Task[], now = new Date()): ScheduleSlot[] {
  const items = tasks
    .filter(t => !t.done)
    .sort(
      (a, b) =>
        PRIORITY_ORDER[a.priority ?? "med"] - PRIORITY_ORDER[b.priority ?? "med"] ||
        (a.due ?? "9").localeCompare(b.due ?? "9") ||
        (a.startAt ?? "99:99").localeCompare(b.startAt ?? "99:99") ||
        a.touched - b.touched
    )
    .flatMap(t => {
      const parts = t.subs.filter(s => !s.done).map(s => s.text);
      if (!parts.length) parts.push(t.title);
      const m = Math.max(10, Math.round(t.mins / parts.length));
      return parts.map((label, i) => ({
        task: t,
        label,
        m,
        key: t.id + "_" + i,
        startAt: i === 0 ? t.startAt : undefined,
      }));
    });

  const cur = new Date(now);
  cur.setMinutes(Math.ceil(cur.getMinutes() / 15) * 15, 0, 0);
  if (cur.getHours() < 9) cur.setHours(9, 0, 0, 0);

  return items.map(it => {
    if (it.startAt) {
      const [hh, mm] = it.startAt.split(":").map(Number);
      const pinned = new Date(cur);
      if (it.task.due) {
        const [yy, mo, dd] = it.task.due.split("-").map(Number);
        pinned.setFullYear(yy, mo - 1, dd);
      }
      pinned.setHours(hh, mm, 0, 0);
      if (pinned > cur) cur.setTime(pinned.getTime());
    }
    if (cur.getHours() * 60 + cur.getMinutes() + it.m > 21 * 60) {
      cur.setDate(cur.getDate() + 1);
      cur.setHours(9, 0, 0, 0);
    }
    const start = new Date(cur);
    cur.setMinutes(cur.getMinutes() + it.m);
    const slot: ScheduleSlot = {
      id: uid(),
      date: iso(start),
      start: hhmm(start),
      end: hhmm(cur),
      label: it.label,
      taskId: it.task.id,
    };
    cur.setMinutes(cur.getMinutes() + 10);
    return slot;
  });
}

export function findDueReminder(state: State, now = new Date()): { title: string; urgent: boolean } | null {
  const nowMs = now.getTime();
  const THIRTY_MIN = 30 * 60 * 1000;
  if (nowMs - (state.lastRemindAt || 0) < THIRTY_MIN) {
    const todayStr = iso(now);
    const curMins = now.getHours() * 60 + now.getMinutes();
    const soon = state.schedule.find(sl => {
      if (sl.date !== todayStr) return false;
      const [h, m] = sl.start.split(":").map(Number);
      const diff = h * 60 + m - curMins;
      return diff >= 0 && diff <= 15;
    });
    if (soon && nowMs - (state.lastRemindAt || 0) > 10 * 60 * 1000) {
      return { title: soon.label, urgent: true };
    }
    return null;
  }

  const active = state.tasks
    .filter(t => !t.done)
    .sort((a, b) => PRIORITY_ORDER[a.priority ?? "med"] - PRIORITY_ORDER[b.priority ?? "med"]);
  if (!active.length) return null;
  return { title: active[0].title, urgent: false };
}

/** Разбивка длинной записи на заголовок (с ... если длинная) и подпункты. */
export function splitNoteLines(text: string): { head: string; subs: string[] } {
  const lines = text.split("\n").map(s => s.trim()).filter(Boolean);
  if (lines.length > 1) {
    return { head: lines[0], subs: lines.slice(1) };
  }
  const single = lines[0] || "";
  if (single.length > 90) {
    const sentences = single.split(/(?<=[.!?])\s+/).filter(Boolean);
    if (sentences.length > 1) {
      return { head: sentences[0], subs: sentences.slice(1) };
    }
    return { head: single, subs: [single] };
  }
  return { head: single, subs: [] };
}
