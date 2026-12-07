import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Axolotl } from "./Axolotl";
import desktopIconSvg from "./assets/desktop-icon.svg";
import runningAxoSvg from "./assets/running-axolotl.svg";
import { TEXTS } from "./i18n";
import {
  HUNGER_STEP_MS,
  Note,
  Priority,
  ScheduleSlot,
  State,
  Task,
  applyElapsedHunger,
  buildSchedule,
  createInitialState,
  findDueReminder,
  iso,
  normalizeState,
  parse,
  parseSlotInput,
  splitNoteLines,
  suggestSubtasks,
  uid,
} from "./logic";

type TabId = "note" | "task" | "schedule" | "events";
type OverlayMode = "none" | "walk" | "remind";

const PRIORITY_CYCLE: Record<Priority, Priority> = { high: "med", med: "low", low: "high" };
const PRIORITY_DOT: Record<Priority, string> = { high: "🔴", med: "🟡", low: "🟢" };

const dayTitle = (dateIso: string, lang: "ru" | "en") => {
  const [y, m, d] = dateIso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(lang === "ru" ? "ru" : "en", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
};

const monthTitle = (y: number, m: number, lang: "ru" | "en") =>
  new Date(y, m, 1).toLocaleDateString(lang === "ru" ? "ru" : "en", {
    month: "long",
    year: "numeric",
  });

function TabIcon({ id }: { id: TabId }) {
  if (id === "note") {
    return (
      <svg viewBox="0 0 24 24" className="ticon">
        <rect x="4" y="3" width="13" height="17" rx="2" fill="#e9f5ee" stroke="#1d2b30" strokeWidth="2" />
        <path d="M7 8h7M7 12h5M7 16h4" stroke="#1d2b30" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M15 15l5-5 2 2-5 5-3 1z" fill="#ffd166" stroke="#1d2b30" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    );
  }
  if (id === "task") {
    return (
      <svg viewBox="0 0 24 24" className="ticon">
        <rect x="5" y="4" width="14" height="17" rx="2.5" fill="#fffaf0" stroke="#1d2b30" strokeWidth="2" />
        <rect x="9" y="2" width="6" height="4" rx="1" fill="#9fb8b4" stroke="#1d2b30" strokeWidth="1.6" />
        <path d="M8 10l1.5 1.5L12 9M14 10.5h3M8 15l1.5 1.5L12 14M14 15.5h3" stroke="#1d2b30" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </svg>
    );
  }
  if (id === "schedule") {
    return (
      <svg viewBox="0 0 24 24" className="ticon">
        <rect x="3" y="5" width="18" height="16" rx="2.5" fill="#e7f4f4" stroke="#1d2b30" strokeWidth="2" />
        <path d="M3 10h18M8 3v4M16 3v4" stroke="#1d2b30" strokeWidth="2" strokeLinecap="round" />
        <circle cx="8" cy="14" r="1.2" fill="#1d2b30" />
        <circle cx="12" cy="14" r="1.2" fill="#1d2b30" />
        <circle cx="16" cy="14" r="1.2" fill="#1d2b30" />
        <circle cx="8" cy="17.5" r="1.2" fill="#1d2b30" />
        <circle cx="12" cy="17.5" r="1.2" fill="#6fd16f" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="ticon">
      <path
        d="M12 3l2.7 5.6 6.2.9-4.5 4.4 1.1 6.1L12 17l-5.5 3 1.1-6.1L3.1 9.5l6.2-.9z"
        fill="#ffd15c"
        stroke="#1d2b30"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ImportanceFace({ level }: { level: Priority }) {
  if (level === "low") {
    return (
      <svg viewBox="0 0 36 36" className="imp-face">
        <circle cx="18" cy="18" r="15" fill="#4ce3a1" stroke="#1a1c35" strokeWidth="2.6" />
        <ellipse cx="13" cy="14" rx="2.1" ry="3" fill="#1a1c35" />
        <ellipse cx="23" cy="14" rx="2.1" ry="3" fill="#1a1c35" />
        <path d="M12 21 Q18 27 24 21" fill="none" stroke="#1a1c35" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (level === "med") {
    return (
      <svg viewBox="0 0 36 36" className="imp-face">
        <circle cx="18" cy="18" r="15" fill="#ffffff" stroke="#1a1c35" strokeWidth="2.6" />
        <ellipse cx="13.5" cy="14.5" rx="2" ry="3" fill="#1a1c35" />
        <ellipse cx="22.5" cy="14.5" rx="2" ry="3" fill="#1a1c35" />
        <path d="M12.5 22.5 L23.5 22.5" stroke="#1a1c35" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 36 36" className="imp-face">
      <circle cx="18" cy="18" r="15" fill="#ff6699" stroke="#1a1c35" strokeWidth="2.6" />
      <ellipse cx="14" cy="13" rx="3.4" ry="4.4" fill="#fff" stroke="#1a1c35" strokeWidth="2" />
      <ellipse cx="22" cy="13" rx="3.4" ry="4.4" fill="#fff" stroke="#1a1c35" strokeWidth="2" />
      <circle cx="14.5" cy="13.5" r="1.4" fill="#1a1c35" />
      <circle cx="21.5" cy="13.5" r="1.4" fill="#1a1c35" />
      <circle cx="18" cy="23.5" r="4.2" fill="#1a1c35" />
    </svg>
  );
}

async function load(): Promise<State> {
  try {
    const s = await invoke<string>("load_state");
    return normalizeState(s ? JSON.parse(s) : null);
  } catch {
    const l = localStorage.getItem("axo");
    return normalizeState(l ? JSON.parse(l) : null);
  }
}

function LauncherIcon() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const dragRef = useRef<{ sx: number; sy: number; moved: boolean }>({ sx: 0, sy: 0, moved: false });

  useEffect(() => {
    load().then(s => setTheme(s.settings.theme));
    const unlisten = listen<string>("theme-sync", e => {
      if (e.payload === "dark" || e.payload === "light") setTheme(e.payload);
    });
    return () => { unlisten.then(f => f()); };
  }, []);

  const onMouseDown = (e: React.MouseEvent) => {
    dragRef.current = { sx: e.screenX, sy: e.screenY, moved: false };
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (e.buttons !== 1 || dragRef.current.moved) return;
    if (Math.hypot(e.screenX - dragRef.current.sx, e.screenY - dragRef.current.sy) > 5) {
      dragRef.current.moved = true;
      invoke("mark_launcher_moved").catch(() => {});
      getCurrentWindow().startDragging().catch(() => {});
    }
  };

  const onClick = () => {
    if (!dragRef.current.moved) {
      invoke("open_main").catch(() => {});
    }
  };

  return (
    <div className="launcher-wrap" data-theme={theme}>
      <button
        className="launcher-btn"
        title="Dopaminix"
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onClick={onClick}
      >
        <img src={desktopIconSvg} className="launcher-svg" alt="Dopaminix" draggable={false} />
      </button>
    </div>
  );
}

export default function App() {
  const isLauncher = useMemo(() => new URLSearchParams(location.search).get("mode") === "launcher", []);
  if (isLauncher) return <LauncherIcon />;

  // Всегда открывается на вкладке "Запись"
  const [tab, setTab] = useState<TabId>("note");
  const [s, setS] = useState<State>(createInitialState);
  const [ready, setReady] = useState(false);

  const [text, setText] = useState("");
  const [prio, setPrio] = useState<Priority>("med");
  const [noteSearch, setNoteSearch] = useState("");
  const [noteOpen, setNoteOpen] = useState<Record<string, boolean>>({});
  const [editNoteId, setEditNoteId] = useState<string | null>(null);

  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [editSub, setEditSub] = useState<string | null>(null);
  const [editSlot, setEditSlot] = useState<string | null>(null);

  const [food, setFood] = useState(0);
  const [eating, setEating] = useState(false);
  const [hearts, setHearts] = useState(0);
  const [appear, setAppear] = useState(0);

  // Перетаскивание аксолотля мышкой
  const [axoOffset, setAxoOffset] = useState({ x: 0, y: 0 });
  const [axoGrabbed, setAxoGrabbed] = useState(false);
  const axoDrag = useRef<{ active: boolean; sx: number; sy: number; moved: boolean }>({
    active: false,
    sx: 0,
    sy: 0,
    moved: false,
  });

  const [overlayMode, setOverlayMode] = useState<OverlayMode>("none");
  const [remindText, setRemindText] = useState<string>("");
  const [walkPhraseIdx, setWalkPhraseIdx] = useState(0);

  // Настройки
  const [showSettings, setShowSettings] = useState(false);
  const [recordingKey, setRecordingKey] = useState(false);
  const [hotkeyMsg, setHotkeyMsg] = useState("");
  const [autostart, setAutostart] = useState(true);
  const [exclInput, setExclInput] = useState("");
  const [openWinList, setOpenWinList] = useState<string[]>([]);

  const today = new Date();
  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth());
  const [day, setDay] = useState(iso(today));
  const sr = useRef(s);
  sr.current = s;

  const t = TEXTS[s.settings.lang];

  useEffect(() => {
    load().then(x => {
      setS(x);
      if (x.tasks[0]) setOpen({ [x.tasks[0].id]: true });
      invoke("set_shortcut", { shortcut: x.settings.shortcut }).catch(() => {});
      invoke("sync_theme", { theme: x.settings.theme }).catch(() => {});
      invoke<boolean>("get_autostart").then(setAutostart).catch(() => {});
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!ready) return;
    const j = JSON.stringify(s);
    invoke("save_state", { data: j }).catch(() => localStorage.setItem("axo", j));
  }, [s, ready]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", s.settings.theme);
    invoke("sync_theme", { theme: s.settings.theme }).catch(() => {});
  }, [s.settings.theme]);

  // Запись горячих клавиш нажатием кнопок
  useEffect(() => {
    if (!recordingKey) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return;
      const parts: string[] = [];
      if (e.ctrlKey) parts.push("Ctrl");
      if (e.altKey) parts.push("Alt");
      if (e.shiftKey) parts.push("Shift");
      let key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
      parts.push(key);
      const combo = parts.join("+");
      setRecordingKey(false);
      invoke("set_shortcut", { shortcut: combo })
        .then(() => {
          setS(p => ({ ...p, settings: { ...p.settings, shortcut: combo } }));
          setHotkeyMsg(t.hotkeySaved);
          setTimeout(() => setHotkeyMsg(""), 2000);
        })
        .catch(err => setHotkeyMsg(String(err)));
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [recordingKey, t.hotkeySaved]);

  // Перетаскивание аксолотля мышкой
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!axoDrag.current.active) return;
      const dx = e.clientX - axoDrag.current.sx;
      const dy = e.clientY - axoDrag.current.sy;
      if (Math.hypot(dx, dy) > 3) axoDrag.current.moved = true;
      setAxoOffset({ x: Math.max(-80, Math.min(480, dx)), y: Math.max(-320, Math.min(40, dy)) });
    };
    const onUp = () => {
      if (!axoDrag.current.active) return;
      axoDrag.current.active = false;
      setAxoGrabbed(false);
      setAxoOffset({ x: 0, y: 0 });
      setHearts(h => h + 1);
    };
    addEventListener("mousemove", onMove);
    addEventListener("mouseup", onUp);
    return () => {
      removeEventListener("mousemove", onMove);
      removeEventListener("mouseup", onUp);
    };
  }, []);

  useEffect(() => {
    const unlisten = listen<string>("overlay-mode", e => {
      const m = e.payload as OverlayMode;
      setOverlayMode(m);
      if (m === "walk") setWalkPhraseIdx(i => (i + 1) % 3);
    });
    const onFocus = () => setAppear(a => a + 1);
    addEventListener("focus", onFocus);

    // 24 часа от 0 до 100% голода (1% каждые 14.4 мин = 864_000 мс)
    const hungerTimer = setInterval(
      () => setS(p => applyElapsedHunger(p)),
      Math.min(60_000, HUNGER_STEP_MS)
    );

    // Напоминание раз в 30 мин или при приближении срока, если активное окно не в списке исключений
    const remindTimer = setInterval(async () => {
      if (document.hasFocus()) return;
      const due = findDueReminder(sr.current);
      if (!due) return;
      try {
        const activeTitle = (await invoke<string>("get_active_window_title")).toLowerCase();
        const excluded = sr.current.settings.excludedWindows.some(
          ex => ex.trim() && activeTitle.includes(ex.trim().toLowerCase())
        );
        if (excluded) return;
      } catch {}
      setRemindText(due.title);
      setOverlayMode("remind");
      setS(p => ({ ...p, lastRemindAt: Date.now() }));
      invoke("overlay", { mode: "remind" }).catch(() => {});
    }, 30_000);

    return () => {
      unlisten.then(f => f());
      removeEventListener("focus", onFocus);
      clearInterval(hungerTimer);
      clearInterval(remindTimer);
    };
  }, []);

  const updateTasks = (fn: (tasks: Task[]) => Task[]) => {
    setS(p => {
      const tasks = fn(p.tasks);
      return {
        ...p,
        tasks,
        schedule: p.scheduleCustom ? p.schedule : buildSchedule(tasks),
      };
    });
  };

  const feed = (n: number) => {
    setFood(k => k + 1);
    setEating(true);
    setTimeout(() => setHearts(h => h + 1), 450);
    setTimeout(() => setEating(false), 1100);
    setTimeout(
      () => setS(p => ({ ...p, hunger: Math.max(0, p.hunger - n), lastHungerAt: Date.now() })),
      650
    );
  };

  const feedSub = (task: Task, sid: string) => {
    const last = task.subs.filter(u => !u.done).length === 1;
    updateTasks(tasks =>
      tasks.map(x => {
        if (x.id !== task.id) return x;
        const subs = x.subs.map(u => (u.id === sid ? { ...u, done: true } : u));
        return { ...x, subs, done: subs.every(u => u.done), touched: Date.now() };
      })
    );
    feed(last ? 24 : 12);
  };

  const feedTask = (task: Task) => {
    updateTasks(tasks =>
      tasks.map(x =>
        x.id === task.id
          ? { ...x, subs: x.subs.map(u => ({ ...u, done: true })), done: true, touched: Date.now() }
          : x
      )
    );
    feed(25);
  };

  const cyclePriority = (task: Task) => {
    updateTasks(tasks =>
      tasks.map(x =>
        x.id === task.id ? { ...x, priority: PRIORITY_CYCLE[x.priority ?? "med"] } : x
      )
    );
  };

  const splitTask = (task: Task) => {
    const items = suggestSubtasks(task.title).map(txt => ({ id: uid(), text: txt, done: false }));
    updateTasks(tasks =>
      tasks.map(x => (x.id === task.id ? { ...x, subs: items, touched: Date.now() } : x))
    );
    setOpen(o => ({ ...o, [task.id]: true }));
  };

  const renameSub = (task: Task, sid: string, v: string) => {
    updateTasks(tasks =>
      tasks.map(x =>
        x.id === task.id
          ? { ...x, subs: x.subs.map(u => (u.id === sid ? { ...u, text: v.trim() || u.text } : u)) }
          : x
      )
    );
    setEditSub(null);
  };

  const addSub = (task: Task, v: string) =>
    updateTasks(tasks =>
      tasks.map(x =>
        x.id === task.id
          ? { ...x, done: false, touched: Date.now(), subs: [...x.subs, { id: uid(), text: v.trim(), done: false }] }
          : x
      )
    );

  // Единый ввод слева работает для всех вкладок
  const handleLeftSave = () => {
    const val = text.trim();
    if (!val) return;
    if (tab === "note") {
      const created = parse(val, prio);
      setS(p => {
        const tasks = [created, ...p.tasks];
        return {
          ...p,
          notes: [{ id: uid(), text: val, at: Date.now() }, ...p.notes],
          tasks,
          schedule: p.scheduleCustom ? p.schedule : buildSchedule(tasks),
        };
      });
      if (created.subs.length) setOpen(o => ({ ...o, [created.id]: true }));
    } else if (tab === "task") {
      const created = parse(val, prio);
      updateTasks(tasks => [created, ...tasks]);
      if (created.subs.length) setOpen(o => ({ ...o, [created.id]: true }));
    } else if (tab === "schedule") {
      const slot = parseSlotInput(val);
      setS(p => ({
        ...p,
        scheduleCustom: true,
        schedule: [...p.schedule, slot].sort(
          (a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start)
        ),
      }));
    } else if (tab === "events") {
      setS(p => ({ ...p, events: [...p.events, { id: uid(), date: day, text: val }] }));
    }
    setText("");
  };

  const handleIdea = async () => {
    try {
      const path = await invoke<string>("create_idea_file");
      const name = path.split(/[\\/]/).pop() || "idea.txt";
      const note: Note = {
        id: uid(),
        text: `💡 ${name}`,
        at: Date.now(),
        ideaPath: path,
        attachments: [{ name, path }],
      };
      setS(p => ({ ...p, notes: [note, ...p.notes] }));
      setTab("note");
    } catch {}
  };

  const syncIdeaNote = async (note: Note) => {
    if (!note.ideaPath) return;
    try {
      const content = await invoke<string>("read_text_file", { path: note.ideaPath });
      if (content.trim()) {
        setS(p => ({
          ...p,
          notes: p.notes.map(n => (n.id === note.id ? { ...n, text: content.trim() } : n)),
        }));
      }
    } catch {}
  };

  const attachFileToNote = async (noteId: string) => {
    try {
      const path = await invoke<string | null>("pick_file");
      if (!path) return;
      const name = path.split(/[\\/]/).pop() || path;
      setS(p => ({
        ...p,
        notes: p.notes.map(n =>
          n.id === noteId
            ? { ...n, attachments: [...(n.attachments ?? []), { name, path }] }
            : n
        ),
      }));
    } catch {}
  };

  const updateSlot = (id: string, patch: Partial<ScheduleSlot>) => {
    setS(p => ({
      ...p,
      scheduleCustom: true,
      schedule: p.schedule.map(sl => (sl.id === id ? { ...sl, ...patch } : sl)),
    }));
  };

  const moveSlot = (id: string, dir: -1 | 1) => {
    setS(p => {
      const idx = p.schedule.findIndex(sl => sl.id === id);
      if (idx < 0 || idx + dir < 0 || idx + dir >= p.schedule.length) return p;
      const next = [...p.schedule];
      [next[idx], next[idx + dir]] = [next[idx + dir], next[idx]];
      return { ...p, scheduleCustom: true, schedule: next };
    });
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(calYear, calMonth + delta, 1);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  };

  const startDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, textarea, select, a, .wc")) return;
    getCurrentWindow().startDragging().catch(() => {});
  };

  const toggleAutostart = (val: boolean) => {
    setAutostart(val);
    invoke("set_autostart", { enabled: val }).catch(() => {});
  };

  const addExcludedWindow = (name: string) => {
    const v = name.trim();
    if (!v) return;
    setS(p => {
      if (p.settings.excludedWindows.includes(v)) return p;
      return {
        ...p,
        settings: { ...p.settings, excludedWindows: [...p.settings.excludedWindows, v] },
      };
    });
    setExclInput("");
  };

  if (overlayMode !== "none") {
    const isWalk = overlayMode === "walk";
    return (
      <div className="overlay">
        <div
          className={`wanderer ${isWalk ? "walk-loop" : "walk-once"}`}
          onAnimationEnd={() => {
            if (!isWalk) {
              setOverlayMode("none");
              invoke("end_overlay").catch(() => {});
            }
          }}
        >
          <div className="bubble">
            {isWalk ? (
              t.walkPhrases[walkPhraseIdx]
            ) : (
              <>
                {t.remindPrefix} «{remindText}»!
                <small>{t.remindHint}</small>
              </>
            )}
          </div>
          <div className="runner-anim">
            <img src={runningAxoSvg} className="running-axo" alt="Dopaminix" />
            <span className="dust">💨</span>
          </div>
        </div>
      </div>
    );
  }

  const blanks = (new Date(calYear, calMonth, 1).getDay() + 6) % 7;
  const dim = new Date(calYear, calMonth + 1, 0).getDate();
  const todayIso = iso(today);
  const byDay = s.schedule.reduce<Record<string, ScheduleSlot[]>>((a, x) => {
    (a[x.date] ||= []).push(x);
    return a;
  }, {});
  const hide = (e: React.MouseEvent) => {
    e.stopPropagation();
    invoke("hide_window").catch(() => {});
  };
  const satiety = Math.max(0, Math.min(100, 100 - s.hunger));
  const barColor = satiety > 55 ? "#6fd16f" : satiety > 25 ? "#f2c94c" : "#ff6b4a";

  const filteredNotes = s.notes.filter(n => {
    if (!noteSearch.trim()) return true;
    const q = noteSearch.trim().toLowerCase();
    return (
      n.text.toLowerCase().includes(q) ||
      (n.attachments ?? []).some(a => a.name.toLowerCase().includes(q))
    );
  });

  return (
    <div className="stage" data-theme={s.settings.theme}>
      <div className="shell" key={appear}>
        <div className="tabs" onMouseDown={startDrag}>
          {(["note", "task", "schedule", "events"] as TabId[]).map(id => (
            <button
              key={id}
              data-tab={id}
              className={`tab ${id === tab ? "on" : ""}`}
              onClick={() => setTab(id)}
            >
              <TabIcon id={id} />
              <span>{t.tabs[id]}</span>
            </button>
          ))}
          <span className="wc" onMouseDown={e => e.stopPropagation()}>
            <button onClick={() => setShowSettings(v => !v)} title={t.settingsBtnTitle}>⚙️</button>
            <button onClick={hide} title={t.minimizeTitle}>–</button>
            <button onClick={hide} title={t.hideTitle}>✕</button>
          </span>
        </div>

        <div className="body">
          <aside>
            <textarea
              value={text}
              onChange={e => setText(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && e.ctrlKey) handleLeftSave();
              }}
              placeholder={t.thinkingPlaceholder[tab]}
            />
            <div className="aside-btns">
              <button className="save" onClick={handleLeftSave}>
                <span>🧠</span> {t.save}
              </button>
              <button className="idea-btn" title={t.ideaTitle} onClick={handleIdea}>
                <span>💡</span> {t.ideaBtn}
              </button>
            </div>

            <div className="imp-box">
              <div className="imp-title">{t.importanceTitle}</div>
              <div className="imp-cards">
                {(["low", "med", "high"] as Priority[]).map(level => (
                  <button
                    key={level}
                    className={`imp-card ${prio === level ? "on" : ""}`}
                    onClick={() => setPrio(level)}
                  >
                    <ImportanceFace level={level} />
                    <span>{t.priority[level]}</span>
                  </button>
                ))}
              </div>
            </div>

            <button
              className="walk-btn"
              title={t.walkTitle}
              onClick={() => {
                setOverlayMode("walk");
                invoke("overlay", { mode: "walk" }).catch(() => {});
              }}
            >
              <span>🐾</span> {t.walkBtn}
            </button>
          </aside>

          <section className="pane" key={tab}>
            {tab === "note" && (
              <>
                <div className="search-bar">
                  <input
                    value={noteSearch}
                    onChange={e => setNoteSearch(e.target.value)}
                    placeholder={`🔍 ${t.searchPlaceholder}`}
                  />
                </div>
                {!s.notes.length && <p className="empty">{t.emptyNotes}</p>}
                {s.notes.length > 0 && !filteredNotes.length && (
                  <p className="empty">{t.emptySearch}</p>
                )}
                {filteredNotes.map(n => {
                  const { head, subs } = splitNoteLines(n.text);
                  const isOpen = !!noteOpen[n.id];
                  return (
                    <div key={n.id} className="note">
                      {editNoteId === n.id ? (
                        <textarea
                          className="note-edit"
                          autoFocus
                          defaultValue={n.text}
                          onBlur={e => {
                            const v = e.target.value.trim();
                            if (v) {
                              setS(p => ({
                                ...p,
                                notes: p.notes.map(x => (x.id === n.id ? { ...x, text: v } : x)),
                              }));
                            }
                            setEditNoteId(null);
                          }}
                        />
                      ) : (
                        <div className="note-head">
                          <span
                            className="note-title"
                            title={n.text}
                            onClick={() => subs.length && setNoteOpen(o => ({ ...o, [n.id]: !o[n.id] }))}
                          >
                            {head}
                          </span>
                          {subs.length > 0 && (
                            <button
                              className="ico"
                              onClick={() => setNoteOpen(o => ({ ...o, [n.id]: !o[n.id] }))}
                            >
                              {isOpen ? "⌃" : "⌄"}
                            </button>
                          )}
                        </div>
                      )}

                      {isOpen && subs.length > 0 && editNoteId !== n.id && (
                        <ul className="note-subs">
                          {subs.map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                        </ul>
                      )}

                      {(n.attachments?.length ?? 0) > 0 && (
                        <div className="att-list">
                          {n.attachments!.map((att, idx) => (
                            <button
                              key={idx}
                              className="att-pill"
                              onClick={() => invoke("open_path", { path: att.path }).catch(() => {})}
                              title={att.path}
                            >
                              📎 {att.name}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="note-foot">
                        <small>
                          {new Date(n.at).toLocaleString(s.settings.lang, {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </small>
                        <div className="note-acts">
                          {n.ideaPath && (
                            <button className="ico" title={t.syncIdeaTitle} onClick={() => syncIdeaNote(n)}>
                              🔄
                            </button>
                          )}
                          <button className="ico" title={t.attachTitle} onClick={() => attachFileToNote(n.id)}>
                            📎
                          </button>
                          <button className="ico" title={t.editTitle} onClick={() => setEditNoteId(n.id)}>
                            ✏️
                          </button>
                          <button
                            className="ico"
                            title={t.deleteTitle}
                            onClick={() => setS(p => ({ ...p, notes: p.notes.filter(x => x.id !== n.id) }))}
                          >
                            🗑
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </>
            )}

            {tab === "task" && (
              <>
                {!s.tasks.length && <p className="empty">{t.emptyTasks}</p>}
                {s.tasks.map(task => (
                  <div key={task.id} className={`task ${task.done ? "done" : ""}`}>
                    <div className="trow">
                      <button
                        className="ring"
                        title={t.feedTaskTitle}
                        onClick={() => !task.done && feedTask(task)}
                      >
                        {task.done ? "✓" : ""}
                      </button>
                      <button
                        className="prio-badge"
                        title={t.priority[task.priority ?? "med"]}
                        onClick={() => cyclePriority(task)}
                      >
                        {PRIORITY_DOT[task.priority ?? "med"]}
                      </button>
                      <b onClick={() => setOpen(o => ({ ...o, [task.id]: !o[task.id] }))}>{task.title}</b>
                      {!task.subs.length && !task.done && (
                        <button className="ico" title={t.splitTitle} onClick={() => splitTask(task)}>
                          🪄
                        </button>
                      )}
                      <button
                        className="ico"
                        title={t.deleteTitle}
                        onClick={() => updateTasks(tasks => tasks.filter(x => x.id !== task.id))}
                      >
                        🗑
                      </button>
                      <button
                        className="ico"
                        onClick={() => setOpen(o => ({ ...o, [task.id]: !o[task.id] }))}
                      >
                        {open[task.id] ? "⌃" : "⌄"}
                      </button>
                    </div>
                    {open[task.id] && (
                      <div className="subs">
                        {task.subs.map(u => (
                          <div key={u.id} className={`sub ${u.done ? "done" : ""}`}>
                            <button
                              className="ring sm"
                              title={t.feedSubTitle}
                              onClick={() => !u.done && feedSub(task, u.id)}
                            >
                              {u.done ? "✓" : ""}
                            </button>
                            {editSub === u.id ? (
                              <input
                                autoFocus
                                defaultValue={u.text}
                                onBlur={e => renameSub(task, u.id, e.target.value)}
                                onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                              />
                            ) : (
                              <span>{u.text}</span>
                            )}
                            <button className="ico" onClick={() => setEditSub(u.id)}>✏️</button>
                          </div>
                        ))}
                        <input
                          className="add-sub"
                          placeholder={t.addSubPlaceholder}
                          onKeyDown={e => {
                            if (e.key === "Enter" && e.currentTarget.value.trim()) {
                              addSub(task, e.currentTarget.value);
                              e.currentTarget.value = "";
                            }
                          }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}

            {tab === "schedule" && (
              <>
                <div className="sched-top">
                  <button
                    className="mini-btn ghost"
                    title={t.autoScheduleTitle}
                    onClick={() =>
                      setS(p => ({ ...p, scheduleCustom: false, schedule: buildSchedule(p.tasks) }))
                    }
                  >
                    {t.autoScheduleBtn}
                  </button>
                </div>
                {!s.schedule.length && <p className="empty">{t.emptySchedule}</p>}
                {Object.entries(byDay)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([d, list]) => (
                    <div key={d} className="day-group">
                      <h3>{dayTitle(d, s.settings.lang)}</h3>
                      {list.map(x => (
                        <div key={x.id} className="slot">
                          {editSlot === x.id ? (
                            <div className="slot-edit">
                              <input
                                type="time"
                                value={x.start}
                                onChange={e => updateSlot(x.id, { start: e.target.value })}
                              />
                              <input
                                type="time"
                                value={x.end}
                                onChange={e => updateSlot(x.id, { end: e.target.value })}
                              />
                              <input
                                value={x.label}
                                onChange={e => updateSlot(x.id, { label: e.target.value })}
                                onKeyDown={e => e.key === "Enter" && setEditSlot(null)}
                              />
                              <button className="ico" onClick={() => setEditSlot(null)}>✓</button>
                            </div>
                          ) : (
                            <>
                              <time onClick={() => setEditSlot(x.id)}>{x.start}–{x.end}</time>
                              <span onClick={() => setEditSlot(x.id)}>{x.label}</span>
                              <button className="ico" onClick={() => moveSlot(x.id, -1)}>↑</button>
                              <button className="ico" onClick={() => moveSlot(x.id, 1)}>↓</button>
                              <button className="ico" onClick={() => setEditSlot(x.id)}>✏️</button>
                              <button
                                className="ico"
                                onClick={() =>
                                  setS(p => ({
                                    ...p,
                                    scheduleCustom: true,
                                    schedule: p.schedule.filter(z => z.id !== x.id),
                                  }))
                                }
                              >
                                🗑
                              </button>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
              </>
            )}

            {tab === "events" && (
              <>
                <div className="cal-head">
                  <button className="cal-nav" onClick={() => shiftMonth(-1)}>‹</button>
                  <b>{monthTitle(calYear, calMonth, s.settings.lang)}</b>
                  <button className="cal-nav" onClick={() => shiftMonth(1)}>›</button>
                </div>
                <div className="cal">
                  {t.weekdays.map(d => (
                    <i key={d}>{d}</i>
                  ))}
                  {Array.from({ length: blanks }, (_, i) => (
                    <span key={"b" + i} />
                  ))}
                  {Array.from({ length: dim }, (_, i) => {
                    const k = iso(new Date(calYear, calMonth, i + 1));
                    const hasEv = s.events.some(e => e.date === k);
                    return (
                      <button
                        key={k}
                        className={`${k === day ? "on" : ""} ${k === todayIso ? "today" : ""} ${hasEv ? "star" : ""}`}
                        onClick={() => setDay(k)}
                      >
                        {i + 1}
                      </button>
                    );
                  })}
                </div>
                <div className="selected-day-pill">📅 {day}</div>
                {[...s.events]
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .map(e => (
                    <div key={e.id} className="slot">
                      <time>{e.date}</time>
                      <span>{e.text}</span>
                      <button
                        className="ico"
                        onClick={() => setS(p => ({ ...p, events: p.events.filter(z => z.id !== e.id) }))}
                      >
                        🗑
                      </button>
                    </div>
                  ))}
              </>
            )}
          </section>
        </div>
      </div>

      {/* Аквариум-купол с перетаскиваемым Допой */}
      <div className="dome">
        <div className="glass">
          <div className="bubbles">
            <span /><span /><span />
          </div>
          <div className="seaweed left" />
          <div className="seaweed right" />
        </div>
        <div className="hb">
          <div className="hb-ico">🍴</div>
          <div className="hb-col">
            <div className="hb-lbl">{t.hunger}</div>
            <div className="bar">
              <i style={{ width: `${satiety}%`, background: barColor }} />
            </div>
          </div>
          <div className="hb-tail" />
        </div>
        <div className="sand" />
        <div
          className="axo-drag-layer"
          style={{ transform: `translate(${axoOffset.x}px, ${axoOffset.y}px)` }}
        >
          <Axolotl
            hunger={s.hunger}
            eating={eating}
            dragging={axoGrabbed}
            onMouseDown={e => {
              e.stopPropagation();
              axoDrag.current = { active: true, sx: e.clientX - axoOffset.x, sy: e.clientY - axoOffset.y, moved: false };
              setAxoGrabbed(true);
            }}
            onClick={() => {
              if (!axoDrag.current.moved) setHearts(h => h + 1);
            }}
          />
        </div>
        {hearts > 0 && (
          <div key={hearts} className="hearts">
            <span>💖</span><span>✨</span>
          </div>
        )}
        <div className="base">
          <u /><u className="mid" /><u />
        </div>
      </div>
      {food > 0 && <div key={food} className="food">🍖</div>}

      {/* Модальное окно настроек */}
      {showSettings && (
        <div className="modal-bg" onClick={() => setShowSettings(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <b>⚙️ {t.settingsTitle}</b>
              <button className="ico" onClick={() => setShowSettings(false)}>✕</button>
            </div>
            <div className="set-row">
              <span>{t.themeLabel}</span>
              <div className="seg">
                <button
                  className={s.settings.theme === "light" ? "on" : ""}
                  onClick={() => setS(p => ({ ...p, settings: { ...p.settings, theme: "light" } }))}
                >
                  ☀️ {t.themeLight}
                </button>
                <button
                  className={s.settings.theme === "dark" ? "on" : ""}
                  onClick={() => setS(p => ({ ...p, settings: { ...p.settings, theme: "dark" } }))}
                >
                  🌙 {t.themeDark}
                </button>
              </div>
            </div>
            <div className="set-row">
              <span>{t.langLabel}</span>
              <div className="seg">
                <button
                  className={s.settings.lang === "ru" ? "on" : ""}
                  onClick={() => setS(p => ({ ...p, settings: { ...p.settings, lang: "ru" } }))}
                >
                  🇷🇺 Русский
                </button>
                <button
                  className={s.settings.lang === "en" ? "on" : ""}
                  onClick={() => setS(p => ({ ...p, settings: { ...p.settings, lang: "en" } }))}
                >
                  🇬🇧 English
                </button>
              </div>
            </div>
            <div className="set-row">
              <span>{t.autostartLabel}</span>
              <button
                className={`toggle-pill ${autostart ? "on" : ""}`}
                onClick={() => toggleAutostart(!autostart)}
              >
                {autostart ? "ON" : "OFF"}
              </button>
            </div>
            <div className="set-row col">
              <span>{t.hotkeyLabel}</span>
              <div className="hk-row">
                <span className="hk-kbd">
                  {recordingKey ? t.hotkeyPress : s.settings.shortcut}
                </span>
                <button
                  className={`mini-btn ${recordingKey ? "rec" : ""}`}
                  onClick={() => setRecordingKey(true)}
                >
                  {recordingKey ? t.hotkeyPress : t.hotkeyChange}
                </button>
              </div>
              {hotkeyMsg && <small className="hk-hint">{hotkeyMsg}</small>}
            </div>
            <div className="set-row col">
              <span>{t.excludedLabel}</span>
              <div className="hk-row">
                <input
                  value={exclInput}
                  onChange={e => setExclInput(e.target.value)}
                  onKeyDown={e => e.key === "Enter" && addExcludedWindow(exclInput)}
                  placeholder={t.excludedPlaceholder}
                />
                <button className="mini-btn" onClick={() => addExcludedWindow(exclInput)}>+</button>
                <button
                  className="mini-btn ghost"
                  onClick={() =>
                    invoke<string[]>("list_open_windows").then(setOpenWinList).catch(() => {})
                  }
                >
                  {t.refreshWindows}
                </button>
              </div>
              {openWinList.length > 0 && (
                <div className="win-suggest">
                  {openWinList.slice(0, 6).map((w, i) => (
                    <button key={i} className="win-chip" onClick={() => addExcludedWindow(w)}>
                      + {w}
                    </button>
                  ))}
                </div>
              )}
              <div className="excl-tags">
                {s.settings.excludedWindows.map(w => (
                  <span key={w} className="excl-tag">
                    {w}
                    <button
                      onClick={() =>
                        setS(p => ({
                          ...p,
                          settings: {
                            ...p.settings,
                            excludedWindows: p.settings.excludedWindows.filter(x => x !== w),
                          },
                        }))
                      }
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
