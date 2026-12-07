"use client";
import React, { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AGE_GROUPS,
  ageLabel,
  type AgeGroup,
} from "../../lib/preschool/workspace.js";
import {
  ACTIVITY_TEMPLATES,
  emptyPlan,
  planKindLabel,
  templatePlan,
  vietnamToday,
  type PlanInput,
  type PreschoolPlan,
} from "../../lib/preschool/plans.js";
import {
  GAME_RESOURCES,
  PRINTABLE_RESOURCES,
  VISUAL_RESOURCES,
  resourcesForAge,
  type LearningMode,
} from "../../lib/preschool/learning.js";
import {
  ArrowRight,
  BookOpen,
  CalendarCheck,
  Clock3,
  FileText,
  PlusCircle,
  Presentation,
  Printer,
  Search,
  Sparkles,
  Star,
} from "../ui/icons.js";
import { PlanEditor } from "./plan-editor.js";
import { EventEditor } from "./event-editor.js";
import { PreschoolZaloPanel } from "./preschool-zalo-panel.js";
import { emptyCalendarEvent, type CalendarEventInput, type PreschoolCalendarEvent } from "../../lib/preschool/events.js";
import { LearningPlayer } from "./learning-player.js";
import { PlanArchiveAction } from "./plan-archive-action.js";
import { GenerationDialog } from "./generation-dialog.js";
import {
  calendarRange,
  PreschoolCalendar,
  type PreschoolCalendarMode,
} from "./preschool-calendar.js";

type PlanList = { plans: PreschoolPlan[]; hasMore: boolean };
type EventList = { events: PreschoolCalendarEvent[] };
const AGE_PREFERENCE_KEY = "preschool-workspace:age:v1";
async function fetchPlans(params: URLSearchParams): Promise<PlanList> {
  const response = await fetch(`/api/preschool/plans?${params}`, {
    cache: "no-store",
  });
  if (!response.ok)
    throw new Error("Không tải được kế hoạch. Vui lòng thử lại.");
  return response.json() as Promise<PlanList>;
}
async function fetchEvents(params: URLSearchParams): Promise<EventList> {
  const response = await fetch(`/api/preschool/events?${params}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Không tải được sự kiện. Vui lòng thử lại.");
  return response.json() as Promise<EventList>;
}
const VIEW_TITLES: Record<string, string> = {
  home: "",
  plans: "Kế hoạch & Giáo án",
  activities: "Hoạt động & Trò chơi",
  visuals: "Học liệu trực quan",
  printables: "Học liệu in",
  calendar: "Lịch hoạt động",
};

export function PreschoolWorkspace({
  view = "home",
  userId,
  teacherName,
  ages,
}: {
  view?: string;
  userId: string;
  teacherName: string;
  ages: AgeGroup[];
}) {
  const cache = useQueryClient();
  const [age, setAge] = useState<AgeGroup>(ages[0] ?? "4-5");
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [editor, setEditor] = useState<{
    initial: PlanInput;
    existing?: PreschoolPlan;
  } | null>(null);
  const [eventEditor, setEventEditor] = useState<{ initial: CalendarEventInput; existing?: PreschoolCalendarEvent } | null>(null);
  const [player, setPlayer] = useState<LearningMode | null>(null);
  const [notice, setNotice] = useState("");
  const [generationOpen, setGenerationOpen] = useState(false);
  const [calendarMode, setCalendarMode] = useState<PreschoolCalendarMode>("week");
  const [calendarCursor, setCalendarCursor] = useState(vietnamToday);
  useEffect(() => {
    try {
      const savedAge = window.localStorage.getItem(AGE_PREFERENCE_KEY);
      if (AGE_GROUPS.some((item) => item.code === savedAge)) {
        setAge(savedAge as AgeGroup);
      }
    } catch {
      // Browser storage is only a convenience; the workspace remains usable without it.
    }
  }, []);
  useEffect(() => {
    const value =
      new URLSearchParams(window.location.search).get("q")?.slice(0, 100) ?? "";
    setSearch(value);
    setQuery(value);
    setPage(0);
  }, [view]);
  const today = vietnamToday();
  const calendarWindow = calendarRange(calendarMode, calendarCursor);
  const libraryQueryKey = [
    "preschool",
    "plans",
    page,
    query,
    age,
    view,
    ...(view === "plans" ? [archived] : []),
    ...(view === "calendar" ? [calendarMode, calendarWindow.from, calendarWindow.to] : []),
  ];
  const list = useQuery({
    queryKey: libraryQueryKey,
    queryFn: () =>
      fetchPlans(
        new URLSearchParams({
          page: String(page),
          q: query,
          age,
          scheduled: view === "calendar" ? "1" : "0",
          ...(view === "calendar" ? { from: calendarWindow.from, to: calendarWindow.to } : {}),
          ...(view === "plans" ? { archived: archived ? "1" : "0" } : {}),
        }),
      ),
    enabled: ["home", "plans", "calendar"].includes(view),
  });
  const eventList = useQuery({
    queryKey: ["preschool", "events", age, calendarWindow.from, calendarWindow.to],
    queryFn: () => fetchEvents(new URLSearchParams({ age, from: calendarWindow.from, to: calendarWindow.to })),
    enabled: view === "calendar",
  });
  const todayPlans = useQuery({
    queryKey: ["preschool", "today", today, age],
    queryFn: () => fetchPlans(new URLSearchParams({ date: today, age })),
    enabled: view === "home",
  });
  const error = list.error instanceof Error ? list.error.message : "";
  const eventError = eventList.error instanceof Error ? eventList.error.message : "";
  const rows = list.data?.plans ?? [];
  const templates = ACTIVITY_TEMPLATES.filter((item) =>
    (item.ages as readonly string[]).includes(age),
  );
  const visualResources = resourcesForAge(VISUAL_RESOURCES, age);
  const printableResources = resourcesForAge(PRINTABLE_RESOURCES, age);
  const gameResources = resourcesForAge(GAME_RESOURCES, age);
  const visibleRows = rows.filter(
    (plan) => view !== "calendar" || plan.scheduledDate,
  );
  const events = eventList.data?.events ?? [];
  function create(
    kind: PlanInput["kind"] = "activity",
    scheduledDate?: string,
    scheduledTime?: string | null,
  ) {
    const initial = emptyPlan(age, kind);
    if (scheduledDate) {
      initial.scheduledDate = scheduledDate;
      initial.scheduledTime = scheduledTime ?? null;
    }
    setEditor({ initial });
  }
  function useTemplate(id: string) {
    setEditor({ initial: templatePlan(id, age) });
  }
  async function openGeneratedPlan(planId: string) {
    setNotice("Giáo án AI đã được tự động lưu vào kho kế hoạch.");
    await cache.invalidateQueries({ queryKey: ["preschool"] });
    try {
      const response = await fetch(`/api/preschool/plans/${planId}`, { cache: "no-store" });
      if (!response.ok) throw new Error("load_failed");
      const payload = await response.json() as { plan: PreschoolPlan };
      setEditor({ initial: payload.plan, existing: payload.plan });
    } catch {
      setNotice("Giáo án đã được lưu. Cô mở trong mục Kế hoạch & Giáo án để xem.");
    }
  }
  const actions = [
    {
      label: "Giáo án hoạt động",
      text: "Soạn kế hoạch theo độ tuổi",
      icon: BookOpen,
      tone: "mint",
      click: () => create(),
    },
    {
      label: "Trò chơi cho bé",
      text: "Học qua những giờ chơi",
      icon: Star,
      tone: "peach",
      href: "/preschool/activities",
    },
    {
      label: "Tranh & Slide",
      text: "Khơi gợi trí tò mò",
      icon: Presentation,
      tone: "lavender",
      href: "/preschool/visuals",
    },
    {
      label: "Thẻ tranh & Phiếu in",
      text: "Sẵn sàng cho hoạt động",
      icon: Printer,
      tone: "sand",
      href: "/preschool/printables",
    },
  ];
  return (
    <div className="ps-workspace">
      <div className="ps-page-heading">
        <div>
          <p className="ps-eyebrow">KHÔNG GIAN MẦM NON</p>
          <h1>
            {view === "home"
              ? `Xin chào, ${teacherName || "thầy cô"}!`
              : VIEW_TITLES[view]}
          </h1>
          <p className="ps-muted">
            {view === "home"
              ? "Một ngày mới, thêm nhiều điều kỳ diệu cùng bé."
              : "Lấy trẻ làm trung tâm · Học bằng chơi, chơi mà học"}
          </p>
        </div>
        <label className="ps-age-select">
          <span>Độ tuổi gợi ý</span>
          <select
            aria-label="Độ tuổi gợi ý"
            value={age}
              onChange={(event) => {
                const nextAge = event.target.value as AgeGroup;
                setAge(nextAge);
                try {
                  window.localStorage.setItem(AGE_PREFERENCE_KEY, nextAge);
                } catch {
                  // Selection still applies for the current visit.
                }
                setPage(0);
              }}
          >
            {AGE_GROUPS.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {notice ? (
        <p className="ps-success" role="status">
          {notice}
        </p>
      ) : null}
      {view === "home" ? (
        <>
          <section className="ps-hero">
            <div className="ps-hero-copy">
              <span className="ps-theme-chip">CHỦ ĐỀ GỢI Ý</span>
              <h2>Thế giới động vật</h2>
              <p>
                Cùng bé khám phá những người bạn nhỏ
                <br className="hidden sm:block" /> qua câu chuyện, trò chơi và
                trải nghiệm.
              </p>
              <div className="ps-hero-actions">
                <button className="ps-ai-button" onClick={() => setGenerationOpen(true)}>
                  <Sparkles size={19} />
                  Soạn bằng AI
                </button>
                <button className="ps-primary" onClick={() => create()}>
                  <PlusCircle size={19} />
                  Tạo kế hoạch hoạt động
                </button>
                <button className="ps-secondary" onClick={() => create("week")}>
                  <CalendarCheck size={18} />
                  Lập kế hoạch tuần
                </button>
              </div>
            </div>
            <Image
              src="/preschool/hero.png"
              alt="Cô giáo cùng hai bé khám phá khu vườn và thỏ trắng"
              width={1642}
              height={958}
              priority
              className="ps-hero-art"
            />
          </section>
          <div className="ps-quick-grid">
            {actions.map((action) => {
              const Icon = action.icon;
              const inner = (
                <>
                  <span className={`ps-quick-icon ${action.tone}`}>
                    <Icon size={26} />
                  </span>
                  <strong>{action.label}</strong>
                  <span>{action.text}</span>
                  <ArrowRight className="ps-quick-arrow" size={17} />
                </>
              );
              return action.href ? (
                <Link
                  key={action.label}
                  href={action.href}
                  className="ps-quick"
                >
                  {inner}
                </Link>
              ) : (
                <button
                  key={action.label}
                  className="ps-quick"
                  onClick={action.click}
                >
                  {inner}
                </button>
              );
            })}
          </div>
          <div className="ps-dashboard-grid">
            <section className="ps-panel">
              <div className="ps-section-heading">
                <div>
                  <h2>Gợi ý cho lớp của bạn</h2>
                  <p>Mẫu tham khảo · {ageLabel(age)}</p>
                </div>
                <Link href="/preschool/activities">
                  Xem tất cả <ArrowRight size={15} />
                </Link>
              </div>
              <div className="ps-template-grid">
                {templates.map((item) => (
                  <button
                    key={item.id}
                    className="ps-template-card"
                    onClick={() => useTemplate(item.id)}
                  >
                    <Image
                      src={item.image}
                      alt={item.title}
                      width={1536}
                      height={1024}
                    />
                    <div>
                      <span
                        className={`ps-label ${item.id === "rabbit" ? "mint" : item.id === "habitats" ? "peach" : "lavender"}`}
                      >
                        {item.id === "rabbit"
                          ? "Vận động"
                          : item.id === "habitats"
                            ? "Khám phá"
                            : "Ngôn ngữ"}
                      </span>
                      <h3>{item.title}</h3>
                      <p>{item.subtitle}</p>
                      <small>
                        <Clock3 size={13} />
                        {age === "nursery" ? 10 : item.duration} phút{" "}
                        <span>· Dùng mẫu →</span>
                      </small>
                    </div>
                  </button>
                ))}
              </div>
            </section>
            <aside className="ps-panel ps-today">
              <div className="ps-section-heading">
                <h2>Hôm nay của cô</h2>
                <CalendarCheck size={21} />
              </div>
              <p className="ps-muted">{today.split("-").reverse().join("/")}</p>
              {todayPlans.isLoading ? (
                <p role="status" className="ps-empty">
                  Đang tải lịch…
                </p>
              ) : todayPlans.isError ? (
                <button
                  className="ps-secondary"
                  onClick={() => void todayPlans.refetch()}
                >
                  Thử tải lại lịch
                </button>
              ) : todayPlans.data?.plans.length ? (
                <div className="ps-timeline">
                  {[...todayPlans.data.plans]
                    .sort((a, b) =>
                      (a.scheduledTime ?? "99").localeCompare(
                        b.scheduledTime ?? "99",
                      ),
                    )
                    .map((plan) => (
                      <button
                        key={plan.id}
                        onClick={() =>
                          setEditor({ initial: plan, existing: plan })
                        }
                      >
                        <time>{plan.scheduledTime ?? "Chưa đặt giờ"}</time>
                        <strong>{plan.title}</strong>
                        <span>
                          {plan.kind === "week"
                            ? "Bắt đầu kế hoạch tuần"
                            : `${plan.content.durationMinutes} phút`}
                        </span>
                      </button>
                    ))}
                </div>
              ) : (
                <div className="ps-empty">
                  <CalendarCheck size={30} />
                  <p>Chưa có hoạt động được lên lịch.</p>
                  <button onClick={() => create()}>
                    Thêm kế hoạch đầu tiên →
                  </button>
                </div>
              )}
              <div className="ps-preparation">
                <strong>Một chút chuẩn bị, nhiều niềm vui</strong>
                <p>
                  Kiểm tra đồ dùng và không gian an toàn trước mỗi hoạt động.
                </p>
              </div>
              <Link className="ps-text-link" href="/preschool/calendar">
                Xem lịch hoạt động <ArrowRight size={15} />
              </Link>
            </aside>
          </div>
          <section className="ps-panel ps-recent">
            <div className="ps-section-heading">
              <h2>Tiếp tục soạn kế hoạch</h2>
              <Link href="/preschool/plans">
                Kho kế hoạch <ArrowRight size={15} />
              </Link>
            </div>
            {list.isLoading ? (
              <p role="status">Đang tải kế hoạch…</p>
            ) : error ? (
              <p role="alert">
                {error}{" "}
                <button onClick={() => void list.refetch()}>Thử lại</button>
              </p>
            ) : rows.length ? (
              rows.slice(0, 1).map((plan) => (
                <button
                  className="ps-recent-row"
                  key={plan.id}
                  onClick={() => setEditor({ initial: plan, existing: plan })}
                >
                  <span className="ps-quick-icon mint">
                    <FileText size={22} />
                  </span>
                  <span>
                    <strong>{plan.title}</strong>
                    <small>
                      {ageLabel(plan.ageGroup)} ·{" "}
                      {planKindLabel(plan.kind)}
                    </small>
                  </span>
                  <span className="ps-continue">
                    Tiếp tục <ArrowRight size={16} />
                  </span>
                </button>
              ))
            ) : (
              <p className="ps-muted">
                Chưa có kế hoạch. Bắt đầu từ một mẫu gợi ý hoặc tạo kế hoạch
                mới.
              </p>
            )}
          </section>
        </>
      ) : null}
      {view === "plans" || view === "calendar" ? (
        <section className="ps-panel">
          <div className="ps-section-heading">
            <div>
              <h2>
                {view === "calendar"
                  ? "Lịch hoạt động theo ngày"
                  : "Kế hoạch của tôi"}
              </h2>
              {view === "calendar" ? (
                <p>{events.length} sự kiện · {visibleRows.length} giáo án trong khoảng đang xem</p>
              ) : null}
            </div>
            <div className="ps-heading-actions">
              {view === "plans" ? (
                <button className="ps-ai-button" onClick={() => setGenerationOpen(true)}>
                  <Sparkles size={18} />
                  Soạn bằng AI
                </button>
              ) : null}
              <button className="ps-primary" onClick={() => view === "calendar" ? setEventEditor({ initial: emptyCalendarEvent(age, calendarCursor, "08:00") }) : create()}>
                <PlusCircle size={18} />
                {view === "calendar" ? "Tạo sự kiện" : "Tạo kế hoạch"}
              </button>
            </div>
          </div>
          {view === "plans" ? (
            <div className="ps-plan-tabs" role="tablist" aria-label="Kho kế hoạch">
              <button type="button" role="tab" aria-selected={!archived} className={!archived ? "active" : ""} onClick={() => { setArchived(false); setPage(0); }}>
                Đang soạn
              </button>
              <button type="button" role="tab" aria-selected={archived} className={archived ? "active" : ""} onClick={() => { setArchived(true); setPage(0); }}>
                Đã lưu trữ
              </button>
            </div>
          ) : null}
          {view === "calendar" ? <PreschoolZaloPanel /> : null}
          {view === "plans" ? <form
            className="ps-search"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(search);
              setPage(0);
            }}
          >
            <Search size={18} />
            <input
              aria-label="Tìm kế hoạch Mầm non"
              maxLength={100}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo tên kế hoạch…"
            />
            <button className="ps-secondary">Tìm kiếm</button>
          </form> : null}
          {list.isLoading || (view === "calendar" && eventList.isLoading) ? (
            <p role="status" className="ps-empty">
              Đang tải kế hoạch…
            </p>
          ) : error || eventError ? (
            <p role="alert">
              {error || eventError}{" "}
              <button onClick={() => { void list.refetch(); if (view === "calendar") void eventList.refetch(); }}>Thử lại</button>
            </p>
          ) : (
            view === "calendar" ? (
              <PreschoolCalendar
                plans={visibleRows}
                events={events}
                today={today}
                cursor={calendarCursor}
                mode={calendarMode}
                onModeChange={setCalendarMode}
                onCursorChange={setCalendarCursor}
                onOpenPlan={(plan) => setEditor({ initial: plan, existing: plan })}
                onOpenEvent={(event) => setEventEditor({ initial: event, existing: event })}
                onCreateEvent={(date, time) => setEventEditor({ initial: emptyCalendarEvent(age, date, time) })}
              />
            ) : <div className="ps-plan-list">
              {([["", visibleRows]] as Array<[string, PreschoolPlan[]]>).map(([scheduledDate, plans]) => (
                <section key={scheduledDate || "plans"}>
                  {plans.map((plan) => (
                  <div className="ps-plan-row" key={plan.id}>
                    <button
                      type="button"
                      className="ps-plan-open"
                      disabled={plan.archived}
                      onClick={() => setEditor({ initial: plan, existing: plan })}
                    >
                      <span className="ps-quick-icon mint"><FileText size={23} /></span>
                      <span>
                        <strong>{plan.title}</strong>
                        <small>{ageLabel(plan.ageGroup)} · {planKindLabel(plan.kind)}</small>
                        {plan.generationStatus === "generating" ? <small className="ps-plan-ai-status is-running">AI đang soạn…</small> : null}
                        {plan.generationStatus === "failed" ? <small className="ps-plan-ai-status is-failed">AI chưa hoàn tất · Có thể mở để tự chỉnh sửa</small> : null}
                        {plan.generationSource === "ai" && plan.generationStatus === "ready" ? <small className="ps-plan-ai-status is-ready">Đã soạn bằng AI</small> : null}
                      </span>
                      <span className="ps-plan-date">
                        {plan.scheduledDate
                            ? `${plan.scheduledDate.split("-").reverse().join("/")} ${plan.scheduledTime ?? ""}`
                            : "Chưa đặt lịch"}
                      </span>
                      {!plan.archived ? <ArrowRight size={18} /> : null}
                    </button>
                    <PlanArchiveAction plan={plan} />
                  </div>
                  ))}
                </section>
              ))}
              {!visibleRows.length ? (
                <div className="ps-empty">
                  <BookOpen size={32} />
                  <p>Chưa có kế hoạch phù hợp với độ tuổi và tìm kiếm này.</p>
                  <button
                    onClick={() =>
                      create("activity")
                    }
                  >
                    Bắt đầu soạn kế hoạch →
                  </button>
                </div>
              ) : null}
            </div>
          )}
          {view === "plans" ? <div className="ps-pagination">
            <button
              className="ps-secondary"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              Trang trước
            </button>
            <span>Trang {page + 1}</span>
            <button
              className="ps-secondary"
              disabled={!list.data?.hasMore}
              onClick={() => setPage(page + 1)}
            >
              Trang sau
            </button>
          </div> : null}
        </section>
      ) : null}
      {["activities", "visuals", "printables"].includes(view) ? (
        <section className="ps-panel">
          <div className="ps-section-heading">
            <div>
              <h2>
                {view === "activities"
                  ? "Chơi, khám phá và lớn lên"
                  : view === "visuals"
                    ? "Cùng bé nhìn ngắm thế giới"
                    : "Học liệu sẵn sàng để in"}
              </h2>
              <p>
                Nội dung mẫu do 1giaovien biên soạn · Cô điều chỉnh theo khả
                năng của trẻ
              </p>
            </div>
          </div>
          {view === "activities" ? (
            <>
              <div className="ps-learning-subhead">
                <span className="ps-quick-icon peach"><Star size={24} /></span>
                <div><h3>{age === "nursery" ? "Cùng bé nghe và gọi tên" : "Trò chơi tương tác cùng bé"}</h3><p>Cô điều khiển trên màn hình, khuyến khích và hỗ trợ theo nhịp riêng của từng bé.</p></div>
              </div>
              <div className="ps-game-grid">
                {gameResources.map((item, itemIndex) => (
                  <article className={`ps-game-card tone-${itemIndex % 4}`} key={item.id}>
                    <Image src={item.image} alt="" width={1536} height={1024} />
                    <div>
                      <span className="ps-domain-chip">{item.domain}</span>
                      <h3>{item.title}</h3>
                      <p>{item.subtitle}. Cùng chơi theo nhịp riêng của mỗi bé.</p>
                      <button className="ps-primary" onClick={() => setPlayer(item.mode)}>
                        {age === "nursery" && item.mode === "sound-game" ? "Mở bộ tranh nghe - nói" : item.action}
                        <ArrowRight size={16} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
              <div className="ps-learning-subhead ps-template-subhead">
                <span className="ps-quick-icon mint"><BookOpen size={24} /></span>
                <div><h3>Kế hoạch hoạt động mẫu</h3><p>Mở mẫu, thay đổi mục tiêu và học liệu cho phù hợp với lớp của cô.</p></div>
              </div>
              <div className="ps-resource-grid">
                {templates.map((item) => (
                  <article className="ps-resource" key={item.id}>
                    <Image src={item.image} alt={item.title} width={1536} height={1024} />
                    <div>
                      <span className="ps-label mint">{ageLabel(age)}</span>
                      <h3>{item.title}</h3><p>{item.subtitle}. Gợi mở, khuyến khích trẻ tham gia.</p>
                      <button className="ps-primary" onClick={() => useTemplate(item.id)}>Xem & dùng kế hoạch mẫu<ArrowRight size={16} /></button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="ps-resource-grid">
                {(view === "visuals" ? visualResources : printableResources).map((item) => (
                  <article className="ps-resource" key={item.id}>
                    <Image src={item.image} alt={item.title} width={1536} height={1024} />
                    <div>
                      <div className="ps-resource-badges"><span className="ps-label mint">{ageLabel(age)}</span><span className="ps-domain-chip">{item.domain}</span></div>
                      <h3>{item.title}</h3><p>{item.subtitle}. Cô có thể điều chỉnh cách gợi mở theo khả năng của trẻ.</p>
                      <button className="ps-primary" onClick={() => setPlayer(item.mode)}>{item.action}<ArrowRight size={16} /></button>
                    </div>
                  </article>
                ))}
              </div>
              <p className="ps-notice">{view === "visuals" ? "Mở toàn màn hình để cô và bé cùng quan sát, trò chuyện và khám phá." : "Mở bộ thẻ để xem trước rồi in trên giấy A4. Cô chuẩn bị học liệu trước giờ hoạt động."}</p>
            </>
          )}
        </section>
      ) : null}
      {editor ? (
        <PlanEditor
          initial={editor.initial}
          existing={editor.existing}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            setNotice("Đã lưu kế hoạch vào không gian Mầm non.");
            void cache.invalidateQueries({ queryKey: ["preschool"] });
          }}
        />
      ) : null}
      {eventEditor ? <EventEditor
        initial={eventEditor.initial}
        existing={eventEditor.existing}
        onClose={() => setEventEditor(null)}
        onSaved={() => {
          setEventEditor(null);
          setNotice("Đã lưu sự kiện vào lịch Mầm non.");
          void cache.invalidateQueries({ queryKey: ["preschool", "events"] });
        }}
        onDeleted={() => {
          setEventEditor(null);
          setNotice("Đã xóa sự kiện khỏi lịch Mầm non.");
          void cache.invalidateQueries({ queryKey: ["preschool", "events"] });
        }}
      /> : null}
      {generationOpen ? (
        <GenerationDialog
          ageGroup={age}
          userId={userId}
          onClose={() => setGenerationOpen(false)}
          onDraft={(draft) => {
            setGenerationOpen(false);
            setEditor({ initial: draft });
          }}
          onPlanReady={(planId) => {
            setGenerationOpen(false);
            void openGeneratedPlan(planId);
          }}
        />
      ) : null}
      {player ? (
        <LearningPlayer mode={player} onClose={() => setPlayer(null)} />
      ) : null}
    </div>
  );
}
