import type { Issue } from "./issues";

// Demo content. English is the base text; Arabic lives in `translations`.
export const seedIssues: Issue[] = [
  {
    id: "BL-1048", category: "roads", status: "inProgress", municipality: "beirut", votes: 42, date: "2026-12-02T09:30:00", position: { lat: 33.8959, lng: 35.4828 }, priority: "high", team: "roadMaintenance",
    title: "A safer walk along Hamra Street",
    description: "A damaged stretch of sidewalk is making it difficult for pedestrians and wheelchair users to pass. The broken paving is near the main intersection.",
    location: "Hamra Street, Hamra",
    translations: { ar: { title: "رصيف أكثر أمانًا في شارع الحمرا", description: "مقطع تالف من الرصيف يصعّب على المشاة ومستخدمي الكراسي المتحركة المرور. الرصف المكسور قرب التقاطع الرئيسي.", location: "شارع الحمرا، الحمرا" } },
    updates: [{ at: "2026-12-02T09:30:00", message: { kind: "receivedForReview" } }, { at: "2026-12-03T10:15:00", message: { kind: "roadTeamScheduled" } }],
  },
  {
    id: "BL-1047", category: "waste", status: "reported", municipality: "beirut", votes: 28, date: "2026-12-02T12:00:00", position: { lat: 33.8967, lng: 35.5188 }, priority: "medium",
    title: "Overflowing bins near the market",
    description: "Waste has accumulated around the collection point. A pickup and a cleanup of the surrounding area would make a big difference.",
    location: "Armenia Street, Mar Mikhael",
    translations: { ar: { title: "حاويات نفايات ممتلئة قرب السوق", description: "تراكمت النفايات حول نقطة التجميع. رفع النفايات وتنظيف المنطقة المحيطة سيُحدثان فرقًا كبيرًا.", location: "شارع الأرمن، مار مخايل" } },
    updates: [{ at: "2026-12-02T12:00:00", message: { kind: "awaitingReview" } }],
  },
  {
    id: "BL-1046", category: "lighting", status: "inProgress", municipality: "beirut", votes: 35, date: "2026-12-01T17:00:00", position: { lat: 33.8952, lng: 35.5148 }, priority: "high", team: "electrical",
    title: "Let’s bring light back to this street",
    description: "Three streetlights are out along this residential street. The area becomes very dark after sunset.",
    location: "Gouraud Street, Gemmayzeh",
    translations: { ar: { title: "لنُعِد النور إلى هذا الشارع", description: "ثلاثة أعمدة إنارة مطفأة على امتداد هذا الشارع السكني. تصبح المنطقة شديدة الظلام بعد الغروب.", location: "شارع غورو، الجميزة" } },
    updates: [{ at: "2026-12-01T17:00:00", message: { kind: "reviewed" } }, { at: "2026-12-02T14:00:00", message: { kind: "electricalChecking" } }],
  },
  {
    id: "BL-1045", category: "spaces", status: "resolved", municipality: "beirut", votes: 56, date: "2026-11-28T10:00:00", position: { lat: 33.8986, lng: 35.4895 }, priority: "low", team: "publicWorks",
    title: "A cleaner, greener neighborhood corner",
    description: "The public garden entrance has been cleared and the damaged bench repaired. Thank you to everyone who supported this report.",
    location: "Sanayeh Garden, Sanayeh",
    translations: { ar: { title: "زاوية أنظف وأكثر خضرة في الحي", description: "تم تنظيف مدخل الحديقة العامة وإصلاح المقعد المتضرر. شكرًا لكل من دعم هذا البلاغ.", location: "حديقة الصنائع، الصنائع" } },
    updates: [{ at: "2026-11-28T10:00:00", message: { kind: "received" } }, { at: "2026-12-02T11:00:00", message: { kind: "cleanupDone" } }],
  },
  {
    id: "BL-1044", category: "water", status: "reported", municipality: "beirut", votes: 19, date: "2026-12-01T08:00:00", position: { lat: 33.9, lng: 35.4808 }, priority: "medium",
    title: "Water collecting beside the crossing",
    description: "A blocked drain is causing water to collect at the pedestrian crossing after rainfall.",
    location: "Bliss Street, Ras Beirut",
    translations: { ar: { title: "مياه تتجمع بجانب معبر المشاة", description: "مصرف مسدود يتسبب بتجمّع المياه عند معبر المشاة بعد هطول الأمطار.", location: "شارع بلس، رأس بيروت" } },
    updates: [{ at: "2026-12-01T08:00:00", message: { kind: "awaitingReview" } }],
  },
  {
    id: "BL-1043", category: "violations", status: "reported", municipality: "beirut", votes: 12, date: "2026-11-30T14:00:00", position: { lat: 33.889, lng: 35.5165 }, priority: "medium",
    title: "Keep the pedestrian path accessible",
    description: "Construction materials are blocking the pedestrian path. People have to step into the road to pass.",
    location: "Monot Street, Achrafieh",
    translations: { ar: { title: "حافظوا على ممر المشاة سالكًا", description: "مواد البناء تسدّ ممر المشاة، فيضطر الناس إلى النزول إلى الطريق للعبور.", location: "شارع مونو، الأشرفية" } },
    updates: [{ at: "2026-11-30T14:00:00", message: { kind: "awaitingReview" } }],
  },
  {
    id: "BL-1042", category: "roads", status: "reported", municipality: "byblos", votes: 24, date: "2026-12-01T10:00:00", position: { lat: 34.1232, lng: 35.6519 }, priority: "medium",
    title: "Paving needs repair near the old souk",
    description: "Loose paving stones are creating a trip hazard at the entrance to the souk.",
    location: "Old Souk entrance, Byblos",
    translations: { ar: { title: "الرصف يحتاج إلى إصلاح قرب السوق القديم", description: "حجارة الرصف المتحركة تشكّل خطر تعثّر عند مدخل السوق.", location: "مدخل السوق القديم، جبيل" } },
    updates: [{ at: "2026-12-01T10:00:00", message: { kind: "awaitingReview" } }],
  },
];
