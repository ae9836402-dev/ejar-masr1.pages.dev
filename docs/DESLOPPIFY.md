# فحص جودة الكود بـ desloppify

الأداة: https://github.com/peteromallet/desloppify (رخصة MIT، متاحة مجانًا للأفراد). بتجمع بين فحص آلي (كود ميت، تكرار، تعقيد) ومراجعة بالـ LLM (تسمية، abstractions، حدود الموديولات)، وبتدّيك Score من 100 وخطة إصلاح بالأولوية.

## التركيب (مرة واحدة)
```bash
npm run slop:setup
```
السكربت (`scripts/desloppify-setup.sh`) بيعمل: تثبيت الأداة → استبعاد الفولدرات المولّدة → تركيب skill بتاع Claude → أول scan. محتاج Python 3.11+ وإنترنت.

لو عايز الـ skill متاح لكل مشاريعك على الجهاز: `desloppify setup` (بينسخ الـ skills لـ `~/.claude/`).

## الاستخدام اليومي
```bash
npm run slop:scan     # فحص كامل
npm run slop:next     # أهم حاجة تتصلّح دلوقتي
npm run slop:status   # الـ Score الحالي
```
مع Claude Code: افتح الريبو واكتب: «شغّل desloppify وطبّق الـ loop الموجود في CLAUDE.md». كل دورة: `next` ← صلّح ← resolve ← `next`.

## الـ CI
الملف `.github/workflows/desloppify.yml` بيفحص المشروع كله (مش الـ diff بس) على كل push وPR، ويرفع `desloppify-status.json` كـ artifact.
حاليًا الـ scan **استشاري** (`continue-on-error`) لأنه لسه مفيش baseline. بعد ما توصل لـ Score مقبول: امسح السطر ده فيفشل الـ build عند أي تراجع، وثبّت نسخة الأداة (`desloppify[full]==X.Y.Z`).

## استبعادات محتاجة قرارك (متعملتش تلقائيًا)
- `src/data/locations.json` — مولّد من `npm run gen:data`، غالبًا يتستبعد.
- `public/` — أصول (صور webp/png) مش كود.
- `functions/_tests/` و`e2e/` — الأفضل يفضلوا متفحوصين عشان فجوات الاختبارات.
استبعد بـ `desloppify exclude <path>`.

## ملاحظات
- فولدر `.desloppify/` فيه state محلي ومتضاف لـ `.gitignore`، متعملوش commit.
- الأداة بتقاوم "الغش": `wontfix` بيوسّع الفجوة بين الـ Score العادي والـ strict، فمتستخدموش لرفع الرقم.
- لو `desloppify update-skill claude` عدّل/أضاف ملف زي `CLAUDE.md`، راجع الـ diff وادمجه مع القسم الموجود.
