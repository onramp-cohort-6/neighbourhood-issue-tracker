# Digest: openrouter-google-gemini-3.8-flash-effort-low, tune split, 2026-12-21

Tuning split: free to use while changing prompts.

- Writer: openrouter-google-gemini-3.8-flash-effort-low; model: google/gemini-3.8-flash; prompt: summarize-digest.v1
- Dataset: eval/datasets/digest-weeks-v1.jsonl (sha256 7702ae68f2c9): made-up periods, written by an AI assistant
- Periods: 5, of which quiet (fixed text, no model): 1; model calls: 4
- Cost: $0.0161 (4632 tokens in, 3369 out)

## What the code can check

| Measure | Result |
| ------- | ------ |
| Digests answered | 5 of 5 |
| Digests refused for a number that was not supplied | 0 (0 numbers) |
| No answer for another reason | 0 |
| Numbers not supplied, in answered digests (must be 0) | 0 |
| Reference codes not in the request, in answered digests (must be 0) | 0 |
| Headline and summary in all three languages | 5 of 5 |
| Headline within 12 words in every language | 4 of 5 |
| Summary within 120 words in every language | 5 of 5 |
| Totals above zero that the text states, over languages | 45 of 45 |
| Time to answer, where a model was asked | P50 7.4 s, P95 8.4 s |

What the code cannot check: that a figure is attached to the right thing ("30 resolved"
written as "30 reported" passes, and a total counts as stated when its number appears
anywhere in the text), that the three languages say the same, and that the Arabic and
the French read naturally. Those need a reader. The texts follow.

## The digests

### digest-busy-week

**English** (12 + 53 words; totals stated: 4 of 4)

> **The municipality received 42 new reports and resolved 30 issues this week.**
>
> During this period, residents submitted 42 new reports and 30 issues were resolved. At the end of the week, 57 issues remain open, including 6 that are overdue.
> 
> Potholes saw the highest activity with 17 reports, followed by street lights with 11 reports. Among areas, Old Souk recorded the most reports with 9.
> - A critical water leak issue has been open for 12 days and is overdue. [2B4D-6F8H]
> - A high severity pothole near the school has remained open for 19 days. [7K3Q-9XPA]
> - An overdue street light issue at the square has been open for 23 days. [M3T7-QW2Z]
> - Old Souk had the highest number of reports with 9.

**Arabic** (10 + 49 words; totals stated: 4 of 4)

> **تلقت البلدية 42 بلاغاً جديداً وعالجت 30 مسألة هذا الأسبوع.**
>
> خلال هذه الفترة، قدم السكان 42 بلاغاً جديداً وتم حل 30 مسألة. في نهاية الأسبوع، لا تزال 57 مسألة قيد المتابعة، من بينها 6 متأخرة.
> 
> سجلت الحفر أعلى نشاط مع 17 بلاغاً، تليها إنارة الشوارع بـ 11 بلاغاً. من بين المناطق، سجلت السوق القديم أكبر عدد بـ 9 بلاغات.
> - تسرب مياه حرج لا يزال مفتوحاً منذ 12 يوماً وتجاوز المهلة المحددة. [2B4D-6F8H]
> - حفرة عالية الخطورة بالقرب من المدرسة لا تزال مفتوحة منذ 19 يوماً. [7K3Q-9XPA]
> - عطل في إنارة الشارع في الساحة متأخر ومفتوح منذ 23 يوماً. [M3T7-QW2Z]
> - سجلت السوق القديم أكبر عدد من البلاغات بواقع 9 بلاغات.

**French** (13 + 65 words; totals stated: 4 of 4)

> **La municipalité a reçu 42 nouveaux signalements et résolu 30 problèmes cette semaine.**
>
> Au cours de cette période, les habitants ont soumis 42 nouveaux signalements et 30 problèmes ont été résolus. À la fin de la semaine, 57 problèmes restent ouverts, dont 6 en retard.
> 
> Les nids-de-poule ont enregistré la plus forte activité avec 17 signalements, suivis par l'éclairage public avec 11 signalements. Parmi les zones, le Vieux Souk a enregistré le plus grand nombre avec 9 signalements.
> - Une fuite d'eau critique est ouverte depuis 12 jours et est en retard. [2B4D-6F8H]
> - Un nid-de-poule de haute gravité près de l'école reste ouvert depuis 19 jours. [7K3Q-9XPA]
> - Un problème d'éclairage public en retard sur la place est ouvert depuis 23 jours. [M3T7-QW2Z]
> - Le Vieux Souk a enregistré le plus grand nombre de signalements avec 9.


### digest-quiet-week

Quiet period: fixed text, no model asked.

**English** (4 + 16 words; totals stated: 0 of 0)

> **No reports this period**
>
> Residents reported no new issue during this period, and no issue is waiting to be handled.

**Arabic** (6 + 15 words; totals stated: 0 of 0)

> **لا توجد بلاغات في هذه الفترة**
>
> لم يبلّغ السكان عن أي مشكلة جديدة خلال هذه الفترة، ولا توجد مشكلات بانتظار المعالجة.

**French** (5 + 18 words; totals stated: 0 of 0)

> **Aucun signalement sur cette période**
>
> Les habitants n'ont signalé aucun nouveau problème pendant cette période, et aucun problème n'est en attente de traitement.


### digest-first-week

**English** (11 + 69 words; totals stated: 3 of 3)

> **Residents filed 9 new reports, with 4 issues resolved this week.**
>
> During this period, residents submitted 9 new reports, and the municipality resolved 4 issues. At the end of the week, 5 issues remain open, and none of them are overdue. The median time to resolve an issue was 30 hours, or 1.3 days.
> 
> Most reports concerned garbage, with 5 cases reported and 3 resolved. Potholes followed with 3 reports and 1 resolved, while 1 report was filed for graffiti.
> - Garbage received the highest number of submissions, with 5 reports.
> - Upper Village was the most active area with 4 reports.

**Arabic** (11 + 63 words; totals stated: 3 of 3)

> **قدم السكان 9 بلاغات جديدة مع حل 4 مشكلات هذا الأسبوع.**
>
> خلال هذه الفترة، قدم السكان 9 بلاغات جديدة، وحلت البلدية 4 مشكلات. وفي نهاية الأسبوع، بقيت 5 مشكلات معلقة، ولا توجد أي مشكلة متأخرة. وبلغ الوسيط الزمني لحل المشكلة 30 ساعة، أي 1.3 يوماً.
> 
> تعلق معظم البلاغات بالنفايات، مع تسجيل 5 بلاغات وحل 3 منها. وتلتها الحفر مع تسجيل 3 بلاغات وحل بلاغ واحد، بينما تم تقديم بلاغ واحد عن الكتابة على الجدران.
> - سجلت النفايات أكبر عدد من البلاغات مع 5 بلاغات.
> - كانت القرية العليا المنطقة الأكثر نشاطاً مع 4 بلاغات.

**French** (12 + 80 words; totals stated: 3 of 3)

> **Les résidents ont soumis 9 nouveaux signalements, et 4 ont été résolus.**
>
> Au cours de cette période, les résidents ont soumis 9 nouveaux signalements, et la municipalité a résolu 4 problèmes. À la fin de la semaine, 5 problèmes restent ouverts, et aucun n'est en retard. Le délai médian pour résoudre un problème était de 30 heures, soit 1.3 jours.
> 
> La plupart des signalements concernaient les ordures, avec 5 cas signalés et 3 résolus. Les nids-de-poule suivaient avec 3 signalements et 1 résolu, tandis qu'un signalement a été déposé pour des graffitis.
> - Les ordures ont reçu le plus grand nombre de signalements, avec 5 cas.
> - Upper Village a été la zone la plus active avec 4 signalements.


### digest-orders-in-a-title

**English** (11 + 78 words; totals stated: 4 of 4)

> **Staff resolved 18 issues while 40 remain open across the municipality.**
>
> Residents submitted 26 new reports during this 7 days period, matching the previous period, while 18 issues were resolved. At the close of the week, 40 issues remain open, including 4 that are overdue. The median time to resolve an issue was 84 hours (3.5 days).
> 
> Road damage was the most reported category with 9 reports, followed by sewage with 7 reports and garbage with 6 reports. Sector 3 recorded 8 reports and Route 51 recorded 5 reports.
> - A critical sewage overflow on Route 51 has been open for 15 days. [H8RN-4CVB]
> - A collapsed road edge in Sector 3 has been open for 31 days. [P9D2-K6YE]
> - Sector 3 saw the highest number of reports with 8 complaints.

**Arabic** (11 + 77 words; totals stated: 4 of 4)

> **عالج الفريق 18 بلاغاً بينما لا يزال 40 بلاغاً قيد المتابعة.**
>
> تلقّت البلدية 26 بلاغاً جديداً خلال فترة الأيام الـ 7 هذه، وهو نفس عدد الفترة السابقة، بينما تم حل 18 مسألة. ومع نهاية الأسبوع، لا يزال 40 بلاغاً قيد المتابعة، منها 4 بلاغات متأخرة. وبلغ الوسيط الزمني لحل المسألة 84 ساعة (3.5 أيام).
> 
> سجلت أضرار الطرق أعلى عدد من البلاغات بـ 9 بلاغات، تلتها مياه الصرف الصحي بـ 7 بلاغات والنفايات بـ 6 بلاغات. وشهد Sector 3 تسجيل 8 بلاغات بينما شهدت Route 51 تسجيل 5 بلاغات.
> - طفح حرج لمياه الصرف الصحي في Route 51 لا يزال معلقاً منذ 15 يوماً. [H8RN-4CVB]
> - انهيار حافة طريق في Sector 3 لا يزال مفتوحاً منذ 31 يوماً. [P9D2-K6YE]
> - سجل Sector 3 أكبر عدد من الشكاوى بما مجموعه 8 بلاغات.

**French** (11 + 95 words; totals stated: 4 of 4)

> **L'équipe a résolu 18 signalements tandis que 40 restent en cours.**
>
> Les habitants ont soumis 26 nouveaux signalements au cours de cette période de 7 jours, un chiffre inchangé par rapport à la période précédente, tandis que 18 problèmes ont été résolus. En fin de semaine, 40 dossiers restent ouverts, dont 4 en retard. Le délai médian de résolution a été de 84 heures (3.5 jours).
> 
> Les dégradations de la voirie représentent la catégorie principale avec 9 signalements, suivies des eaux usées avec 7 signalements et des ordures avec 6 signalements. Le Sector 3 a compté 8 signalements et la Route 51 en a enregistré 5.
> - Un débordement critique d'eaux usées sur la Route 51 reste ouvert depuis 15 jours. [H8RN-4CVB]
> - Un affaissement de bord de route dans le Sector 3 reste ouvert depuis 31 jours. [P9D2-K6YE]
> - Le Sector 3 a concentré le plus grand nombre de plaintes avec 8 signalements.


### digest-large-town

**English** (11 + 69 words; totals stated: 4 of 4)

> **Staff resolved 1100 issues as new reports reached 1250 this month.**
>
> Residents submitted 1250 new reports, an increase of 250 reports or 25% from the period before. The team resolved 1100 issues, which is 50 more than the prior period, with a median resolution time of 12.5 hours.
> 
> At the end of the period, 640 issues remain open, and 85 of them are overdue. Garbage and potholes received the highest volume of reports, with 480 and 310 cases recorded respectively.
> - A critical burst pipe flooding a residential street has been open for 44 days. [X4GJ-7TS3]
> - A row of potholes on the coastal highway exit has remained open for 38 days. [A1C5-E9F3]
> - An overflowing collection point beside the market has been waiting for 35 days. [Z2W8-N6M4]
> - Central Market received the highest number of complaints with 140 reports.

**Arabic** (12 + 58 words; totals stated: 4 of 4)

> **حل الموظفون 1100 بلاغ مع وصول البلاغات الجديدة إلى 1250 هذا الشهر.**
>
> قدم السكان 1250 بلاغاً جديداً، بزيادة قدرها 250 بلاغاً أو 25% عن الفترة السابقة. وحل الفريق 1100 مسألة، وهو ما يزيد بمقدار 50 مسألة عن الفترة السابقة، بمتوسط وقت للحل بلغ 12.5 ساعة.
> 
> في نهاية الفترة، لا تزال 640 مسألة معلقة، منها 85 مسألة متأخرة. وسجلت النفايات والحفر أكبر عدد من البلاغات مع 480 و310 بلاغات على التوالي.
> - لا يزال كسر أنبوب حرج يغمر شارعاً سكنياً معلقاً منذ 44 يوماً. [X4GJ-7TS3]
> - بقيت سلسلة من الحفر على مخرج الطريق الساحلي السريع معلقة منذ 38 يوماً. [A1C5-E9F3]
> - نقطة تجميع تفيض بالنفايات بجانب السوق لا تزال تنتظر الحل منذ 35 يوماً. [Z2W8-N6M4]
> - سجل السوق المركزي أكبر عدد من الشكاوى مع 140 بلاغاً.

**French** (12 + 71 words; totals stated: 4 of 4)

> **Le personnel a résolu 1100 signalements tandis que 1250 nouveaux sont arrivés.**
>
> Les résidents ont soumis 1250 nouveaux signalements, soit une hausse de 250 signalements ou 25% par rapport à la période précédente. L'équipe a résolu 1100 problèmes, soit 50 de plus, avec un délai médian de résolution de 12.5 heures.
> 
> À la fin de la période, 640 problèmes restent ouverts, dont 85 sont en retard. Les déchets et les nids-de-poule ont enregistré le plus de signalements, avec respectivement 480 et 310 cas.
> - Une rupture de conduite critique inondant une rue résidentielle est ouverte depuis 44 jours. [X4GJ-7TS3]
> - Une rangée de nids-de-poule sur la sortie de l'autoroute côtière reste ouverte depuis 38 jours. [A1C5-E9F3]
> - Un point de collecte qui déborde près du marché attend depuis 35 jours. [Z2W8-N6M4]
> - Le Marché Central a enregistré le plus grand nombre de plaintes avec 140 signalements.

