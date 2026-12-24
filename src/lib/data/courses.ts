import "server-only";

import { agenda as demoAgenda, audience as demoAudience, faqs as demoFaqs, featuredCourse, learningOutcomes, type Course } from "@/lib/demo-data";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { defaultLandingContent, mergeLandingContent, type LandingContent } from "@/lib/landing-content";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

type JsonRecord = Record<string, unknown>;

export type PublicCourseData = {
  course: Course;
  outcomes: typeof learningOutcomes;
  agenda: typeof demoAgenda;
  audience: typeof demoAudience;
  faqs: typeof demoFaqs;
  landing: LandingContent;
};

export type DashboardCourse = {
  id: string;
  slug: string;
  title: string;
  date: string;
    startsAt: string;
registrations: number;
  capacity: number;
  registrationOpen: boolean;
  featured: boolean;
  coverImage: string;
  status: "مفتوح" | "مغلق" | "قائمة انتظار" | "مسودة" | "مكتملة";
  tone: "green" | "amber" | "slate" | "red";
};

export type DashboardRegistration = {
  id: string;
  name: string;
  email: string;
  phone: string;
  country: string;
  course: string;
  source: string;
  status: string;
  time: string;
  registeredAt: string;
};

function asArray(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter((item): item is JsonRecord => Boolean(item && typeof item === "object")) : [];
}

function firstRecord(value: unknown): JsonRecord | undefined {
  if (Array.isArray(value)) return value.find((item): item is JsonRecord => Boolean(item && typeof item === "object"));
  return value && typeof value === "object" ? value as JsonRecord : undefined;
}

function preferredCourseSession(value: unknown): JsonRecord | undefined {
  const sessions = asArray(value).filter((session) => Number.isFinite(Date.parse(asText(session.starts_at))));
  const now = Date.now();
  return sessions
    .filter((session) => Date.parse(asText(session.ends_at, asText(session.starts_at))) > now)
    .sort((a, b) => Date.parse(asText(a.starts_at)) - Date.parse(asText(b.starts_at)))[0]
    ?? sessions.sort((a, b) => Date.parse(asText(b.starts_at)) - Date.parse(asText(a.starts_at)))[0];
}

function asText(value: unknown, fallback = "") {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function courseCoverPath(row: JsonRecord) {
  const coverPath = asText(row.cover_path);
  const courseId = asText(row.id);
  if (!coverPath) return "";

  // This legacy upload is the generic Fiper logo, not a course-specific cover.
  if (coverPath.includes("cover-50f25fa2-24e6-44c0-b522-276432a11f8e.png")) return "";

  // A duplicated course used to inherit the source course's storage URL.
  // Only accept a managed course asset when it belongs to this course.
  if (coverPath.includes("/course-assets/") && !coverPath.includes("/course-assets/pending/") && courseId && !coverPath.includes(`/course-assets/${courseId}/`)) return "";
  return coverPath;
}

// timeZone: the course session's zone, so the date matches the time shown next to it (the server itself runs in UTC).
function formatDate(value: string | null | undefined, timeZone?: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("ar", { day: "numeric", month: "long", year: "numeric", ...(timeZone ? { timeZone } : {}) }).format(new Date(value));
}

function mapPublicData(row: JsonRecord, translation: JsonRecord | undefined, session: JsonRecord | undefined, instructor: JsonRecord | undefined, registrationCount = 0): PublicCourseData {
  const title = asText(translation?.title, featuredCourse.title);
  const heroHeading = asText(translation?.hero_heading, featuredCourse.heroHeading);
  const eyebrow = asText(translation?.eyebrow, featuredCourse.eyebrow);
  const description = asText(translation?.description, featuredCourse.description);
  const startsAt = asText(session?.starts_at, featuredCourse.isoStart);
  const endsAt = asText(session?.ends_at, "");
  const startDate = new Date(startsAt);
  const endDate = endsAt ? new Date(endsAt) : new Date(startDate.getTime() + 90 * 60 * 1000);
  const durationMinutes = Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / 60000));
  const type = session?.delivery_type === "onsite" ? "onsite" : "online";
  const platform = type === "onsite" ? asText(session?.platform, "حضوري") : asText(session?.platform, featuredCourse.platform);
  const capacity = typeof session?.capacity === "number" ? session.capacity : featuredCourse.capacity;
  const course: Course = {
    ...featuredCourse,
    id: asText(row.id, featuredCourse.id),
    slug: asText(row.slug, featuredCourse.slug),
    coverImage: courseCoverPath(row),
    title,
    heroHeading,
    eyebrow,
    level: row.level === "beginner" || row.level === "intermediate" || row.level === "advanced" ? row.level : undefined,
    topic: asText(row.topic),
    description,
    isoStart: startsAt,
    isoEnd: endDate.toISOString(),
    dateLabel: formatDate(startsAt, asText(session?.timezone, "Africa/Casablanca")),
    timeLabel: new Intl.DateTimeFormat("ar", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: asText(session?.timezone, "Africa/Casablanca") }).format(startDate),
    timezone: asText(session?.timezone, "Africa/Casablanca"),
    duration: String(durationMinutes) + " دقيقة",
    type,
    platform,
    venueName: asText(session?.venue_name), venueAddress: asText(session?.venue_address), mapsUrl: asText(session?.maps_url),
    capacity,
    registrations: registrationCount,
    status: row.state === "published" ? "open" : "draft",
    registrationOpen: session?.registration_open !== false,
    instructor: {
      name: asText(instructor?.name, featuredCourse.instructor.name),
      role: asText(instructor?.title, featuredCourse.instructor.role),
      bio: asText(instructor?.bio, featuredCourse.instructor.bio),
      initials: featuredCourse.instructor.initials,
      image: asText(instructor?.photo_path, featuredCourse.instructor.image),
      yearsActive: typeof instructor?.years_active === "number" ? instructor.years_active : undefined,
      focusMarkets: asText(instructor?.focus_markets),
      credentials: asText(instructor?.credentials),
    },
  };

  const outcomeRows = asArray(translation?.outcomes);
  const agendaRows = asArray(translation?.agenda);
  const audienceRows = Array.isArray(translation?.audience) ? translation?.audience : [];
  const faqRows = asArray(translation?.faqs);

  return {
    course,
    outcomes: outcomeRows.length ? outcomeRows.map((item, index) => ({ index: String(index + 1).padStart(2, "0"), title: asText(item.title, learningOutcomes[index]?.title ?? ""), text: asText(item.text, learningOutcomes[index]?.text ?? "") })) : learningOutcomes,
    agenda: agendaRows.length ? agendaRows.map((item) => ({ time: typeof item.minutes === "number" ? String(item.minutes) + " دقيقة" : asText(item.time), title: asText(item.title), text: asText(item.text) })) : demoAgenda,
    audience: audienceRows.length ? audienceRows.map((item) => asText(item)) : demoAudience,
    faqs: faqRows.length ? faqRows.map((item) => ({ question: asText(item.question), answer: asText(item.answer) })) : demoFaqs,
    landing: mergeLandingContent(translation?.landing_content),
  };
}

const publicCourseSelect = "id,slug,state,is_featured,default_locale,instructor_id,cover_path,level,topic,course_translations(locale,title,hero_heading,eyebrow,description,outcomes,agenda,audience,faqs,landing_content),course_sessions(id,starts_at,ends_at,timezone,delivery_type,platform,capacity,registration_open,venue_name,venue_address,maps_url),instructors(name,title,bio,photo_path,years_active,focus_markets,credentials)";
const legacyPublicCourseSelect = "id,slug,state,is_featured,default_locale,instructor_id,cover_path,course_translations(locale,title,hero_heading,eyebrow,description,outcomes,agenda,audience,faqs,landing_content),course_sessions(id,starts_at,ends_at,timezone,delivery_type,platform,capacity,registration_open,venue_name,venue_address,maps_url),instructors(name,title,bio,photo_path)";

export async function getPublicCourse(): Promise<PublicCourseData> {
  try {
    const supabase = await createClient();
    const primary = await supabase
      .from("courses")
      .select(publicCourseSelect)
      .eq("state", "published")
      .order("is_featured", { ascending: false })
      .order("published_at", { ascending: false });
    const fallback = await supabase.from("courses").select(legacyPublicCourseSelect).eq("state", "published").order("is_featured", { ascending: false }).order("published_at", { ascending: false });
    const data = primary.data?.length ? primary.data : fallback.data;
    const error = data?.length ? null : primary.error ?? fallback.error;

    if (error || !data?.length) return { course: featuredCourse, outcomes: learningOutcomes, agenda: demoAgenda, audience: demoAudience, faqs: demoFaqs, landing: defaultLandingContent };

    const rows = data as unknown as JsonRecord[];
    const now = Date.now();
    const candidates = rows.map((row) => {
      const session = preferredCourseSession(row.course_sessions);
      const start = new Date(asText(session?.starts_at, featuredCourse.isoStart)).getTime();
      const endValue = asText(session?.ends_at);
      const end = endValue ? new Date(endValue).getTime() : start + 90 * 60 * 1000;
      return { row, session, start, end, featured: row.is_featured === true };
    });
    const selected = candidates.filter((candidate) => candidate.end > now).sort((a, b) => Number(b.featured) - Number(a.featured) || a.start - b.start)[0] ?? candidates.sort((a, b) => Number(b.featured) - Number(a.featured) || b.start - a.start)[0];
    if (!selected) return { course: featuredCourse, outcomes: learningOutcomes, agenda: demoAgenda, audience: demoAudience, faqs: demoFaqs, landing: defaultLandingContent };

    const row = selected.row;
    const translations = asArray(row.course_translations);
    const locale = asText(row.default_locale, "ar");
    const translation = translations.find((item) => item.locale === locale) ?? translations[0];
    const instructor = firstRecord(row.instructors);
    let registrationCount = 0;
    const serviceUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const sessionId = asText(selected.session?.id);
    if (serviceUrl && serviceKey && sessionId) {
      const admin = createSupabaseClient(serviceUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const result = await admin.from("registrations").select("id", { count: "exact", head: true }).eq("session_id", sessionId).in("status", ["confirmed", "attended"]);
      registrationCount = result.count ?? 0;
    }
    return mapPublicData(row, translation, selected.session, instructor, registrationCount);
  } catch {
    return { course: featuredCourse, outcomes: learningOutcomes, agenda: demoAgenda, audience: demoAudience, faqs: demoFaqs, landing: defaultLandingContent };
  }
}

/**
 * Load a specific course by id so confirmation pages reflect dashboard edits.
 */
export async function getPublicCourseById(id: string): Promise<PublicCourseData> {
  if (!id) return getPublicCourse();

  try {
    const supabase = await createClient();
    const primary = await supabase
      .from("courses")
      .select(publicCourseSelect)
      .eq("id", id)
      .maybeSingle();
    const fallback = await supabase.from("courses").select(legacyPublicCourseSelect).eq("id", id).maybeSingle();
    const data = primary.data ?? fallback.data;
    const error = data ? null : primary.error ?? fallback.error;

    if (error || !data) return getPublicCourse();

    const row = data as unknown as JsonRecord;
    const translations = asArray(row.course_translations);
    const locale = asText(row.default_locale, "ar");
    const translation = translations.find((item) => item.locale === locale) ?? translations[0];
    const sessions = asArray(row.course_sessions);
    const session = preferredCourseSession(sessions);
    const instructor = firstRecord(row.instructors);
    const sessionId = asText(session?.id);
    let registrationCount = 0;
    const serviceUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (serviceUrl && serviceKey && sessionId) {
      const admin = createSupabaseClient(serviceUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const result = await admin.from("registrations").select("id", { count: "exact", head: true }).eq("session_id", sessionId).in("status", ["confirmed", "attended"]);
      registrationCount = result.count ?? 0;
    }
    return mapPublicData(row, translation, session, instructor, registrationCount);
  } catch {
    return getPublicCourse();
  }
}
/**
 * Resolve a public course URL by slug or ID. Published courses receive
 * runtime URLs, so adding a course never requires another deployment.
 */
// Completed courses keep their public page (registration is closed). Listings and the homepage still show published courses only.
const PUBLIC_PAGE_STATES = ["published", "completed"];

export async function getPublicCourseByPath(path: string): Promise<PublicCourseData | null> {
  if (!path) return null;
  try {
    const supabase = await createClient();
    const direct = await supabase.from("courses").select("id").eq("slug", path).in("state", PUBLIC_PAGE_STATES).maybeSingle();
    if (direct.data && !direct.error) return getPublicCourseById(asText((direct.data as JsonRecord).id));

    if (/^[A-Za-z0-9_-]+$/.test(path)) {
      const byId = await supabase.from("courses").select("id").eq("id", path).in("state", PUBLIC_PAGE_STATES).maybeSingle();
      if (byId.data && !byId.error) return getPublicCourseById(asText((byId.data as JsonRecord).id));
    }

    // Old shared links continue to work after a course receives its idXX slug.
    const alias = await supabase.from("course_slug_aliases").select("course_id").eq("slug", path).maybeSingle();
    const aliasId = alias.data && !alias.error ? asText((alias.data as JsonRecord).course_id) : "";
    if (!aliasId) return null;
    const target = await supabase.from("courses").select("id").eq("id", aliasId).in("state", PUBLIC_PAGE_STATES).maybeSingle();
    if (target.error || !target.data) return null;
    return getPublicCourseById(aliasId);
  } catch {
    return null;
  }
}

/**
 * List published courses that still have an upcoming session open for
 * registration. This powers the public course directory shared by the bot.
 */
export async function listPublicActiveCourses(): Promise<Course[]> {
  try {
    const supabase = await createClient();
    const primary = await supabase
      .from("courses")
      .select(publicCourseSelect)
      .eq("state", "published")
      .order("is_featured", { ascending: false })
      .order("published_at", { ascending: false });
    const fallback = await supabase.from("courses").select(legacyPublicCourseSelect).eq("state", "published").order("is_featured", { ascending: false }).order("published_at", { ascending: false });
    const data = primary.data?.length ? primary.data : fallback.data;
    const error = data?.length ? null : primary.error ?? fallback.error;

    if (error || !data?.length) return [];

    const now = Date.now();
    const candidates = (data as unknown as JsonRecord[]).flatMap((row) => {
      const session = asArray(row.course_sessions)
        .filter((item) => {
          const start = Date.parse(asText(item.starts_at));
          const explicitEnd = Date.parse(asText(item.ends_at));
          const end = Number.isFinite(explicitEnd) ? explicitEnd : start + 90 * 60 * 1000;
          return item.registration_open === true && Number.isFinite(start) && end > now;
        })
        .sort((a, b) => Date.parse(asText(a.starts_at)) - Date.parse(asText(b.starts_at)))[0];
      if (!session) return [];
      return [{ row, session, start: Date.parse(asText(session.starts_at)), featured: row.is_featured === true }];
    }).sort((a, b) => Number(b.featured) - Number(a.featured) || a.start - b.start);

    if (!candidates.length) return [];

    const counts = new Map<string, number>();
    const serviceUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (serviceUrl && serviceKey) {
      const sessionIds = candidates.map(({ session }) => asText(session.id)).filter(Boolean);
      const admin = createSupabaseClient(serviceUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const result = await fetchAllRows((from, to) => admin.from("registrations").select("session_id,status").in("session_id", sessionIds).in("status", ["confirmed", "attended"]).order("id").range(from, to));
      for (const registration of asArray(result.data)) {
        const sessionId = asText(registration.session_id);
        counts.set(sessionId, (counts.get(sessionId) ?? 0) + 1);
      }
    }

    return candidates.map(({ row, session }) => {
      const translations = asArray(row.course_translations);
      const locale = asText(row.default_locale, "ar");
      const translation = translations.find((item) => item.locale === locale) ?? translations[0];
      const instructor = firstRecord(row.instructors);
      return mapPublicData(row, translation, session, instructor, counts.get(asText(session.id)) ?? 0).course;
    });
  } catch {
    return [];
  }
}

export async function listDashboardCourses(): Promise<DashboardCourse[]> {
  try {
    const supabase = await createClient();
    const { data: courses, error } = await supabase.from("courses").select("id,slug,default_locale,state,is_featured,cover_path,course_translations(locale,title),course_sessions(id,starts_at,timezone,capacity,registration_open)").order("created_at", { ascending: false });
    if (error || !courses) return [];

    const sessionIds = courses.flatMap((course) => asArray((course as JsonRecord).course_sessions).map((session) => asText(session.id))).filter(Boolean);
    const { data: registrations } = sessionIds.length ? await fetchAllRows((from, to) => supabase.from("registrations").select("session_id,status").in("session_id", sessionIds).order("id").range(from, to)) : { data: [] };
    const registrationRows = asArray(registrations);
    return courses.map((course) => {
      const row = course as unknown as JsonRecord;
      const translations = asArray(row.course_translations);
      const translation = translations.find((item) => item.locale === row.default_locale) ?? translations[0];
      const session = firstRecord(row.course_sessions);
      const sessionId = asText(session?.id);
      const count = registrationRows.filter((registration) => registration.session_id === sessionId && ["confirmed", "attended"].includes(asText(registration.status))).length;
      const capacity = typeof session?.capacity === "number" ? session.capacity : 0;
      const state = asText(row.state);
      const isOpen = session?.registration_open === true;
      const status = state === "draft" ? "مسودة" : state === "completed" ? "مكتملة" : count >= capacity && capacity > 0 && isOpen ? "قائمة انتظار" : isOpen ? "مفتوح" : "مغلق";
      return { id: asText(row.id), slug: asText(row.slug, asText(row.id)), featured: row.is_featured === true, coverImage: courseCoverPath(row), title: asText(translation?.title, "دورة بدون عنوان"), date: formatDate(asText(session?.starts_at), asText(session?.timezone, "Africa/Casablanca")), startsAt: asText(session?.starts_at), registrations: count, capacity, registrationOpen: isOpen, status, tone: status === "قائمة انتظار" ? "amber" : status === "مسودة" ? "slate" : status === "مغلق" ? "red" : "green" };
    });
  } catch {
    return [];
  }
}

export async function listDashboardRegistrations(): Promise<DashboardRegistration[]> {
  try {
    const supabase = await createClient();
    const { data, error } = await fetchAllRows((from, to) => supabase.from("registrations").select("id,full_name,email,phone_e164,country,status,registered_at,session_id,course_sessions(course_id,starts_at,courses(id,default_locale,course_translations(locale,title)))").order("registered_at", { ascending: false }).order("id").range(from, to));
    if (error || !data) return [];
    return data.map((item) => {
      const row = item as unknown as JsonRecord;
      const session = firstRecord(row.course_sessions);
      const course = firstRecord(session?.courses);
      const translations = asArray(course?.course_translations);
      const translation = translations.find((translationRow) => translationRow.locale === course?.default_locale) ?? translations[0];
      const status = asText(row.status);
      return {
        id: asText(row.id),
        name: asText(row.full_name),
        email: asText(row.email),
        phone: asText(row.phone_e164),
        country: asText(row.country),
        course: asText(translation?.title, asText(course?.id, "—")),
        source: "Landing page",
        status: status === "waitlisted" ? "قائمة انتظار" : status === "confirmed" ? "مؤكد" : status,
        time: formatDate(asText(row.registered_at)),
        registeredAt: asText(row.registered_at),
      };
    });
  } catch {
    return [];
  }
}
export type CourseEditorData = {
  id: string;
  slug: string;
  state: string;
  title: string;
  eyebrow: string;
  description: string
  heroHeading: string
  coverPath: string;
  level: "beginner" | "intermediate" | "advanced" | "";
  topic: string;
  faqs: Array<{ question: string; answer: string }>;
  outcomes: Array<{ title: string; text: string }>;
  audience: string[];
  agenda: Array<{ time: string; title: string; text: string }>;
  landingContent: LandingContent;
  registrationCount: number;
  instructor: { id: string; name: string; title: string; bio: string; image: string; yearsActive: number | null; focusMarkets: string; credentials: string };
  session: { id: string; startsAt: string; endsAt: string; timezone: string; deliveryType: string; platform: string; capacity: number; registrationOpen: boolean; waitlistEnabled: boolean; meetUrl: string; venueName: string; venueAddress: string; mapsUrl: string; whatsappChannelId: string };
};

export async function getCourseEditorData(id: string): Promise<CourseEditorData | null> {
  try {
    const supabase = createAdminClient();
    const loadCourse = (column: "id" | "slug", select: string) => supabase.from("courses").select(select).eq(column, id).maybeSingle();
    let courseResult = await loadCourse("id", "id,slug,state,is_featured,default_locale,instructor_id,cover_path,level,topic");
    if (!courseResult.data && !courseResult.error) courseResult = await loadCourse("slug", "id,slug,state,is_featured,default_locale,instructor_id,cover_path,level,topic");
    if (courseResult.error) {
      courseResult = await loadCourse("id", "id,slug,state,is_featured,default_locale,instructor_id,cover_path");
      if (!courseResult.data && !courseResult.error) courseResult = await loadCourse("slug", "id,slug,state,is_featured,default_locale,instructor_id,cover_path");
    }
    if (courseResult.error || !courseResult.data) {
      if (courseResult.error) console.error("course_editor_course_load_failed", { id, message: courseResult.error.message });
      return null;
    }

    const row = courseResult.data as unknown as JsonRecord;
    const courseId = asText(row.id);
    const locale = asText(row.default_locale, "ar");
    let translationResult = await supabase.from("course_translations").select("locale,title,hero_heading,eyebrow,description,outcomes,agenda,audience,faqs,landing_content").eq("course_id", courseId).eq("locale", locale).maybeSingle();
    if (translationResult.error) translationResult = await supabase.from("course_translations").select("locale,title,hero_heading,eyebrow,description,outcomes,agenda,audience,faqs").eq("course_id", courseId).eq("locale", locale).maybeSingle();
    if (!translationResult.data && !translationResult.error) translationResult = await supabase.from("course_translations").select("locale,title,hero_heading,eyebrow,description,outcomes,agenda,audience,faqs").eq("course_id", courseId).limit(1).maybeSingle();

    let sessionsResult = await supabase.from("course_sessions").select("id,starts_at,ends_at,timezone,delivery_type,platform,capacity,registration_open,waitlist_enabled,meet_url,venue_name,venue_address,maps_url,whatsapp_channel_id").eq("course_id", courseId);
    if (sessionsResult.error) sessionsResult = await supabase.from("course_sessions").select("id,starts_at,ends_at,timezone,delivery_type,platform,capacity,registration_open,waitlist_enabled,meet_url,venue_name,venue_address").eq("course_id", courseId) as unknown as typeof sessionsResult;

    const instructorId = asText(row.instructor_id);
    let instructorResult = instructorId ? await supabase.from("instructors").select("id,name,title,bio,photo_path,years_active,focus_markets,credentials").eq("id", instructorId).maybeSingle() : { data: null, error: null };
    if (instructorResult.error && instructorId) instructorResult = await supabase.from("instructors").select("id,name,title,bio,photo_path").eq("id", instructorId).maybeSingle();

    if (translationResult.error || sessionsResult.error || instructorResult.error) {
      console.error("course_editor_related_data_load_failed", {
        id,
        translation: translationResult.error?.message,
        sessions: sessionsResult.error?.message,
        instructor: instructorResult.error?.message,
      });
    }
    const translation = (translationResult.data ?? {}) as unknown as JsonRecord;
    const session = preferredCourseSession(sessionsResult.data) ?? {};
    const instructor = (instructorResult.data ?? {}) as unknown as JsonRecord;
    const editorSessionId = asText(session.id);
    const { count: registrationCount } = editorSessionId ? await supabase.from("registrations").select("id", { count: "exact", head: true }).eq("session_id", editorSessionId).in("status", ["confirmed", "attended"]) : { count: 0 };
    return {
      id: asText(row.id),
      slug: asText(row.slug),
      state: asText(row.state),
      title: asText(translation.title),
      heroHeading: asText(translation.hero_heading, featuredCourse.heroHeading),
      eyebrow: asText(translation.eyebrow),
      description: asText(translation.description),
      coverPath: asText(row.cover_path),
      level: row.level === "beginner" || row.level === "intermediate" || row.level === "advanced" ? row.level : "",
      topic: asText(row.topic),
      faqs: asArray(translation.faqs).map((item) => ({ question: asText(item.question), answer: asText(item.answer) })).filter((item) => item.question && item.answer),
      outcomes: asArray(translation.outcomes).map((item, index) => ({ title: asText(item.title, learningOutcomes[index]?.title ?? ""), text: asText(item.text, learningOutcomes[index]?.text ?? "") })).filter((item) => item.title && item.text),
      audience: Array.isArray(translation.audience) ? translation.audience.map((item) => asText(item)).filter(Boolean) : [],
      agenda: asArray(translation.agenda).map((item) => ({ time: asText(item.time), title: asText(item.title), text: asText(item.text) })).filter((item) => item.time && item.title && item.text),
      landingContent: mergeLandingContent(translation.landing_content),
      registrationCount: registrationCount ?? 0,
      instructor: { id: asText(instructor.id), name: asText(instructor.name), title: asText(instructor.title), bio: asText(instructor.bio), image: asText(instructor.photo_path), yearsActive: typeof instructor.years_active === "number" ? instructor.years_active : null, focusMarkets: asText(instructor.focus_markets), credentials: asText(instructor.credentials) },
      session: {
        id: asText(session.id),
        startsAt: asText(session.starts_at),
        endsAt: asText(session.ends_at),
        timezone: asText(session.timezone, "Africa/Casablanca"),
        deliveryType: asText(session.delivery_type, "online"),
        platform: asText(session.platform, "Google Meet"),
        capacity: typeof session.capacity === "number" ? session.capacity : 200,
        registrationOpen: session.registration_open === true,
        waitlistEnabled: session.waitlist_enabled !== false,
        meetUrl: asText(session.meet_url),
        venueName: asText(session.venue_name),
        venueAddress: asText(session.venue_address),
        mapsUrl: asText(session.maps_url),
        whatsappChannelId: asText(session.whatsapp_channel_id, "uae"),
      },
    };
  } catch (error) {
    console.error("course_editor_load_failed", { id, error });
    return null;
  }
}
