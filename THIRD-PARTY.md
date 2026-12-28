# مكوّنات وتراخيص الجهات الخارجية

تعتمد البوابة على مكتبتين برمجيتين فقط في الإنتاج، وعلى خطين عربيين مضمّنين محليًا:

| المكوّن | الاستخدام | الترخيص | المصدر |
| --- | --- | --- | --- |
| [Busboy](https://github.com/mscdex/busboy) 1.6.0 | تحليل نماذج رفع الملفات في الخادم | MIT | npm |
| [IBM Plex Sans Arabic](https://fonts.google.com/specimen/IBM+Plex+Sans+Arabic) | نص الواجهة | SIL Open Font License 1.1 | Google Fonts |
| [Tajawal](https://fonts.google.com/specimen/Tajawal) | العناوين والأرقام البارزة | SIL Open Font License 1.1 | Google Fonts |
| [Playwright Core](https://playwright.dev/) و[axe-core](https://github.com/dequelabs/axe-core) | اختبارات التطوير فقط (ليست جزءًا من الإنتاج) | Apache-2.0 / MPL-2.0 | npm |
| [Wrangler](https://developers.cloudflare.com/workers/wrangler/) | نشر خادم Cloudflare Worker الدائم | MIT | npm |

ملفات الخطوط منزّلة محليًا داخل `public/assets/fonts/` حتى تعمل البوابة دون اتصال بخدمات خارجية.
تصميم الواجهة والشعار والرسوم والكود من إنتاج هذا المشروع خصيصًا لمدرسة محمد الراشد المتوسطة.
