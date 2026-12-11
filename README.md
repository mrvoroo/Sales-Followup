# Sales Followup · ماجنيفاي

مركز المبيعات (`sites/sales`) وصفحة الحجز (`sites/booking`)، والاتنين بيكلموا سكريبت الـ CRM (Google Apps Script) اللي على شيت ماجنيفاي.

- `sites/sales`: متابعة الليدز، الرسايل، المكالمة، الاعتراضات، الأرقام، تنزيل إكسيل. الدخول بكود الـ CRM (للأدمن بس).
- `sites/booking`: حجز مكالمة 20 دقيقة في اليومين الجايين بس.
- `backend`: ملفات السكريبت (`Followup.gs` و`FollowupContent.gs` جداد، و`Code.gs` و`Api.gs` بالتعديلات).
- `sales-kit/content.json`: كل الرسايل والردود وخطوات المكالمة. بعد أي تعديل: `node sales-kit/build.mjs`.

خطوات التركيب كاملة في [SETUP.md](SETUP.md).
