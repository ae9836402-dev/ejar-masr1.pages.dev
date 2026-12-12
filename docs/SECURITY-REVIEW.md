# مراجعة أمنية وجودة الكود (ديسمبر 2026)

مراجعة يدوية لكل طبقات المشروع: كل endpoint في `functions/`، قواعد `firestore.rules`، الواجهة `src/`، الـ CI، والأسرار. **لم تُشغَّل الاختبارات** في بيئة المراجعة (بدون `node_modules` وبدون إنترنت)، فشغّلها قبل النشر:

```bash
npm ci && npm run typecheck && npm run lint && npm test && npm run build && npm run test:rules
```

## اللي اتصلّح

| # | الخطورة | المشكلة | الإصلاح |
|---|---|---|---|
| 1 | متوسطة-عالية | `pay-webhook`: callback ناجح موقّع (نفس الحقول بترجع للمتصفح في redirect الدفع) لو اتعاد بعد استرداد الدفعة كان بيرجّعها `paid` ويفتح payout للمالك على فلوس اتردّت | الـ webhook بيتجاهل أي success على دفعة `refunded` ويسجّل security event. اختبار: `pay-webhook.test.ts` |
| 2 | تحصين (مفيش استغلال فعلي لقيته) | مسارات Firestore بتتبني بنص، والـ service account بيتخطى الـ rules، فأي id فيه `..` أو `?` أو `%` لو عدّى validation يحوّل الطلب لمستند تاني | `functions/_lib/fsPath.ts`: حارس مركزي تحت كل `getDocument/listIds/runQuery/commit`. اختبار: `fsPath.test.ts` |
| 3 | متوسطة (تشغيلية) | لوحة الأدمن بتعرض "شغّال" و`0` لو أي طلب فشل (`?? true`)، والأدمن ممكن يدوس على مفتاح بناءً على حالة غلط | كل طلب فاشل بيظهر "تعذّر التحميل"، المفتاح بيتعطّل، وفيه زرار إعادة المحاولة (`AdminHome.tsx`) |
| 4 | منخفضة | `pay-webhook` بيبارس JSON من غير حد حجم قبل فحص الـ HMAC | `readJson(request, 200_000)` |
| 5 | منخفضة | `readJson` كان بيقبل `null`/array/رقم، فأي endpoint بيعمل `body.action` كان بيرجّع 500 | بيرجّع 400. اختبار: `http.test.ts` |
| 6 | منخفضة | `/api/units?after=` برقم ضخم كان بيعمل 500 (`Invalid Date`) | رفض 400. اختبار في `public-api.test.ts` |
| 7 | منخفضة | `/api/health` عام وبيعمل token exchange مع Google في كل طلب | حد 30 طلب / 10 دقايق لكل IP |
| 8 | منخفضة | `verifyIdToken` من غير تحديد الخوارزمية | `algorithms: ['RS256']` |
| 9 | منخفضة | `articles.yml` من غير `permissions:` (بيرث صلاحيات الريبو الافتراضية) | `permissions: {}` |
| 10 | منخفضة | `Rentals.tsx` بيعمل redirect لأي URL راجع من الـ API | بيقبل `https://` فقط |
| 11 | bug | `AdminIds.tsx`: رابط `data:` في تبويب جديد بيتحجب في Chrome، فالأدمن مكانش يقدر يكبّر صورة الهوية | بيتفتح عبر blob URL مؤقت |
| 12 | تنضيف | 3 دوال ميتة، 33 `export` زايد، تكرار في `push.ts`، `announceArticle` كان بيبعت slug عربي من غير ترميز لـ IndexNow | اتشالوا/اتوحّدوا |

## اللي اتفحص وطلع سليم
- **الهوية والصلاحيات:** `requireUser` (JWT بالـ issuer والـ audience + فحص الحظر)، وكل endpoint بيكتب عنده مصادقة (مستخدم/أدمن/cron/HMAC) ما عدا عدّاد المشاهدات `view.ts` وهو محمي بحدود صارمة.
- **`firestore.rules`:** المستخدم مقدرش يكتب `role/verified/banned/plan`، والوحدات بتمنع `featuredUntil/lockedUntil/ownerVerified`، وبيانات الهوية والتواصل والدفع server-only.
- **الدفع:** HMAC بترتيب Paymob الصحيح، مقارنة constant-time، ربط `order.id` الموقّع بالدفعة، تطابق المبلغ والعملة، idempotency، وcommit محروس ضد السباق.
- **XSS:** مفيش `dangerouslySetInnerHTML`/`innerHTML`/`eval` في الواجهة. كل HTML السيرفر بيتهرّب، والـ JSON-LD بيتهرّب منه `< > &`، ومحوّل الـ markdown بيرفض `javascript:` و`data:`.
- **SSRF:** إشعارات الـ push مقيّدة بقائمة hosts (https فقط، من غير port/credentials)، وباقي الـ fetch لـ hosts ثابتة.
- **الأسرار:** مفيش أسرار في الريبو، ومفاتيح الـ AI بتتبعت في headers مش في الـ URL، و`settings/system` (المقروء عامًا) مفيهوش أسرار بتصميمه.
- **الـ CI:** الأسرار بتدخل كـ env variables مش في نص الـ script، ومفيش `pull_request_target`.

## توصيات متبقية (لم تُنفَّذ، ومعاها السبب)
1. **الـ CSP لسه Report-Only** (`securityHeaders.ts`): مش بيمنع حاجة فعليًا. حوّله لـ enforcing بعد ما تتأكد إن تقارير المتصفح نضيفة (الصفحات الرئيسية، الخريطة، تسجيل Google). مقدرتش أختبره في متصفح فسبته.
2. **`refund-record`**: بيقبل رد جزئي لكنه بيلغي الـ payout بالكامل. لو الرد الجزئي حالة حقيقية، لازم قرار منتج عن الباقي.
3. **`hiddenByLimit`**: المالك يقدر يرجّع إعلان اتخفّى بسبب حد الباقة لحد ما الـ sweep اليومي يخفيه تاني. مش خطير، لكن ممكن تضيفه لقائمة الحقول الممنوعة في قاعدة `units.update`.
4. **الـ rate limit** (`edgeLimit.ts`) مبني على Cache API لكل data center ويفتح عند الخطأ (fail-open). كويس كطبقة أولى، مش حد صارم.
5. **App Check enforcement** في Firebase Console بعد ما تتأكد إن الـ Metrics بتعرض زياراتك كـ verified.
6. **تقسيم المكوّنات الطويلة** (`HomeRoyal`, `UnitForm`, `UnitDetail`...) وقرار هل `HomeClassic`/`HomeRoyal` الاتنين لازم يفضلوا: ما اتلمستش لأنها تحتاج اختبارات تشتغل.
