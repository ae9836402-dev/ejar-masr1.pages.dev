# مراقبة موقع إيجار (Prometheus + Grafana + Loki + Alloy + Alertmanager)

ستاك Docker Compose جاهز للإنتاج، **متصمم على معمارية الموقع الفعلية**: Cloudflare Pages + Functions (serverless) + Firestore. مفيش سيرفر تطبيق ولا JVM ولا MySQL، فبدل ما نراقب حاجات مش موجودة، الستاك بيراقب الموقع **من بره** وبيجمّع اللوج الحقيقي بتاعه.

## إيه اللي بيتراقب فعلاً

| طلبك | اللي اتنفّذ |
|---|---|
| Application | فحص HTTPS للموقع كل 15 ثانية (uptime، latency، شهادة TLS) + `/api/health` كل 60 ثانية مع فحص محتواه + متريكس مشتقة من لوج الـ Functions (طلبات، 5xx، exceptions، تخطي حد CPU/الذاكرة في Cloudflare) |
| Server | CPU / RAM / قرص / load للجهاز اللي شغّال عليه الستاك (`node_exporter`) |
| Docker containers | CPU وذاكرة كل container (`cAdvisor`) + تنبيه لو container وقع أو بيعمل restart |
| MySQL | **مش موجود.** البديل: قراءات/كتابات/حذف Firestore وحدّها اليومي (من Google Cloud Monitoring) |
| JVM | **مش موجود.** البديل: `outcome=exceededCpu\|exceededMemory` و5xx والـ exceptions من الـ Functions |
| Scrape كل 15 ثانية | الافتراضي لكل حاجة. استثناءان مقصودان: `/api/health` كل 60 ثانية (عليه rate limit 30 طلب/10 دقايق/IP)، وFirestore كل دقيقتين (الـ exporter بيكلّم Google API مع كل scrape) |
| Loki + Alloy | لوج الـ Functions، **محفوظ 7 أيام** (`168h` + compactor)، وAlloy **بيخفي** الباسوردات والـ tokens قبل ما توصل Loki |
| Alertmanager | إيميل + رسالة **resolved** + قواعد **inhibition** + route منفصل للـ critical |

```
Cloudflare Pages ──wrangler tail──> log-tail ──(حذف headers/query)──> ملف ──> Alloy ──(إخفاء الأسرار)──> Loki ──┐
                                                                         └── مقاييس ejar_* ───────────────────┤
الموقع <──probes── blackbox ────────────────────────────────────────────────────────────────> Prometheus <────┤
Firestore ──Cloud Monitoring──> stackdriver-exporter ─────────────────────────────────────────> (15s)         │
جهاز المراقبة ──> node-exporter + cAdvisor ──────────────────────────────────────────────────>               │
                                                  Prometheus + Loki ruler ──> Alertmanager ──> إيميل         │
                                                  Grafana (127.0.0.1 فقط) <──────────────────────────────────┘
```

## التشغيل خطوة بخطوة

المتطلبات: جهاز/VPS عليه Docker Engine + Compose v2، وPython 3 (للـ setup والاختبارات).

1. **الإعداد:** `cd monitoring && ./setup.sh`. أول مرة بيعمل `.env` وبيقولك تملاه. اتبع `.env.example` (كل قيمة بتتفحص بدقة).
2. **الأسرار:** حط الملفات التلاتة في `secrets/` زي ما بيشرح `secrets/README.md` (`smtp_password`, `cloudflare_api_token`, `gcp_monitoring_sa.json`). `setup.sh` بيولّد باسورد Grafana.
3. **التحقق:** `./check.sh` بيشغّل الاختبارات ويفحص كل config بالأدوات الرسمية (`promtool`, `amtool`, Loki, Alloy) قبل التشغيل.
4. **التشغيل:** `docker compose up -d --build`
5. **الدخول:** من جهازك: `ssh -L 3000:127.0.0.1:3000 user@server` وبعدين افتح `http://localhost:3000` (المستخدم من `.env`، الباسورد: `cat secrets/grafana_admin_password`).

## الأمان (مبدأ: لا حاجة متاحة للعامة)

- **منفذ واحد فقط** منشور: Grafana على `127.0.0.1`. Prometheus وAlertmanager وLoki وAlloy مفيهمش ports خالص. للـ debugging: `docker-compose.debug.yml` بيفتح Prometheus/Alertmanager على loopback برضو.
- شبكة `backend` **معزولة** (`internal: true`، مفيش إنترنت). بس 5 خدمات على `edge` لأنها لازم تكلّم بره (SMTP، Cloudflare، Google، الـ probes).
- كل container: `cap_drop: ALL`، `no-new-privileges`، root filesystem **read-only**، حد ذاكرة وCPU، وصور **بنسخ ثابتة** (مفيش `latest`). كل الـ bind mounts للقراءة فقط.
- الأسرار **ملفات** (`/run/secrets`) مش environment variables ولا جوه config. بيانات `.env` مش بتتنفّذ كشيل.
- Prometheus من غير `--web.enable-lifecycle` ولا admin API: محدش يقدر يمسح أو يعمل reload من HTTP.
- **اللوج:** `log-tail` بيحذف كل الـ request headers (Authorization/Cookie) وبلوك `cf` والـ query string **قبل** ما أي حاجة تتكتب على القرص. وبعدين Alloy بيخفي أي password/token/JWT/Bearer/Basic/API key/PEM باقي في رسائل اللوج (7 قواعد، متختبرة بـ `tests/test_masking.py` من نفس ملف الـ config الحقيقي).

## التنبيهات

| الشدة | أمثلة |
|---|---|
| critical (إيميل أسرع + تذكير كل ساعة) | `SiteDown` · `ApiHealthDown` · `HttpErrorRateCritical` · `TLSCertExpiryCritical` · `HostDiskCritical` · `PaymentWebhookSignatureBurst` · `MonitoringContainerGone` |
| warning (تذكير كل 4 ساعات) | `SiteSlow` · `HttpErrorRateHigh` · `FunctionsExceptionsHigh` · `FunctionsResourceLimit` · `FirestoreReadsNearQuota` · `AuthRejectedSpike` · `AdminAccessDenied` · `HostHighCpu/Memory` · `AlertmanagerNotificationsFailing` |

**Inhibition:** لو الموقع واقع (`SiteDown`) بيتكتم بطء/5xx/exceptions/API health (إيميل واحد مش عشرة). **تنبيهات TLS مش بتتكتم عمدًا** لأن شهادة منتهية ممكن تكون هي سبب وقوع الموقع. وكل نسخة critical بتكتم الـ warning بتاعتها.
حدود Firestore (`40000` قراءة، `16000` كتابة) مبنية على الخطة المجانية (Spark). لو عندك Blaze عدّلها في `prometheus/rules/firestore.rules.yml`.

## جرّب إن كل حاجة شغّالة

```bash
# 1) تنبيه تجريبي (هيوصلك إيميل، وبعد resolve_timeout = 5 دقايق هيوصلك resolved)
docker compose exec alertmanager amtool alert add TestAlert severity=warning service=ejar \
  --annotation=summary="تنبيه تجريبي" --alertmanager.url=http://127.0.0.1:9093

# 2) الـ masking بيشتغل؟ ضيف سطر لوج وهمي وشوفه في Grafana > Explore > Loki: {app="ejar"}
docker compose exec log-tail sh -c 'echo "{\"outcome\":\"ok\",\"status_class\":\"2xx\",\"has_exception\":\"no\",\"has_error_log\":\"no\",\"security\":\"\",\"ts\":null,\"method\":\"GET\",\"path\":\"/t\",\"status\":200,\"exceptions\":[],\"logs\":[{\"level\":\"log\",\"message\":[\"login password=hunter2secret\"]}]}" >> /logs/functions.ndjson'
# لازم تشوف  password=***MASKED***  ومفيش hunter2secret
```

## التشغيل اليومي

- **تعديل إعداد:** عدّل الملف ثم `./setup.sh` (لو `.env` أو template اتغير) ثم `docker compose kill -s SIGHUP prometheus` أو `docker compose up -d --force-recreate <الخدمة>`.
- **لوحة جديدة:** عدّل `tools/gen_dashboard.py` وشغّله (اللوحات للقراءة فقط من الواجهة عمدًا).
- **تحديث الصور:** غيّر الـ tags في `docker-compose.yml` ثم `./check.sh` ثم `docker compose pull && docker compose up -d`.
- **اختبارات سريعة بدون Docker:** `npm run mon:test` من جذر المشروع.
- **نسخ احتياطي:** الداتا في volumes باسم `ejar-monitoring_*`. المهم فعلاً `grafana-data` (لو غيّرت users) و`alertmanager-data` (silences). متريكس ولوج 15 يوم/7 أيام مش محتاجة backup.

## حدود لازم تعرفها

- **لوج الـ Functions مش متخزن عند Cloudflare** (Pages logs بتتبث live بس)، فأي فترة الـ `log-tail` فيها واقف = لوج ضايع. وفيه حد 10 clients على نفس الـ deployment (الـ tail بياخد واحد، والـ dashboard بياخد غيره). الـ session بيتجدد كل 30 دقيقة (عشان ياخد آخر deployment) وده بيسبب فجوة ثواني.
- الخطة المجانية: ممكن Cloudflare يعمل sampling للـ tail تحت ضغط عالي، فأرقام الطلبات من اللوج **تقريبية تحت الحمل العالي**. الـ uptime والـ latency من الـ probes دقيقة.
- لو الجهاز اللي شغّال عليه الستاك وقع، المراقبة كلها بتقع (وماحدش هيعرف). الحل خارج الستاك: خدمة heartbeat خارجية بتستقبل تنبيه `Watchdog`.
- الـ Firestore dashboard مبني على أسماء متريكس الـ stackdriver exporter. أول مرة افتح `stackdriver_firestore_*` في Prometheus وتأكد إنها ظاهرة (محتاج 5-10 دقايق بعد أول تشغيل).

## حل المشاكل

| العرض | السبب المحتمل |
|---|---|
| `log-tail` بيعيد التشغيل | `docker compose logs log-tail`: 403 = ناقص صلاحية في الـ token؛ مشروع غلط = `CF_PAGES_PROJECT` |
| مفيش لوج في Grafana | `docker compose exec log-tail ls -l /logs`: الملف فاضي = الـ tail مش بيستقبل (مفيش traffic على الـ Functions؟) |
| `FirestoreMetricsUnavailable` | الـ service account ناقصه `Monitoring Viewer` أو `GCP_PROJECT_ID` غلط |
| الإيميلات مش بتوصل | `docker compose logs alertmanager`: غالبًا `SMTP_PORT`/`SMTP_USER`/الـ API key |
| `cAdvisor` مفيهوش containers | على بعض الأنظمة محتاج `privileged: true` (قرار أمني: اتركه إلا لو ضروري) |
