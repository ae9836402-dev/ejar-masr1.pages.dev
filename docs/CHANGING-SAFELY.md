# تعديل الموقع من غير ما حاجة تتكسر

**قبل أي رفع:** `npm run check` (فحص الأنواع + lint + كل الاختبارات + البناء + ميزانية الحجم + ثغرات الاعتماديات). لو خرج أخضر، اطمّن. لو فشل، الرسالة بتقول أنهي ملف وإيه المطلوب.

## الحراس الآلية (بتفشل الـ CI لو حد غلط، بدل ما الغلطة توصل للموقع)

| لو عملت كده... | هيفشل إيه | ليه |
|---|---|---|
| ضفت ملف في `functions/api` | `endpoint-inventory.test.ts` | لازم تحدد حمايته (عام / مسجّل دخول / أدمن / مجدول). مستحيل ينزل endpoint مفتوح بالغلط. |
| endpoint بيبعت إشعار ومستخدم `commit` عادي | نفس الاختبار | الرد هيستنى خدمات الـ push (بطيء). استخدم `backgroundCommits(ctx)`. |
| ضفت حقل في نموذج الإعلان (`UnitForm`) من غير `unitFields()` في `firestore.rules` | `rules-unitform.test.ts` | القواعد هترفض نشر أي إعلان في الإنتاج. |
| استوردت ملف خادم (قاعدة بيانات/مفاتيح) جوه `src/` أو مكتبة React جوه `functions/` | `boundaries.test.ts` | الأول بيسرّب كود الخادم لكل زائر، والتاني بيكسر الـ Worker. |
| استوردت من `firebase/firestore` مباشرة | ESLint | استخدم `src/lib/firestore.ts` (النسخة الصغيرة). غير كده الحجم يرجع كبير وبيتكسر `instanceof Timestamp`. |
| ضفت مكتبة ثقيلة أو زوّدت التحميل الأول | `npm run budget` | الحد 200 KB (gzip) للتحميل الأول. لو الزيادة مقصودة، غيّر الرقم في `scripts/bundle-budget.mjs` واكتب السبب. |
| كبّرت `public/og-default.png` عن 300 KB | `seo.test.ts` | واتساب بيتجاهل صورة المعاينة الأكبر من كده. |

## خطوات لكل نوع تعديل
- **حقل جديد في الإعلان:** `UnitForm.tsx` (الحقل) ← `src/lib/types.ts` + `mapUnit` في `src/lib/units.ts` ← `unitFields()` في `firestore.rules` ← اختبار القواعد. الاختبار الآلي بيتأكد إن النموذج والقواعد متطابقين.
- **endpoint جديد:** ملف في `functions/api` ← `requireUser(request, env)` (أو `{ admin: true }`) ← صنّفه في `endpoint-inventory.test.ts` ← اختبار بـ `harness.ts` (شوف `reveal.test.ts` كمثال).
- **إشعار جديد:** `notifyWrite(...)` + `const { commit, commitGuarded } = backgroundCommits(ctx)` في بداية الـ handler.
- **مجموعة (collection) جديدة في Firestore:** قواعد (الافتراضي رفض) + اختبار قواعد + فهرس لو الاستعلام مركّب (استعلام بفلتر عدم-تساوي أو فلترين + ترتيب): ضيفه في `scripts/gen-indexes.mjs` وشغّل `node scripts/gen-indexes.mjs` وانشر `firestore.indexes.json`. (فلاتر التساوي بس، أو ترتيب على حقل واحد، مش بتحتاج فهرس.)
- **متغير بيئة جديد (للخادم):** `functions/_lib/env.ts` + `functions/_lib/adminHealth.ts` (عشان يظهر في لوحة الأدمن) + اذكره في README.
- **صفحة جديدة:** `lazy(() => import(...))` في `App.tsx` (مش import عادي، عشان ما تكبّرش التحميل الأول).

## ثوابت السرعة (ما تكسرهاش)
- قراءات عامة (إعلانات/إعدادات) بتروح لـ `/api/*` المخزّن على الـ edge، مش Firestore مباشرة.
- لو endpoint محتاج قراءات مستقلة، اعملها `Promise.all` (شوف `reveal.ts` و`pay-create.ts`).
- أي شغل مش لازم يخلّص قبل الرد (إشعارات الموبايل) يتبعت بعد الرد بـ `waitUntil`.
- طلبات "مش موجود" لازم يكون عليها حد لكل IP (`overLimit`)، وإلا أي حد يستنزف حصة قاعدة البيانات (شوف `blog/[slug].ts`).
