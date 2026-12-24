/*!
 * Chambelli product page and checkout-return page.
 *
 * Served with product.html at /{us|ca|uk|de|mx|au}/p/{slug}?site={site-slug} (every carousel card
 * links here) and /{us|ca|uk|de|mx|au|my|id}/checkout/return (where PayPal sends the shopper back
 * after paying). Mexico (MX) and Australia (AU): docs/MX-AU.md. Malaysia (MY) and Indonesia (ID):
 * docs/MY-ID.md (card only: PayPal doesn't take MYR or IDR from a non-local account). Saudi Arabia
 * (SA) and the UAE (AE): docs/SA-AE.md (Zambeel; cash on delivery, mobile number required).
 * Pakistan (PK): docs/PK.md (Zambeel, same as the Gulf; Urdu lines beside the key English ones).
 * Brazil (BR): docs/BR.md (CJ China warehouse, card only, CPF required for customs).
 */
(() => {
  const cfgEl = document.getElementById("chambelli-config");
  if (!cfgEl) return;
  const api = (cfgEl.dataset.api || "").replace(/\/$/, "");
  const market = cfgEl.dataset.market || "US";
  const app = document.getElementById("app");
  const notice = document.getElementById("mode-notice");
  const cartCount = document.getElementById("cart-count");
  const params = new URLSearchParams(location.search);
  const siteParam = params.get("site") || "";

  /**
   * Language (Dec 2026): Saudi Arabia and the UAE read this page in Arabic or English (Arabic first),
   * Pakistan in English or Urdu. The shopper's choice comes from chambelli.com's language menu
   * (localStorage "chambelli-lang", same rule as chambelli.com common.js CH.preferredLang). Arabic and
   * Urdu pages are right-to-left. Every other market stays English. Help: docs/ARABIC-URDU.md
   */
  const SHOP_LANGS = { SA: ["ar", "en"], AE: ["ar", "en"], PK: ["en", "ur"] }[market] || ["en"];
  const LANG = (() => {
    let chosen = null;
    try {
      chosen = localStorage.getItem("chambelli-lang");
    } catch {
      /* storage blocked */
    }
    return SHOP_LANGS.includes(chosen) ? chosen : SHOP_LANGS[0];
  })();
  /** Prices and dates keep Western digits in Arabic and Urdu, as on chambelli.com. */
  const LOCALE = { ar: "ar-SA-u-nu-latn", ur: "ur-PK-u-nu-latn" }[LANG];
  const I18N_ON = LANG !== "en";
  if (LANG !== "en") {
    document.documentElement.lang = LANG;
    document.documentElement.dir = "rtl";
  }
  /** Arabic and Urdu wording, keyed by the English text; {name} parts are filled in by tr(). */
  const I18N = {
    ar: {
      "Loading…": "جارٍ التحميل…",
      "Secure checkout": "دفع آمن",
      "Chambelli Saudi Arabia": "تشامبيلي السعودية",
      "Chambelli UAE": "تشامبيلي الإمارات",
      "Chambelli Pakistan": "تشامبيلي باكستان",
      "Saudi Arabia": "السعودية",
      "the UAE": "الإمارات",
      Pakistan: "باكستان",
      "District (optional)": "الحي (اختياري)",
      "Postal code (optional)": "الرمز البريدي (اختياري)",
      Emirate: "الإمارة",
      "Postal code": "الرمز البريدي",
      Province: "المقاطعة",
      VAT: "ضريبة القيمة المضافة",
      Included: "مشمولة",
      "{a} to {b}": "من {a} إلى {b}",
      "in {a} to {b} business days": "خلال {a} إلى {b} أيام عمل",
      "Something went wrong. Please try again, or email agents@getservices.ai.":
        "حدث خطأ. حاول مرة أخرى، أو راسلنا على agents@getservices.ai.",
      "<strong>Test mode:</strong> no real money is charged and no order ships.":
        "<strong>وضع التجربة:</strong> لا تُدفع أموال حقيقية ولا يُشحن أي طلب.",
      "<strong>Checkout opens soon.</strong> You can browse and add to your cart, but ordering isn't switched on yet. Questions: {mail}.":
        "<strong>إتمام الطلب يفتح قريبًا.</strong> يمكنك التصفح والإضافة إلى السلة، لكن الطلب غير مفعّل بعد. أسئلة: {mail}.",
      "Back to {t}": "العودة إلى {t}",
      "the product": "المنتج",
      "Payment cancelled": "تم إلغاء الدفع",
      "You have not been charged and your cart is saved. You can try checkout again whenever you are ready.":
        "لم يُخصم منك أي مبلغ وسلتك محفوظة. يمكنك إتمام الطلب مرة أخرى متى شئت.",
      "Confirming your payment…": "جارٍ تأكيد الدفع…",
      "Please keep this page open.": "يرجى إبقاء هذه الصفحة مفتوحة.",
      "Thank you, your order is placed!": "شكرًا لك، تم تقديم طلبك!",
      "Order {ref} is confirmed. We will email you a tracking number once it ships.":
        "الطلب {ref} مؤكد. سنرسل لك رقم التتبع بالبريد عند شحنه.",
      "Payment processing": "الدفع قيد المعالجة",
      "Your bank is still confirming the payment. We will email you as soon as it clears. Order: {ref}":
        "لا يزال البنك يؤكد الدفع. سنراسلك فور اكتماله. الطلب: {ref}",
      "The payment did not go through": "لم تتم عملية الدفع",
      "You have not been charged. Your cart is saved, so you can try again with another card or PayPal.":
        "لم يُخصم منك أي مبلغ. سلتك محفوظة، ويمكنك المحاولة ببطاقة أخرى.",
      "We couldn't confirm the payment": "تعذّر تأكيد الدفع",
      "If you were charged, email {mail} and we will sort it out.":
        "إذا خُصم منك مبلغ، راسلنا على {mail} وسنحل الأمر.",
      "Product not found": "المنتج غير موجود",
      "This product is no longer available. Browse more finds on the site you came from.":
        "هذا المنتج لم يعد متوفرًا. تصفح منتجات أخرى في المتجر الذي جئت منه.",
      "Size chart": "جدول المقاسات",
      Size: "المقاس",
      Colour: "اللون",
      Style: "النوع",
      Option: "الخيار",
      "Size / option": "المقاس / الخيار",
      " (sold out)": " (نفد)",
      " (not available)": " (غير متوفر)",
      "Garment measurements from the maker, in inches (cm below). If you are between sizes, choose the larger one. Questions? Email {mail}.":
        "مقاسات القطعة من الصانع بالبوصة (والسنتيمتر تحتها). إذا كنت بين مقاسين فاختر الأكبر. أسئلة؟ راسلنا على {mail}.",
      "Price in {c}, delivery included.": "السعر بـ {c}، التوصيل مشمول.",
      "{w} warehouse. One size / style.": "مستودع {w}. مقاس / نوع واحد.",
      "Choose your {what}. Sold-out options can't be picked.":
        "اختر {what}. لا يمكن اختيار الخيارات النافدة.",
      " and ": " و",
      "size or option": "المقاس أو الخيار",
      Quantity: "الكمية",
      "Up to 20 per item.": "حتى 20 قطعة من كل منتج.",
      "Buy now": "اشترِ الآن",
      "Add to cart": "أضف إلى السلة",
      "Sold out": "نفدت الكمية",
      Checkout: "إتمام الطلب",
      "Delivery in {a} to {b} days, included in the price":
        "التوصيل خلال {a} إلى {b} أيام، مشمول في السعر",
      "Pay cash on delivery, no account needed": "ادفع نقدًا عند الاستلام، دون حاجة إلى حساب",
      "Pay cash on delivery or by card, no account needed":
        "ادفع نقدًا عند الاستلام أو بالبطاقة، دون حاجة إلى حساب",
      "Pay by card, no account needed": "ادفع بالبطاقة، دون حاجة إلى حساب",
      "We call you to confirm before it ships": "نتصل بك لتأكيد الطلب قبل شحنه",
      "<strong>Online ordering isn't open yet</strong>, so you can't be charged. To order this item now, email {mail} and we will help you.":
        "<strong>الطلب عبر الإنترنت غير متاح بعد</strong>، فلن يُخصم منك شيء. لطلب هذا المنتج الآن راسلنا على {mail} وسنساعدك.",
      "Three quick steps. Fields marked * are required. Your order summary stays on screen, so you can change it before you pay.":
        "ثلاث خطوات سريعة. الحقول المعلّمة بـ * مطلوبة. ملخص طلبك يبقى ظاهرًا لتعدّله قبل الدفع.",
      "Checkout steps": "خطوات إتمام الطلب",
      Delivery: "التوصيل",
      Payment: "الدفع",
      "Place order": "تقديم الطلب",
      "1. Delivery": "1. التوصيل",
      "2. Payment": "2. الدفع",
      "3. Place order": "3. تقديم الطلب",
      Edit: "تعديل",
      Email: "البريد الإلكتروني",
      "Full name": "الاسم الكامل",
      "Address line 1": "العنوان (السطر 1)",
      "Address line 2": "العنوان (السطر 2)",
      City: "المدينة",
      "Mobile number": "رقم الجوال",
      "For your receipt and tracking number.": "لإرسال الإيصال ورقم التتبع.",
      "Apartment, suite or unit (optional).": "الشقة أو المكتب أو الوحدة (اختياري).",
      "Our courier calls this number to confirm your order and the delivery time. For example {eg}.":
        "يتصل المندوب بهذا الرقم لتأكيد طلبك وموعد التوصيل. مثال: {eg}.",
      "We deliver within {m} only.": "نوصّل داخل {m} فقط.",
      "Continue to payment": "متابعة إلى الدفع",
      "Choose how to pay.": "اختر طريقة الدفع.",
      "Cash on delivery": "الدفع عند الاستلام",
      "Nothing to pay now. Pay the courier when your order arrives; we call you first to confirm.":
        "لا تدفع شيئًا الآن. ادفع للمندوب عند وصول طلبك؛ نتصل بك أولًا للتأكيد.",
      Card: "بطاقة",
      "Card (test mode)": "بطاقة (وضع التجربة)",
      "Visa, Mastercard, Amex. Apple Pay and Google Pay show up when your device offers them.":
        "فيزا وماستركارد وأمريكان إكسبريس. يظهر Apple Pay وGoogle Pay إذا كان جهازك يدعمهما.",
      "Card payments aren't available right now.": "الدفع بالبطاقة غير متاح الآن.",
      PayPal: "PayPal",
      "PayPal (test mode)": "PayPal (وضع التجربة)",
      "Pay with your PayPal account, or as a guest with a card on PayPal's page.":
        "ادفع بحساب PayPal، أو كضيف ببطاقة في صفحة PayPal.",
      Continue: "متابعة",
      "Nothing is charged online: you pay in cash when the order arrives.":
        "لا يُخصم أي مبلغ عبر الإنترنت: تدفع نقدًا عند وصول الطلب.",
      "Secure checkout: card details go straight to {p}, never to us.":
        "دفع آمن: بيانات البطاقة تذهب مباشرة إلى {p}، ولا تصل إلينا أبدًا.",
      "Delivery is included in the price.": "التوصيل مشمول في السعر.",
      'Questions or returns? See <a href="#help-title">Help &amp; questions</a> below.':
        'أسئلة أو إرجاع؟ راجع <a href="#help-title">المساعدة والأسئلة</a> أدناه.',
      "Enter your card below. Your bank may ask you to confirm the payment.":
        "أدخل بطاقتك أدناه. قد يطلب منك البنك تأكيد الدفع.",
      "Order summary": "ملخص الطلب",
      "Add before you pay": "أضف قبل الدفع",
      "Last-minute extras from this shop. One tap adds it to this same order.":
        "إضافات سريعة من هذا المتجر. نقرة واحدة تضيفها إلى الطلب نفسه.",
      "You may also like": "قد يعجبك أيضًا",
      "Similar products from the same department. Tap one to see it, or use the arrows to browse.":
        "منتجات مشابهة من القسم نفسه. اضغط على أي منتج لعرضه، أو استخدم الأسهم للتصفح.",
      "Previous products": "المنتجات السابقة",
      "More products": "منتجات أخرى",
      "Currently unavailable": "غير متوفر حاليًا",
      Sale: "تخفيض",
      "In stock and ready to ship.": "متوفر وجاهز للشحن.",
      "That choice is sold out. Try another size or colour.":
        "هذا الخيار نفد. جرّب مقاسًا أو لونًا آخر.",
      "That combination isn't made. Try another size or colour.":
        "هذا المزيج غير متوفر. جرّب مقاسًا أو لونًا آخر.",
      "Cart: {n} items · {total}": "السلة: {n} منتج · {total}",
      "({n} items)": "({n} منتج)",
      "Qty {n}": "الكمية {n}",
      "One fewer {t}": "قطعة أقل من {t}",
      "One more {t}": "قطعة أخرى من {t}",
      Remove: "إزالة",
      Subtotal: "المجموع الفرعي",
      Total: "الإجمالي",
      "Updating…": "جارٍ التحديث…",
      'Removed "{t}".': "تمت إزالة «{t}».",
      Add: "أضف",
      "Adding…": "جارٍ الإضافة…",
      "Added ✓": "تمت الإضافة ✓",
      'Added "{t}" to your order.': "تمت إضافة «{t}» إلى طلبك.",
      "Added to cart. Press Checkout when you're ready.":
        "تمت الإضافة إلى السلة. اضغط «إتمام الطلب» عندما تكون جاهزًا.",
      "Delivery included. Usually arrives {when}.": "التوصيل مشمول. يصل عادةً {when}.",
      "One moment…": "لحظة من فضلك…",
      "Enter your {f}.": "أدخل {f}.",
      "Enter an email like name@example.com.": "أدخل بريدًا إلكترونيًا مثل name@example.com.",
      "Check your {f}, for example {eg}.": "تحقق من {f}، مثال: {eg}.",
      "Enter a mobile number like {eg}.": "أدخل رقم جوال مثل {eg}.",
      "Please fix this to continue:": "يرجى تصحيح هذا للمتابعة:",
      "Please fix these {n} things to continue:": "يرجى تصحيح هذه الأمور ({n}) للمتابعة:",
      "Place order · pay {total} on delivery": "قدّم الطلب · ادفع {total} عند الاستلام",
      "Continue to card payment · {total}": "متابعة إلى الدفع بالبطاقة · {total}",
      "Your cart is empty. Add the item first.": "سلتك فارغة. أضف المنتج أولًا.",
      "Placing your order…": "جارٍ تقديم طلبك…",
      "Preparing the card form…": "جارٍ تجهيز نموذج البطاقة…",
      "Order {ref} is confirmed. Please have {amt} ready to pay when it arrives.":
        "الطلب {ref} مؤكد. يرجى تجهيز {amt} للدفع عند وصوله.",
      "Our courier will call {phone} to confirm the order and the delivery time, usually within a day. Delivery takes {a} to {b} days. Your receipt is on its way to {email}.":
        "سيتصل المندوب بالرقم {phone} لتأكيد الطلب وموعد التوصيل، عادةً خلال يوم. يستغرق التوصيل {a} إلى {b} أيام. إيصالك في طريقه إلى {email}.",
      "your email": "بريدك الإلكتروني",
      "Questions? Email {mail}.": "أسئلة؟ راسلنا على {mail}.",
      "Card · order {ref}": "بطاقة · الطلب {ref}",
      "Place order · {amt}": "قدّم الطلب · {amt}",
      "Processing your payment…": "جارٍ معالجة الدفع…",
      "The payment did not go through. Please try again.": "لم تتم عملية الدفع. حاول مرة أخرى.",
      "Help & questions": "المساعدة والأسئلة",
      "Contact us": "اتصل بنا",
      Returns: "الإرجاع",
    },
    ur: {
      "Loading…": "لوڈ ہو رہا ہے…",
      "Secure checkout": "محفوظ چیک آؤٹ",
      "Chambelli Pakistan": "چمبیلی پاکستان",
      Pakistan: "پاکستان",
      "Postal code (optional)": "پوسٹل کوڈ (اختیاری)",
      Province: "صوبہ",
      "{a} to {b}": "{a} سے {b}",
      "in {a} to {b} business days": "{a} سے {b} کاروباری دنوں میں",
      "Something went wrong. Please try again, or email agents@getservices.ai.":
        "کچھ غلط ہو گیا۔ دوبارہ کوشش کریں، یا agents@getservices.ai پر ای میل کریں۔",
      "<strong>Test mode:</strong> no real money is charged and no order ships.":
        "<strong>ٹیسٹ موڈ:</strong> کوئی اصل رقم نہیں لی جاتی اور کوئی آرڈر نہیں بھیجا جاتا۔",
      "<strong>Checkout opens soon.</strong> You can browse and add to your cart, but ordering isn't switched on yet. Questions: {mail}.":
        "<strong>چیک آؤٹ جلد کھلے گا۔</strong> آپ چیزیں دیکھ اور کارٹ میں ڈال سکتے ہیں، لیکن آرڈر ابھی شروع نہیں ہوئے۔ سوالات: {mail}۔",
      "Back to {t}": "{t} پر واپس جائیں",
      "the product": "پروڈکٹ",
      "Payment cancelled": "ادائیگی منسوخ",
      "You have not been charged and your cart is saved. You can try checkout again whenever you are ready.":
        "آپ سے کوئی رقم نہیں لی گئی اور آپ کا کارٹ محفوظ ہے۔ جب چاہیں دوبارہ چیک آؤٹ کریں۔",
      "Confirming your payment…": "ادائیگی کی تصدیق ہو رہی ہے…",
      "Please keep this page open.": "براہِ کرم یہ صفحہ کھلا رکھیں۔",
      "Thank you, your order is placed!": "شکریہ، آپ کا آرڈر موصول ہو گیا!",
      "Order {ref} is confirmed. We will email you a tracking number once it ships.":
        "آرڈر {ref} کی تصدیق ہو گئی۔ روانگی پر ہم آپ کو ٹریکنگ نمبر ای میل کریں گے۔",
      "Payment processing": "ادائیگی جاری ہے",
      "Your bank is still confirming the payment. We will email you as soon as it clears. Order: {ref}":
        "آپ کا بینک ابھی ادائیگی کی تصدیق کر رہا ہے۔ مکمل ہوتے ہی ہم ای میل کریں گے۔ آرڈر: {ref}",
      "The payment did not go through": "ادائیگی نہیں ہو سکی",
      "You have not been charged. Your cart is saved, so you can try again with another card or PayPal.":
        "آپ سے کوئی رقم نہیں لی گئی۔ آپ کا کارٹ محفوظ ہے، آپ کسی اور کارڈ سے دوبارہ کوشش کر سکتے ہیں۔",
      "We couldn't confirm the payment": "ہم ادائیگی کی تصدیق نہیں کر سکے",
      "If you were charged, email {mail} and we will sort it out.":
        "اگر آپ سے رقم لی گئی ہو تو {mail} پر ای میل کریں، ہم معاملہ حل کر دیں گے۔",
      "Product not found": "پروڈکٹ نہیں ملی",
      "This product is no longer available. Browse more finds on the site you came from.":
        "یہ پروڈکٹ اب دستیاب نہیں۔ جس اسٹور سے آئے تھے وہاں مزید چیزیں دیکھیں۔",
      "Size chart": "سائز چارٹ",
      Size: "سائز",
      Colour: "رنگ",
      Style: "قسم",
      Option: "آپشن",
      "Size / option": "سائز / آپشن",
      " (sold out)": " (ختم)",
      " (not available)": " (دستیاب نہیں)",
      "Garment measurements from the maker, in inches (cm below). If you are between sizes, choose the larger one. Questions? Email {mail}.":
        "بنانے والے کے دیے گئے کپڑے کے ناپ، انچ میں (نیچے سینٹی میٹر)۔ دو سائز کے درمیان ہوں تو بڑا لیں۔ سوال؟ {mail} پر ای میل کریں۔",
      "Price in {c}, delivery included.": "قیمت {c} میں، ڈیلیوری شامل۔",
      "{w} warehouse. One size / style.": "{w} کا گودام۔ ایک سائز / قسم۔",
      "Choose your {what}. Sold-out options can't be picked.":
        "اپنا {what} چنیں۔ ختم ہونے والے آپشن نہیں چنے جا سکتے۔",
      " and ": " اور ",
      "size or option": "سائز یا آپشن",
      Quantity: "تعداد",
      "Up to 20 per item.": "ہر چیز کے زیادہ سے زیادہ 20۔",
      "Buy now": "ابھی خریدیں",
      "Add to cart": "کارٹ میں ڈالیں",
      "Sold out": "ختم ہو گیا",
      Checkout: "چیک آؤٹ",
      "Delivery in {a} to {b} days, included in the price":
        "{a} سے {b} دن میں ڈیلیوری، قیمت میں شامل",
      "Pay cash on delivery, no account needed": "ڈیلیوری پر نقد ادائیگی، کسی اکاؤنٹ کی ضرورت نہیں",
      "Pay cash on delivery or by card, no account needed":
        "ڈیلیوری پر نقد یا کارڈ سے ادائیگی، کسی اکاؤنٹ کی ضرورت نہیں",
      "Pay by card, no account needed": "کارڈ سے ادائیگی، کسی اکاؤنٹ کی ضرورت نہیں",
      "We call you to confirm before it ships": "روانگی سے پہلے ہم تصدیق کے لیے آپ کو کال کرتے ہیں",
      "<strong>Online ordering isn't open yet</strong>, so you can't be charged. To order this item now, email {mail} and we will help you.":
        "<strong>آن لائن آرڈر ابھی شروع نہیں ہوئے</strong>، اس لیے آپ سے کچھ نہیں لیا جائے گا۔ یہ چیز ابھی منگوانے کے لیے {mail} پر ای میل کریں، ہم مدد کریں گے۔",
      "Three quick steps. Fields marked * are required. Your order summary stays on screen, so you can change it before you pay.":
        "تین آسان مراحل۔ * والے خانے ضروری ہیں۔ آپ کے آرڈر کا خلاصہ سامنے رہتا ہے، ادائیگی سے پہلے اسے بدل سکتے ہیں۔",
      "Checkout steps": "چیک آؤٹ کے مراحل",
      Delivery: "ڈیلیوری",
      Payment: "ادائیگی",
      "Place order": "آرڈر دیں",
      "1. Delivery": "1۔ ڈیلیوری",
      "2. Payment": "2۔ ادائیگی",
      "3. Place order": "3۔ آرڈر دیں",
      Edit: "تبدیل کریں",
      Email: "ای میل",
      "Full name": "پورا نام",
      "Address line 1": "پتہ (پہلی لائن)",
      "Address line 2": "پتہ (دوسری لائن)",
      City: "شہر",
      "Mobile number": "موبائل نمبر",
      "For your receipt and tracking number.": "رسید اور ٹریکنگ نمبر کے لیے۔",
      "Apartment, suite or unit (optional).": "فلیٹ، دفتر یا یونٹ (اختیاری)۔",
      "Our courier calls this number to confirm your order and the delivery time. For example {eg}.":
        "ہمارا کوریئر آرڈر اور ڈیلیوری کے وقت کی تصدیق کے لیے اس نمبر پر کال کرتا ہے۔ مثال: {eg}۔",
      "We deliver within {m} only.": "ہم صرف {m} کے اندر ڈیلیور کرتے ہیں۔",
      "Continue to payment": "ادائیگی کی طرف بڑھیں",
      "Choose how to pay.": "ادائیگی کا طریقہ چنیں۔",
      "Cash on delivery": "ڈیلیوری پر نقد ادائیگی",
      "Nothing to pay now. Pay the courier when your order arrives; we call you first to confirm.":
        "ابھی کچھ نہیں دینا۔ آرڈر پہنچنے پر کوریئر کو ادائیگی کریں؛ پہلے ہم تصدیق کے لیے کال کرتے ہیں۔",
      Card: "کارڈ",
      "Card (test mode)": "کارڈ (ٹیسٹ موڈ)",
      "Visa, Mastercard, Amex. Apple Pay and Google Pay show up when your device offers them.":
        "ویزا، ماسٹر کارڈ، ایمیکس۔ Apple Pay اور Google Pay آپ کے آلے پر دستیاب ہوں تو نظر آتے ہیں۔",
      "Card payments aren't available right now.": "کارڈ سے ادائیگی ابھی دستیاب نہیں۔",
      PayPal: "PayPal",
      "PayPal (test mode)": "PayPal (ٹیسٹ موڈ)",
      "Pay with your PayPal account, or as a guest with a card on PayPal's page.":
        "اپنے PayPal اکاؤنٹ سے، یا PayPal کے صفحے پر کارڈ کے ساتھ بطور مہمان ادائیگی کریں۔",
      Continue: "آگے بڑھیں",
      "Nothing is charged online: you pay in cash when the order arrives.":
        "آن لائن کچھ نہیں لیا جاتا: آرڈر پہنچنے پر آپ نقد ادائیگی کرتے ہیں۔",
      "Secure checkout: card details go straight to {p}, never to us.":
        "محفوظ چیک آؤٹ: کارڈ کی تفصیل سیدھی {p} کو جاتی ہے، ہمارے پاس کبھی نہیں۔",
      "Delivery is included in the price.": "ڈیلیوری قیمت میں شامل ہے۔",
      'Questions or returns? See <a href="#help-title">Help &amp; questions</a> below.':
        'سوالات یا واپسی؟ نیچے <a href="#help-title">مدد اور سوالات</a> دیکھیں۔',
      "Enter your card below. Your bank may ask you to confirm the payment.":
        "نیچے اپنا کارڈ درج کریں۔ آپ کا بینک ادائیگی کی تصدیق مانگ سکتا ہے۔",
      "Order summary": "آرڈر کا خلاصہ",
      "Add before you pay": "ادائیگی سے پہلے شامل کریں",
      "Last-minute extras from this shop. One tap adds it to this same order.":
        "اسی اسٹور کی آخری لمحے کی چیزیں۔ ایک ٹیپ سے اسی آرڈر میں شامل ہو جاتی ہیں۔",
      "You may also like": "آپ کو یہ بھی پسند آ سکتا ہے",
      "Similar products from the same department. Tap one to see it, or use the arrows to browse.":
        "اسی شعبے کی ملتی جلتی مصنوعات۔ دیکھنے کے لیے ٹیپ کریں، یا تیروں سے آگے پیچھے جائیں۔",
      "Previous products": "پچھلی مصنوعات",
      "More products": "مزید مصنوعات",
      "Currently unavailable": "فی الحال دستیاب نہیں",
      Sale: "سیل",
      "In stock and ready to ship.": "اسٹاک میں ہے اور بھیجنے کے لیے تیار۔",
      "That choice is sold out. Try another size or colour.":
        "یہ انتخاب ختم ہو گیا۔ کوئی اور سائز یا رنگ آزمائیں۔",
      "That combination isn't made. Try another size or colour.":
        "یہ ملاپ دستیاب نہیں۔ کوئی اور سائز یا رنگ آزمائیں۔",
      "Cart: {n} items · {total}": "کارٹ: {n} چیزیں · {total}",
      "({n} items)": "({n} چیزیں)",
      "Qty {n}": "تعداد {n}",
      "One fewer {t}": "{t} ایک کم",
      "One more {t}": "{t} ایک اور",
      Remove: "ہٹائیں",
      Subtotal: "ذیلی کل",
      Total: "کل",
      Included: "شامل",
      "Updating…": "اپ ڈیٹ ہو رہا ہے…",
      'Removed "{t}".': "«{t}» ہٹا دیا گیا۔",
      Add: "شامل کریں",
      "Adding…": "شامل ہو رہا ہے…",
      "Added ✓": "شامل ہو گیا ✓",
      'Added "{t}" to your order.': "«{t}» آپ کے آرڈر میں شامل ہو گیا۔",
      "Added to cart. Press Checkout when you're ready.":
        "کارٹ میں ڈال دیا گیا۔ تیار ہوں تو «چیک آؤٹ» دبائیں۔",
      "Delivery included. Usually arrives {when}.": "ڈیلیوری شامل۔ عموماً {when} پہنچ جاتا ہے۔",
      "One moment…": "ایک لمحہ…",
      "Enter your {f}.": "اپنا {f} درج کریں۔",
      "Enter an email like name@example.com.": "name@example.com جیسا ای میل درج کریں۔",
      "Check your {f}, for example {eg}.": "اپنا {f} چیک کریں، مثال: {eg}۔",
      "Enter a mobile number like {eg}.": "{eg} جیسا موبائل نمبر درج کریں۔",
      "Please fix this to continue:": "آگے بڑھنے کے لیے یہ درست کریں:",
      "Please fix these {n} things to continue:": "آگے بڑھنے کے لیے یہ {n} چیزیں درست کریں:",
      "Place order · pay {total} on delivery": "آرڈر دیں · ڈیلیوری پر {total} ادا کریں",
      "Continue to card payment · {total}": "کارڈ سے ادائیگی کی طرف · {total}",
      "Your cart is empty. Add the item first.": "آپ کا کارٹ خالی ہے۔ پہلے چیز شامل کریں۔",
      "Placing your order…": "آپ کا آرڈر دیا جا رہا ہے…",
      "Preparing the card form…": "کارڈ فارم تیار ہو رہا ہے…",
      "Order {ref} is confirmed. Please have {amt} ready to pay when it arrives.":
        "آرڈر {ref} کی تصدیق ہو گئی۔ پہنچنے پر ادائیگی کے لیے {amt} تیار رکھیں۔",
      "Our courier will call {phone} to confirm the order and the delivery time, usually within a day. Delivery takes {a} to {b} days. Your receipt is on its way to {email}.":
        "ہمارا کوریئر آرڈر اور ڈیلیوری کے وقت کی تصدیق کے لیے {phone} پر کال کرے گا، عموماً ایک دن میں۔ ڈیلیوری میں {a} سے {b} دن لگتے ہیں۔ آپ کی رسید {email} پر بھیجی جا رہی ہے۔",
      "your email": "آپ کے ای میل",
      "Questions? Email {mail}.": "سوالات؟ {mail} پر ای میل کریں۔",
      "Card · order {ref}": "کارڈ · آرڈر {ref}",
      "Place order · {amt}": "آرڈر دیں · {amt}",
      "Processing your payment…": "ادائیگی ہو رہی ہے…",
      "The payment did not go through. Please try again.": "ادائیگی نہیں ہو سکی۔ دوبارہ کوشش کریں۔",
      "Help & questions": "مدد اور سوالات",
      "Contact us": "ہم سے رابطہ",
      Returns: "واپسی",
    },
  };
  /** English text in the page's language, with {name} parts filled in. English when there's no entry. */
  const tr = (en, vars) =>
    String((I18N[LANG] && I18N[LANG][en]) || en).replace(/\{(\w+)\}/g, (m, k) =>
      vars && vars[k] != null ? vars[k] : m,
    );

  /** Arabic help, footer and header words (static parts of product.html). */
  const HELP = {
    ar: `<h2 id="help-title">المساعدة والأسئلة</h2>
        <details><summary>كيف أختار المقاس؟</summary><p>اختر المقاس أو الخيار من القائمة فوق السعر. المقاسات حسب جدول البائع، فإذا كنت بين مقاسين ننصحك بالأكبر. غير متأكد؟ راسلنا قبل الشراء وسنتحقق من المقاسات لك.</p></details>
        <details><summary>كيف يتم الطلب؟</summary><p>أضف المنتج إلى السلة واضغط <strong>إتمام الطلب</strong>. الخطوات ثلاث: <strong>التوصيل</strong> (أين نرسل الطلب)، و<strong>الدفع</strong> (نقدًا عند الاستلام)، و<strong>تقديم الطلب</strong>. يبقى ملخص طلبك ظاهرًا لتغيّر الكميات أو تزيل منتجات قبل التأكيد، ثم نتصل بك لتأكيد الطلب قبل شحنه.</p></details>
        <details><summary>هل التوصيل مشمول؟ متى يصل؟</summary><p>نعم. السعر المعروض يشمل التوصيل، فلا يُضاف شيء عند الطلب. تصل الطلبات عادةً خلال {a} إلى {b} أيام.</p></details>
        <details><summary>كيف أُرجع منتجًا؟</summary><p>راسلنا برقم الطلب والسبب وسنرسل لك خطوات الإرجاع: <a href="mailto:agents@getservices.ai?subject=Chambelli%20return">agents@getservices.ai</a>.</p></details>`,
    ur: `<h2 id="help-title">مدد اور سوالات</h2>
        <details><summary>میں سائز کیسے چنوں؟</summary><p>قیمت کے اوپر والی فہرست سے سائز یا آپشن چنیں۔ سائز بیچنے والے کے چارٹ کے مطابق ہیں، دو سائز کے درمیان ہوں تو ہم بڑا لینے کا مشورہ دیتے ہیں۔ یقین نہیں؟ خریدنے سے پہلے ای میل کریں، ہم آپ کے لیے ناپ دیکھ لیں گے۔</p></details>
        <details><summary>آرڈر کیسے ہوتا ہے؟</summary><p>چیز کارٹ میں ڈالیں اور <strong>چیک آؤٹ</strong> دبائیں۔ تین مراحل ہیں: <strong>ڈیلیوری</strong> (کہاں بھیجنا ہے)، <strong>ادائیگی</strong> (ڈیلیوری پر نقد) اور <strong>آرڈر دیں</strong>۔ آرڈر کا خلاصہ سامنے رہتا ہے، تصدیق سے پہلے تعداد بدل یا چیزیں ہٹا سکتے ہیں، پھر روانگی سے پہلے ہم تصدیق کے لیے کال کرتے ہیں۔</p></details>
        <details><summary>کیا ڈیلیوری شامل ہے؟ کب پہنچے گا؟</summary><p>جی ہاں۔ دکھائی گئی قیمت میں ڈیلیوری شامل ہے، آرڈر پر کچھ اضافی نہیں لگتا۔ آرڈر عموماً {a} سے {b} دن میں پہنچ جاتے ہیں۔</p></details>
        <details><summary>میں چیز واپس کیسے کروں؟</summary><p>اپنا آرڈر نمبر اور وجہ ای میل کریں، ہم واپسی کی ہدایات بھیج دیں گے: <a href="mailto:agents@getservices.ai?subject=Chambelli%20return">agents@getservices.ai</a>۔</p></details>`,
  };

  /** Address wording and country code per market. */
  const M = {
    US: { country: "US", region: "State", regionReq: true, postal: "ZIP code", postalEg: "02108" },
    CA: {
      country: "CA",
      region: "Province or territory",
      regionReq: true,
      postal: "Postal code",
      postalEg: "M5V 2T6",
    },
    UK: {
      country: "GB",
      region: "County (optional)",
      regionReq: false,
      postal: "Postcode",
      postalEg: "SW1A 1AA",
    },
    DE: {
      country: "DE",
      region: "State (optional)",
      regionReq: false,
      postal: "Postcode (PLZ)",
      postalEg: "10115",
    },
    MX: {
      country: "MX",
      region: "State",
      regionReq: true,
      postal: "Postal code (código postal)",
      postalEg: "06600",
    },
    AU: {
      country: "AU",
      region: "State or territory",
      regionReq: true,
      postal: "Postcode",
      postalEg: "2000",
    },
    MY: {
      country: "MY",
      region: "State",
      regionReq: true,
      postal: "Postcode (poskod)",
      postalEg: "50450",
    },
    ID: {
      country: "ID",
      region: "Province (provinsi)",
      regionReq: true,
      postal: "Postal code (kode pos)",
      postalEg: "10110",
    },
    // Brazil (docs/BR.md): state (estado) and CEP; the CPF field is added below.
    BR: {
      country: "BR",
      region: "State (estado)",
      regionReq: true,
      postal: "CEP (postal code)",
      postalEg: "01310-100",
    },
    // Gulf: Saudi postal codes are optional here and the UAE has none (the field is hidden).
    SA: {
      country: "SA",
      region: "District (optional)",
      regionReq: false,
      postal: "Postal code (optional)",
      postalEg: "12271",
      postalOptional: true,
    },
    AE: {
      country: "AE",
      region: "Emirate",
      regionReq: true,
      postal: "Postal code",
      postalEg: "",
      postalOptional: true,
      noPostal: true,
    },
    // Pakistan (docs/PK.md): province required, postal code optional (couriers go by city).
    PK: {
      country: "PK",
      region: "Province",
      regionReq: true,
      postal: "Postal code (optional)",
      postalEg: "54000",
      postalOptional: true,
    },
  }[market] || {
    country: "US",
    region: "State",
    regionReq: true,
    postal: "ZIP code",
    postalEg: "02108",
  };

  // Arabic/Urdu field names; every other market and language keeps the English ones.
  M.region = tr(M.region);
  M.postal = tr(M.postal);
  /** A field name without "(optional)", in any of the page's languages. */
  const bare = (s) => s.replace(/\s*\((optional|اختياري|اختیاری)\)/, "");

  /** Country name, postcode check and the tax row of the order summary, per market. */
  const MARKET_NAME =
    {
      US: "the US",
      CA: "Canada",
      UK: "the UK",
      DE: "Germany",
      MX: "Mexico",
      AU: "Australia",
      MY: "Malaysia",
      ID: "Indonesia",
      BR: "Brazil",
      SA: "Saudi Arabia",
      AE: "the UAE",
      PK: "Pakistan",
    }[market] || "the US";
  const MARKET_NAME_EN =
    { SA: "Saudi Arabia", AE: "the UAE", PK: "Pakistan" }[market] || MARKET_NAME;
  const POSTAL_RE = {
    US: /^\d{5}(-\d{4})?$/,
    CA: /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/,
    UK: /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d[A-Za-z]{2}$/,
    DE: /^\d{5}$/,
    MX: /^\d{5}$/,
    AU: /^\d{4}$/,
    MY: /^\d{5}$/,
    ID: /^\d{5}$/,
    BR: /^\d{5}-?\d{3}$/,
    SA: /^\d{5}$/,
    PK: /^\d{5}$/,
  }[market];
  const TAX_ROW = {
    CA: ["GST/HST", "Added at payment"],
    UK: ["VAT", "Included"],
    DE: ["VAT", "Included"],
    MX: ["IVA", "Included"],
    AU: ["GST", "Included"],
    SA: ["VAT", "Included"],
    AE: ["VAT", "Included"],
    // Brazil: parcels come from China, so Brazilian import tax may be collected on delivery.
    BR: ["Import tax", "May be charged on delivery"],
  }[market];
  /**
   * Expected arrival: 5 to 10 business days from today (the usual time for orders shipped from
   * CJ's local warehouses, the same promise ShopDress makes). Shown as dates, e.g. "Dec 1 to Dec 8".
   * Malaysia and Indonesia ship from CJ's China warehouse: 7 to 15 business days; Brazil 10 to 20.
   */
  const [ETA_MIN, ETA_MAX] = {
    MY: [7, 15],
    ID: [7, 15],
    BR: [10, 20],
    SA: [1, 3],
    AE: [1, 3],
    PK: [2, 4],
  }[market] || [5, 10];
  /**
   * Saudi Arabia, the UAE and Pakistan (Zambeel, docs/SA-AE.md, docs/PK.md): cash on delivery, a
   * mobile number is required (the courier calls to confirm), and cards only when the hub switches
   * them on. ("GULF" predates Pakistan: it means a Zambeel chapter.)
   */
  const GULF = ["SA", "AE", "PK"].includes(market);
  /** Pakistan: a short Urdu line beside the key English ones (checkout, cash on delivery). */
  const PK = market === "PK";
  const ur = (text) =>
    PK && LANG !== "ur" ? `<span class="ur" lang="ur" dir="rtl">${text}</span>` : "";
  /** Example mobile number per Zambeel market, shown under the field. */
  const PHONE_EG = {
    SA: "05x xxx xxxx or +966 5x xxx xxxx",
    AE: "05x xxx xxxx or +971 5x xxx xxxx",
    PK: "03xx xxxxxxx or +92 3xx xxxxxxx",
  }[market];
  /** PayPal doesn't take MYR or BRL (in-country only), IDR, SAR, AED or PKR here: not offered there. */
  const PAYPAL_OK = !["MY", "ID", "BR", "SA", "AE", "PK"].includes(market);
  /** Brazil: customs needs the shopper's CPF on the parcel (docs/BR.md). */
  const CPF = market === "BR";
  /**
   * Brazil: estimated import tax the shopper pays Correios on delivery (Dec 11, 2026). chambelli.com is
   * not certified under Remessa Conforme, so a parcel pays 60% import duty (RTS) and then state ICMS
   * (17%, charged "por dentro": on the value plus duty, grossed up). Shown as an estimate in Portuguese,
   * never added to the order total, because Chambelli does not collect it. Help: docs/BR.md section 4.
   */
  const BR_IMPORT_DUTY = 0.6;
  const BR_ICMS = 0.17;
  const brImportTax = (amount) =>
    Math.round(Number(amount || 0) * ((1 + BR_IMPORT_DUTY) / (1 - BR_ICMS) - 1) * 100) / 100;
  const brl = (amount) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(amount);
  const BR_TAX_HELP =
    "https://www.gov.br/receitafederal/pt-br/assuntos/aduana-e-comercio-exterior/manuais/remessas-postal-e-expressa";
  /** CPF check digits (the same rule the server uses), so a typo is caught before payment. */
  const cpfOk = (value) => {
    const d = String(value || "").replace(/\D/g, "");
    if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
    const check = (len) => {
      let sum = 0;
      for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
      const r = (sum * 10) % 11;
      return r === 10 ? 0 : r;
    };
    return check(9) === Number(d[9]) && check(10) === Number(d[10]);
  };

  /**
   * "Compare on Amazon" (US only, Shaheen Dec 2026): opens amazon.com's search for similar items
   * with the Associates tag, so shoppers can check prices before buying. No Amazon prices are shown
   * here (that needs Amazon's product API). Help: docs/US-LAUNCH-PRICES.md
   */
  const AMAZON_TAG = "get786-20";
  const compareHtml = (title) => {
    if (market !== "US" || !title) return "";
    const words = String(title)
      .replace(/[^\p{L}\p{N}\s'&-]/gu, " ")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8)
      .join(" ");
    if (!words) return "";
    const url = `https://www.amazon.com/s?${new URLSearchParams({ k: words, tag: AMAZON_TAG })}`;
    return `<aside class="compare" aria-labelledby="cmp-t">
            <p class="compare-t" id="cmp-t"><strong>Affordability first: compare before you buy</strong></p>
            <p>Our US prices are at our low launch rate until March 8, 2027. Check what similar items cost on Amazon, delivery included.</p>
            <a class="compare-btn" href="${esc(url)}" target="_blank" rel="sponsored noopener nofollow">Compare similar items on Amazon ↗</a>
            <p class="hint">Opens amazon.com in a new tab. Amazon results are similar items, not always the exact same product. As an Amazon Associate, Chambelli earns from qualifying purchases.</p>
          </aside>`;
  };
  const etaText = () => {
    const add = (days) => {
      const d = new Date();
      while (days > 0) {
        d.setDate(d.getDate() + 1);
        if (d.getDay() !== 0 && d.getDay() !== 6) days--;
      }
      return d;
    };
    try {
      const f = new Intl.DateTimeFormat(LOCALE || document.documentElement.lang || undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
      return tr("{a} to {b}", { a: f.format(add(ETA_MIN)), b: f.format(add(ETA_MAX)) });
    } catch {
      return tr("in {a} to {b} business days", { a: ETA_MIN, b: ETA_MAX });
    }
  };

  /** Friendly wording for errors the API can return. */
  const ERRORS = {
    INSUFFICIENT_STOCK:
      "Sorry, there isn't enough stock of that option. Try fewer or another size.",
    INVENTORY_CHANGED:
      "Stock changed while you were shopping. Please add the item to your cart again.",
    INVALID_QUANTITY: "You can buy up to 20 of each item.",
    CART_ITEM_NOT_FOUND: "That item is no longer in your cart.",
    CART_NOT_ORDERABLE: "Your cart has already been checked out. Please add the item again.",
    INVALID_POSTAL_CODE: `Please check your ${M.postal.toLowerCase()}.`,
    INVALID_PROVINCE: "Please enter a valid Canadian province or territory.",
    INVALID_TAX_ID: "Please check your CPF: it should be 11 digits, like 123.456.789-09.",
    SHIPPING_COUNTRY_NOT_SUPPORTED: "Sorry, we can't deliver to that country from this store.",
    PAYPAL_NOT_AVAILABLE: "PayPal isn't available in this store. Please pay by card.",
    PAYMENT_METHOD_NOT_AVAILABLE:
      "That way to pay isn't available in this store. Please choose another one.",
    INVALID_PHONE: `Please enter a mobile number in ${{ SA: "Saudi Arabia", PK: "Pakistan" }[market] || "the UAE"}, for example ${PHONE_EG || "050 123 4567"}.`,
    PAYPAL_NOT_CONFIGURED: "Checkout isn't open yet. Please try again soon.",
    STRIPE_NOT_CONFIGURED:
      "Card payments aren't available right now. Please try PayPal or try again soon.",
    IDEMPOTENCY_KEY_REUSED:
      "Please use the same email as your first try, or add the item to your cart again.",
    PAYMENT_NOT_COMPLETED: "The payment wasn't completed. You have not been charged.",
  };
  const US_STATES =
    "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming"
      .split("|")
      .map((s) => [s.slice(0, 2), s.slice(3)]);
  const POSTAL_PATTERN = { US: "\\d{5}(-\\d{4})?" }[market] || "";
  /** The same messages in Arabic and Urdu (only the ones a Saudi, UAE or Pakistan shopper can see). */
  const ERR_I18N = {
    ar: {
      INSUFFICIENT_STOCK:
        "عذرًا، لا تكفي الكمية المتوفرة من هذا الخيار. جرّب كمية أقل أو مقاسًا آخر.",
      INVENTORY_CHANGED: "تغيّر المخزون أثناء تسوقك. يرجى إضافة المنتج إلى السلة مرة أخرى.",
      INVALID_QUANTITY: "يمكنك شراء حتى 20 قطعة من كل منتج.",
      CART_ITEM_NOT_FOUND: "هذا المنتج لم يعد في سلتك.",
      CART_NOT_ORDERABLE: "تم إتمام هذه السلة بالفعل. يرجى إضافة المنتج مرة أخرى.",
      INVALID_POSTAL_CODE: `يرجى التحقق من ${bare(M.postal)}.`,
      SHIPPING_COUNTRY_NOT_SUPPORTED: "عذرًا، لا يوصّل هذا المتجر إلى ذلك البلد.",
      PAYMENT_METHOD_NOT_AVAILABLE:
        "طريقة الدفع هذه غير متاحة في هذا المتجر. يرجى اختيار طريقة أخرى.",
      INVALID_PHONE: `يرجى إدخال رقم جوال في ${tr(MARKET_NAME_EN)}، مثل ${PHONE_EG || "050 123 4567"}.`,
      PAYPAL_NOT_CONFIGURED: "إتمام الطلب غير متاح بعد. حاول مرة أخرى قريبًا.",
      STRIPE_NOT_CONFIGURED: "الدفع بالبطاقة غير متاح الآن. حاول مرة أخرى قريبًا.",
      IDEMPOTENCY_KEY_REUSED:
        "يرجى استخدام البريد الإلكتروني نفسه كما في محاولتك الأولى، أو إضافة المنتج إلى السلة مرة أخرى.",
      PAYMENT_NOT_COMPLETED: "لم يكتمل الدفع. لم يُخصم منك أي مبلغ.",
    },
    ur: {
      INSUFFICIENT_STOCK: "معذرت، اس آپشن کا اسٹاک کافی نہیں۔ کم تعداد یا کوئی اور سائز آزمائیں۔",
      INVENTORY_CHANGED:
        "آپ کی خریداری کے دوران اسٹاک بدل گیا۔ براہِ کرم چیز دوبارہ کارٹ میں ڈالیں۔",
      INVALID_QUANTITY: "آپ ہر چیز کے زیادہ سے زیادہ 20 خرید سکتے ہیں۔",
      CART_ITEM_NOT_FOUND: "یہ چیز اب آپ کے کارٹ میں نہیں۔",
      CART_NOT_ORDERABLE: "یہ کارٹ پہلے ہی چیک آؤٹ ہو چکا ہے۔ براہِ کرم چیز دوبارہ ڈالیں۔",
      INVALID_POSTAL_CODE: `براہِ کرم اپنا ${bare(M.postal)} چیک کریں۔`,
      SHIPPING_COUNTRY_NOT_SUPPORTED: "معذرت، یہ اسٹور اس ملک میں ڈیلیور نہیں کرتا۔",
      PAYMENT_METHOD_NOT_AVAILABLE:
        "ادائیگی کا یہ طریقہ اس اسٹور میں دستیاب نہیں۔ براہِ کرم کوئی اور چنیں۔",
      INVALID_PHONE: `براہِ کرم ${tr(MARKET_NAME_EN)} کا موبائل نمبر درج کریں، جیسے ${PHONE_EG || "0300 1234567"}۔`,
      PAYPAL_NOT_CONFIGURED: "چیک آؤٹ ابھی کھلا نہیں۔ براہِ کرم جلد دوبارہ کوشش کریں۔",
      STRIPE_NOT_CONFIGURED: "کارڈ سے ادائیگی ابھی دستیاب نہیں۔ براہِ کرم جلد دوبارہ کوشش کریں۔",
      IDEMPOTENCY_KEY_REUSED:
        "براہِ کرم پہلی کوشش والا ای میل استعمال کریں، یا چیز دوبارہ کارٹ میں ڈالیں۔",
      PAYMENT_NOT_COMPLETED: "ادائیگی مکمل نہیں ہوئی۔ آپ سے کوئی رقم نہیں لی گئی۔",
    },
  };
  const errText = (code) =>
    (I18N_ON && ERR_I18N[LANG]?.[code]) ||
    ERRORS[code] ||
    tr("Something went wrong. Please try again, or email agents@getservices.ai.");

  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const safeImg = (u) => {
    try {
      const p = new URL(u, location.href);
      return p.protocol === "https:" || p.protocol === "http:" ? p.href : "";
    } catch {
      return "";
    }
  };
  const money = (amount, currency) => {
    try {
      return new Intl.NumberFormat(LOCALE || document.documentElement.lang || undefined, {
        style: "currency",
        currency,
      }).format(amount);
    } catch {
      return `${currency} ${Number(amount).toFixed(2)}`;
    }
  };
  const uuid = () =>
    crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

  /** Browser storage can be missing or blocked; the page still works without it. */
  const store = {
    get(k) {
      try {
        return JSON.parse(localStorage.getItem(k) || "null");
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {
        /* ignore */
      }
    },
    del(k) {
      try {
        localStorage.removeItem(k);
      } catch {
        /* ignore */
      }
    },
  };
  const cartKey = (siteId) => `chambelli-cart:${siteId}`;
  const LAST = `chambelli-last:${market}`;
  const ADDR = `chambelli-address:${market}`;
  const BAG = `chambelli-bag:${market}`;

  async function call(path, opts = {}) {
    const r = await fetch(`${api}${path}`, {
      ...opts,
      headers: opts.body ? { "content-type": "application/json" } : undefined,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok && r.status !== 202) {
      const e = new Error(body.error || `HTTP_${r.status}`);
      e.code = body.error;
      throw e;
    }
    return { status: r.status, body };
  }

  function showMode(modes) {
    if (!modes || modes.paypal === "live" || modes.stripe === "live") return;
    notice.hidden = false;
    if (modes.paypal === "sandbox" || modes.stripe === "sandbox") {
      notice.innerHTML =
        "<strong>Test mode:</strong> payments run in test mode, so no real money is charged " +
        "and no order ships. Use a PayPal sandbox buyer account " +
        '(<a href="https://developer.paypal.com/tools/sandbox/" target="_blank" rel="noopener">PayPal sandbox help</a>) ' +
        'or a Stripe test card such as 4242 4242 4242 4242 (<a href="https://docs.stripe.com/testing" target="_blank" rel="noopener">Stripe test cards</a>).';
    } else {
      notice.classList.add("warn");
      notice.innerHTML =
        "<strong>Checkout opens soon.</strong> You can browse and add to your cart, but payments " +
        'are not switched on yet. Questions: <a href="mailto:agents@getservices.ai">agents@getservices.ai</a>.';
    }
    // Arabic/Urdu: a short version (the English test-mode note links to PayPal and Stripe test help).
    if (I18N_ON)
      notice.innerHTML = notice.classList.contains("warn")
        ? tr(
            "<strong>Checkout opens soon.</strong> You can browse and add to your cart, but ordering isn't switched on yet. Questions: {mail}.",
            { mail: '<a href="mailto:agents@getservices.ai">agents@getservices.ai</a>' },
          )
        : tr("<strong>Test mode:</strong> no real money is charged and no order ships.");
  }

  // Static parts of product.html (header, help panel, footer) in Arabic/Urdu.
  if (I18N_ON) {
    const secure = document.querySelector(".head-secure");
    if (secure) secure.textContent = `🔒 ${tr("Secure checkout")}`;
    // The store name, also inside the link chambelli.com's edge wraps around it.
    const store = document.querySelector("header.top strong");
    if (store) {
      const walk = document.createTreeWalker(store, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode())
        if (I18N[LANG][n.textContent.trim()]) n.textContent = tr(n.textContent.trim());
    }
    if (app && app.textContent.trim() === "Loading…") app.innerHTML = `<p>${tr("Loading…")}</p>`;
    const help = document.querySelector('section[aria-labelledby="help-title"]');
    if (help && HELP[LANG])
      help.innerHTML = HELP[LANG].replace("{a}", ETA_MIN).replace("{b}", ETA_MAX);
    document.querySelectorAll("footer.site-foot nav a").forEach((a) => {
      const t = a.textContent.replace(/\s+/g, " ").trim();
      if (I18N[LANG][t]) a.textContent = tr(t);
    });
    const foot = document.querySelector("footer.site-foot > div");
    if (foot) foot.textContent = foot.textContent.replace(/^[^·]+/, (s) => `${tr(s.trim())} `);
  }

  // ---------------------------------------------------------------- checkout return page
  if (/\/checkout\/return\/?$/.test(location.pathname)) {
    const last = store.get(LAST);
    const back = last?.url
      ? `<p><a href="${esc(last.url)}">${esc(tr("Back to {t}", { t: last.title || tr("the product") }))}</a></p>`
      : "";
    if (params.get("cancelled")) {
      app.innerHTML = `<div class="panel"><h2>${tr("Payment cancelled")}</h2><p>${tr("You have not been charged and your cart is saved. You can try checkout again whenever you are ready.")}</p>${back}</div>`;
      return;
    }
    // Card payments: Stripe sends the shopper back with the payment's client secret.
    const piSecret = params.get("payment_intent_client_secret");
    if (params.get("stripe") && piSecret) {
      app.innerHTML = `<div class="panel"><h2>${tr("Confirming your payment…")}</h2><p>${tr("Please keep this page open.")}</p></div>`;
      call("/v1/payments/status")
        .then(({ body: modes }) => loadStripe(modes?.stripePublishableKey))
        .then((stripe) => stripe.retrievePaymentIntent(piSecret))
        .then(({ paymentIntent }) => {
          const ref = esc(last?.orderNumber || "");
          const st = paymentIntent?.status;
          if (st === "succeeded" || st === "processing") {
            if (last?.siteId) store.del(cartKey(last.siteId));
            store.del(BAG);
            app.innerHTML =
              st === "succeeded"
                ? `<div class="panel"><h2>${tr("Thank you, your order is placed!")}</h2><p class="msg good">${tr("Order {ref} is confirmed. We will email you a tracking number once it ships.", { ref: `<strong>${ref}</strong>` })}</p>${back}</div>`
                : `<div class="panel"><h2>${tr("Payment processing")}</h2><p>${tr("Your bank is still confirming the payment. We will email you as soon as it clears. Order: {ref}", { ref: `<strong>${ref}</strong>` })}</p></div>`;
          } else {
            app.innerHTML = `<div class="panel"><h2>${tr("The payment did not go through")}</h2><p class="msg bad">${tr("You have not been charged. Your cart is saved, so you can try again with another card or PayPal.")}</p>${back}</div>`;
          }
        })
        .catch(() => {
          app.innerHTML = `<div class="panel"><h2>${tr("We couldn't confirm the payment")}</h2><p>${tr("If you were charged, email {mail} and we will sort it out.", { mail: '<a href="mailto:agents@getservices.ai">agents@getservices.ai</a>' })}</p>${back}</div>`;
        });
      return;
    }
    const token = params.get("token");
    if (!token) {
      app.innerHTML = `<div class="panel"><h2>No payment found</h2><p>We couldn't find a payment to confirm. If you were charged, email <a href="mailto:agents@getservices.ai">agents@getservices.ai</a> and we will sort it out.</p>${back}</div>`;
      return;
    }
    app.innerHTML = `<div class="panel"><h2>${tr("Confirming your payment…")}</h2><p>${tr("Please keep this page open.")}</p></div>`;
    call(`/v1/payments/paypal/${encodeURIComponent(token)}/capture`, { method: "POST" })
      .then(({ status, body }) => {
        if (last?.siteId) store.del(cartKey(last.siteId));
        store.del(BAG);
        const ref = esc(last?.orderNumber || body.orderId || "");
        app.innerHTML =
          status === 202
            ? `<div class="panel"><h2>Payment processing</h2><p>PayPal is still confirming your payment. We will email you as soon as it clears. Order: <strong>${ref}</strong></p></div>`
            : `<div class="panel"><h2>${tr("Thank you, your order is placed!")}</h2><p class="msg good">${tr("Order {ref} is confirmed. We will email you a tracking number once it ships.", { ref: `<strong>${ref}</strong>` })}</p>${back}</div>`;
      })
      .catch((e) => {
        app.innerHTML = `<div class="panel"><h2>${tr("We couldn't confirm the payment")}</h2><p class="msg bad">${esc(errText(e.code))}</p>${back}</div>`;
      });
    return;
  }

  // ---------------------------------------------------------------- product page
  const slug = decodeURIComponent(location.pathname.split("/p/")[1] || "").replace(/\/$/, "");
  if (!slug) {
    app.innerHTML = "<p>Product not found.</p>";
    return;
  }
  const qs = new URLSearchParams({ market });
  if (siteParam) qs.set("site", siteParam);
  // Arabic/Urdu name and description when the product has them (English otherwise).
  if (I18N_ON) qs.set("lang", LANG);

  Promise.all([
    call(`/v1/products/${encodeURIComponent(slug)}?${qs}`),
    call("/v1/payments/status").catch(() => ({ body: null })),
  ])
    .then(([{ body: data }, { body: modes }]) => render(data, modes))
    .catch((e) => {
      // The server already sent the product (public.ts, productHtml). If only this data call failed
      // (rate limit, network), keep it on screen: "not found" on a live page is a soft 404 to Google.
      const sent = app.querySelector("[data-server-rendered]");
      if (sent && e.code !== "PRODUCT_NOT_FOUND") {
        const note = document.createElement("p");
        note.className = "closed-note";
        note.setAttribute("role", "alert");
        note.innerHTML =
          'Ordering options didn\'t load. Please refresh the page, or email <a href="mailto:agents@getservices.ai?subject=Product%20question">agents@getservices.ai</a> and we will help you order.';
        sent.querySelector(".hint")?.after(note);
        return;
      }
      app.innerHTML = `<div class="panel"><h2>${tr("Product not found")}</h2><p>${tr("This product is no longer available. Browse more finds on the site you came from.")}</p></div>`;
    });

  // CJ's size chart as a table, inches first with cm underneath. Empty when CJ has none.
  function sizeChartHtml(chart) {
    const rows = chart && Array.isArray(chart.rows) ? chart.rows : [];
    const params = chart && Array.isArray(chart.params) ? chart.params : [];
    if (!rows.length || !params.length) return "";
    const unit = (v) => (/^(g|kg|lb)$/i.test(v.unit || "") ? ["lb", "g"] : ["in", "cm"]);
    const cell = (r, name) => {
      const v = (r.values || []).find((x) => x.name === name);
      if (!v) return "<td>—</td>";
      const [imp, met] = unit(v);
      return `<td>${v.imperial ? `${esc(v.imperial)} ${imp}` : ""}${v.metric ? `<br><small>${esc(v.metric)} ${met}</small>` : ""}</td>`;
    };
    const head = params.map((p) => `<th scope="col">${esc(p)}</th>`).join("");
    const body = rows
      .map(
        (r) =>
          `<tr><th scope="row">${esc(r.size)}</th>${params.map((p) => cell(r, p)).join("")}</tr>`,
      )
      .join("");
    return `<details class="size-chart" open>
        <summary>${tr("Size chart")}</summary>
        <div class="size-chart-scroll"><table>
          <thead><tr><th scope="col">${esc(chart.base || tr("Size"))}</th>${head}</tr></thead>
          <tbody>${body}</tbody>
        </table></div>
        <p class="hint">${
          I18N_ON
            ? tr(
                "Garment measurements from the maker, in inches (cm below). If you are between sizes, choose the larger one. Questions? Email {mail}.",
                {
                  mail: '<a href="mailto:agents@getservices.ai?subject=Size%20question">agents@getservices.ai</a>',
                },
              )
            : 'Garment measurements from the maker, in inches (cm below). Compare with a similar item you own; if you are between sizes, choose the larger one. Questions? Email <a href="mailto:agents@getservices.ai?subject=Size%20question">agents@getservices.ai</a>.'
        }</p>
      </details>`;
  }

  function render(data, modes) {
    showMode(modes);
    const paypalOpen = PAYPAL_OK && !!modes && modes.paypal !== "off";
    const cardOpen =
      !!modes &&
      modes.stripe !== "off" &&
      !!modes.stripePublishableKey &&
      (!GULF || !!modes.gulf?.cardPayments);
    // Cash on delivery: Saudi Arabia, the UAE and Pakistan only (docs/SA-AE.md, docs/PK.md).
    const codOpen = GULF && !!modes?.gulf?.cashOnDelivery;
    const checkoutOpen = paypalOpen || cardOpen || codOpen;
    const { site, product, variants } = data;
    // Arabic/Urdu names by English name: cart lines come from the cart in English (docs/ARABIC-URDU.md).
    const LOCAL_NAMES = new Map();
    if (product.titleEn && product.title !== product.titleEn)
      LOCAL_NAMES.set(product.titleEn, product.title);
    const nameOf = (t) => LOCAL_NAMES.get(t) || t;
    // Right-to-left rows scroll the other way.
    const DIRX = I18N_ON ? -1 : 1;
    if (I18N_ON)
      document.title = `${product.title} · ${tr(document.title.split(" · ").pop() || "")}`;
    const buyable = variants.filter((v) => v.inStock);
    let state = store.get(cartKey(site.id)) || {};
    if (!state.sessionId) state = { sessionId: uuid() };
    const save = () => store.set(cartKey(site.id), state);

    const optionLabel = tr(variants.length > 1 ? "Size / option" : "Option");
    // Colour and Size pickers when every option has the same kind of values ("Red / M").
    const dims = variants[0]?.options?.length || 0;
    const usePickers =
      variants.length > 1 &&
      dims > 0 &&
      variants.every((v) => Array.isArray(v.options) && v.options.length === dims);
    const dimValues = [];
    for (let d = 0; usePickers && d < dims; d++)
      dimValues.push([...new Set(variants.map((v) => v.options[d]))]);
    const SIZE_RE =
      /^(xxs|xs|s|m|l|xl|xxl|xxxl|[2-6]xl|one size|free size|\d{1,2}(\.\d)?|\d{1,3}\s?(cm|mm|in|inch|ml|l|kg|g)|eu\s?\d+|us\s?\d+|uk\s?\d+)$/i;
    const dimLabel = (d) =>
      tr(
        dimValues[d].every((x) => SIZE_RE.test(x.trim()))
          ? "Size"
          : d === 0 && dims > 1
            ? "Colour"
            : dims === 1
              ? "Style"
              : "Option",
      );
    const pickers = usePickers
      ? dimValues
          .map(
            (vals, d) => `<label for="opt-${d}">${dimLabel(d)}</label>
              <select id="opt-${d}" data-dim="${d}">${vals.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("")}</select>`,
          )
          .join("")
      : "";
    // US clothing still on the old single "Ships from US" option: sizes not imported yet, so it
    // can't be bought until they are (help: docs/CJ-SITE-MAP.md, "Sizes and colours").
    const clothing =
      site.slug === "shopdress" ||
      /cloth|dress|apparel|shoe|sneaker|boot|wear|shirt|pants|jacket|coat|sweater|hoodie|skirt|jeans/i.test(
        product.category || "",
      );
    // One "Ships from ..." option and nothing to choose: show where it ships from instead.
    const singleShip = variants.length === 1 && /^Ships from/.test(variants[0].name);
    const sizesPending =
      clothing &&
      variants.length === 1 &&
      variants[0].sizesChecked === false &&
      /^Ships from/.test(variants[0].name);
    const options = variants
      .map(
        (v) =>
          `<option value="${esc(v.id)}"${v.inStock ? "" : " disabled"}>${esc(v.name)}${v.inStock ? "" : tr(" (sold out)")}</option>`,
      )
      .join("");

    app.innerHTML = `
      <article class="product">
        <div class="photo">${product.imageUrl ? `<img src="${esc(safeImg(product.imageUrl))}" alt="${esc(product.title)}">` : ""}</div>
        <div>
          <h1>${esc(product.title)}</h1>
          <div id="price" class="price"></div>
          <p class="hint">${esc(tr("Price in {c}, delivery included.", { c: site.currency }))}</p>${
            CPF
              ? `<p class="hint br-tax" lang="pt-BR"><strong>Imposto de importação estimado: <span id="br-tax"></span></strong>, cobrado pelos Correios na entrega (não incluído no preço). Envio da China em ${ETA_MIN} a ${ETA_MAX} dias úteis. <a href="${BR_TAX_HELP}" target="_blank" rel="noopener">Saiba mais</a></p>
              <p class="hint">Estimated Brazilian import tax (60% duty + 17% ICMS), paid to Correios on delivery and not included in the price. The exact amount is set by customs.</p>`
              : ""
          }
          ${
            sizesPending
              ? `<p class="closed-note" id="sizes-pending"><strong>Sizes and colours are being added</strong> to this item, so it can't be ordered just yet. Please check back in a day, or email <a href="mailto:agents@getservices.ai?subject=Size%20question%3A%20${encodeURIComponent(product.title)}">agents@getservices.ai</a> to order a size.</p>`
              : variants.length
                ? `${pickers}
                 <span${usePickers || singleShip ? " hidden" : ""}><label for="variant">${optionLabel}</label>
                 <select id="variant">${options}</select></span>
                 <p class="hint" id="opt-hint">${singleShip ? esc(tr("{w} warehouse. One size / style.", { w: variants[0].name })) : esc(tr("Choose your {what}. Sold-out options can't be picked.", { what: usePickers ? dimValues.map((_, d) => dimLabel(d).toLowerCase()).join(tr(" and ")) : tr("size or option") }))}</p>`
                : ""
          }
          ${sizeChartHtml(product.sizeChart)}
          <label for="qty">${tr("Quantity")}</label>
          <input id="qty" class="qty" type="number" min="1" max="20" value="1" inputmode="numeric">
          <p class="hint">${tr("Up to 20 per item.")}</p>
          <div class="row">
            ${
              buyable.length && checkoutOpen && !sizesPending
                ? `<button id="buy" type="button" class="buy">${tr("Buy now")}</button>`
                : ""
            }
            <button id="add" type="button"${buyable.length && checkoutOpen ? ' class="secondary"' : ""}${buyable.length && !sizesPending ? "" : " disabled"}${sizesPending ? " hidden" : ""}>${tr(buyable.length ? "Add to cart" : "Sold out")}</button>
            <button id="go" type="button" class="secondary" hidden>${tr("Checkout")}</button>
          </div>
          <p id="add-msg" class="msg" aria-live="polite"></p>
          ${
            checkoutOpen
              ? GULF
                ? `<ul class="perks"><li>${tr("Delivery in {a} to {b} days, included in the price", { a: ETA_MIN, b: ETA_MAX })} ${ur("ڈیلیوری قیمت میں شامل ہے")}</li><li>${tr(codOpen ? (cardOpen ? "Pay cash on delivery or by card, no account needed" : "Pay cash on delivery, no account needed") : "Pay by card, no account needed")} ${codOpen ? ur("ڈیلیوری پر نقد ادائیگی") : ""}</li><li>${tr("We call you to confirm before it ships")} ${ur("ہم آرڈر کی تصدیق کے لیے آپ کو کال کریں گے")}</li></ul>`
                : `<ul class="perks"><li>Delivery included, no fees added at checkout</li><li>${PAYPAL_OK ? "Pay with PayPal or any debit/credit card" : "Pay with any debit/credit card"}, no account needed</li><li>Tracking number by email once it ships</li></ul>`
              : I18N_ON
                ? `<p class="closed-note">${tr("<strong>Online ordering isn't open yet</strong>, so you can't be charged. To order this item now, email {mail} and we will help you.", { mail: `<a href="mailto:agents@getservices.ai?subject=Order%3A%20${encodeURIComponent(product.title)}">agents@getservices.ai</a>` })}</p>`
                : `<p class="closed-note"><strong>Online payment isn't open yet</strong>, so you can't be charged. To order this item now, email <a href="mailto:agents@getservices.ai?subject=Order%3A%20${encodeURIComponent(product.title)}">agents@getservices.ai</a> and we will reply with a payment link.</p>`
          }
          ${compareHtml(product.title)}
          ${product.description ? `<div class="desc">${esc(product.description)}</div>` : ""}
        </div>
      </article>

      <section id="checkout" class="checkout" hidden aria-labelledby="co-title">
        <h2 id="co-title">${tr("Checkout")}</h2>
        <p class="hint">${tr("Three quick steps. Fields marked * are required. Your order summary stays on screen, so you can change it before you pay.")}</p>
        <ol class="steps" aria-label="${tr("Checkout steps")}">
          <li id="st-1" class="on" aria-current="step">${tr("Delivery")}</li>
          <li id="st-2">${tr("Payment")}</li>
          <li id="st-3">${tr("Place order")}</li>
        </ol>
        <div class="co-grid">
          <div class="co-main">
            <div id="err-summary" class="err-summary" role="alert" tabindex="-1" hidden></div>
            <form id="co-form" novalidate>
              <section id="step-delivery" class="step-card current" aria-labelledby="h-delivery">
                <h3 id="h-delivery">${tr("1. Delivery")} <button type="button" class="edit" id="edit-delivery" hidden>${tr("Edit")}</button></h3>
                <p id="recap-delivery" class="recap" hidden></p>
                <div id="fields-delivery">
                  <p class="eta" id="eta"></p>
                  <div class="grid2">
                    <div><label for="email">${tr("Email")} *</label><input id="email" type="email" autocomplete="email" required maxlength="254" aria-describedby="email-hint">
                      <p class="hint" id="email-hint">${tr("For your receipt and tracking number.")}</p></div>
                    <div><label for="name">${tr("Full name")} *</label><input id="name" autocomplete="name" required maxlength="200"></div>
                    <div><label for="line1">${tr("Address line 1")} *</label><input id="line1" autocomplete="address-line1" required maxlength="200"></div>
                    <div><label for="line2">${tr("Address line 2")}</label><input id="line2" autocomplete="address-line2" maxlength="200" aria-describedby="line2-hint">
                      <p class="hint" id="line2-hint">${tr("Apartment, suite or unit (optional).")}</p></div>
                    <div><label for="city">${tr("City")} *</label><input id="city" autocomplete="address-level2" required maxlength="100"></div>
                    <div><label for="region">${esc(M.region)}${M.regionReq ? " *" : ""}</label><input id="region" autocomplete="address-level1" maxlength="100"${M.regionReq ? " required" : ""}></div>
                    <div${M.noPostal ? " hidden" : ""}><label for="postal">${esc(M.postal)}${M.postalOptional ? "" : " *"}</label><input id="postal" autocomplete="postal-code"${M.postalOptional ? "" : " required"} maxlength="20" placeholder="${esc(M.postalEg)}"></div>
                    ${
                      GULF
                        ? `<div><label for="phone">${tr("Mobile number")} *</label><input id="phone" type="tel" autocomplete="tel" required maxlength="40" inputmode="tel" aria-describedby="phone-hint">
                      <p class="hint" id="phone-hint">${esc(tr("Our courier calls this number to confirm your order and the delivery time. For example {eg}.", { eg: PHONE_EG }))} ${ur("موبائل نمبر ضروری ہے")}</p></div>`
                        : `<div><label for="phone">Phone</label><input id="phone" type="tel" autocomplete="tel" maxlength="40" aria-describedby="phone-hint">
                      <p class="hint" id="phone-hint">Optional, only used by the courier if there's a delivery problem.</p></div>`
                    }
                    ${
                      CPF
                        ? `<div><label for="cpf">CPF *</label><input id="cpf" required maxlength="14" inputmode="numeric" autocomplete="off" placeholder="123.456.789-09" aria-describedby="cpf-hint">
                      <p class="hint" id="cpf-hint">Brazilian customs needs your CPF on the parcel, or it is held. We use it only for delivery. <a href="https://www.gov.br/receitafederal/pt-br/assuntos/meu-cpf" target="_blank" rel="noopener">What is a CPF?</a></p></div>`
                        : ""
                    }
                  </div>
                  <p class="hint">${esc(tr("We deliver within {m} only.", { m: tr(MARKET_NAME) }))}</p>
                  <div class="co-actions"><button id="to-pay" type="button">${tr("Continue to payment")}</button></div>
                </div>
              </section>

              <section id="step-pay" class="step-card" aria-labelledby="h-pay">
                <h3 id="h-pay">${tr("2. Payment")} <button type="button" class="edit" id="edit-pay" hidden>${tr("Edit")}</button></h3>
                <p id="recap-pay" class="recap" hidden></p>
                <div id="fields-pay" hidden>
                  <fieldset class="pay-choice">
                    <legend class="hint">${tr("Choose how to pay.")}</legend>
                    ${
                      GULF
                        ? `<label class="pay-tile${codOpen ? "" : " off"}"><input type="radio" name="pay" value="COD"${codOpen ? " checked" : " disabled"}>
                      <span>${tr("Cash on delivery")} ${ur("ڈیلیوری پر نقد ادائیگی")}<small>${tr("Nothing to pay now. Pay the courier when your order arrives; we call you first to confirm.")}</small></span></label>`
                        : ""
                    }
                    <label class="pay-tile${cardOpen ? "" : " off"}"><input type="radio" name="pay" value="STRIPE"${cardOpen && !codOpen ? " checked" : cardOpen ? "" : " disabled"}>
                      <span>${tr(modes?.stripe === "sandbox" ? "Card (test mode)" : "Card")}<small>${tr(cardOpen ? "Visa, Mastercard, Amex. Apple Pay and Google Pay show up when your device offers them." : "Card payments aren't available right now.")}</small></span></label>
                    <label class="pay-tile${paypalOpen ? "" : " off"}"><input type="radio" name="pay" value="PAYPAL"${!cardOpen && paypalOpen ? " checked" : ""}${paypalOpen ? "" : " disabled"}>
                      <span>${tr(modes?.paypal === "sandbox" ? "PayPal (test mode)" : "PayPal")}<small>${tr("Pay with your PayPal account, or as a guest with a card on PayPal's page.")}</small></span></label>
                  </fieldset>
                  <div class="co-actions"><button id="pay" type="submit"${cardOpen || paypalOpen || codOpen ? "" : " disabled"}>${tr("Continue")}</button></div>
                  <ul class="trust">
                    ${
                      codOpen && !cardOpen
                        ? `<li>${tr("Nothing is charged online: you pay in cash when the order arrives.")}</li>`
                        : `<li>${tr("Secure checkout: card details go straight to {p}, never to us.", { p: cardOpen ? (paypalOpen ? "Stripe or PayPal" : "Stripe") : "PayPal" })}</li>`
                    }
                    <li>${tr("Delivery is included in the price.")}</li>
                    <li>${tr('Questions or returns? See <a href="#help-title">Help &amp; questions</a> below.')}</li>
                  </ul>
                </div>
              </section>
            </form>

            <section id="step-place" class="step-card" aria-labelledby="h-place">
              <h3 id="h-place">${tr("3. Place order")}</h3>
              <div id="card-box" hidden>
                <p class="hint">${tr("Enter your card below. Your bank may ask you to confirm the payment.")} <a href="https://support.stripe.com/" target="_blank" rel="noopener">Stripe Support</a></p>
                <div id="card-element"></div>
                <div class="co-actions"><button id="card-pay" type="button">${tr("Place order")}</button></div>
                <p id="card-msg" class="msg" aria-live="polite"></p>
              </div>
            </section>
            <p id="co-msg" class="msg" aria-live="polite"></p>
          </div>

          <aside class="co-side" aria-label="${tr("Order summary")}">
            <details id="summary" class="summary">
              <summary><span>${tr("Order summary")} <span id="sum-count"></span></span><span><strong id="sum-total"></strong> <span class="chev" aria-hidden="true">&#9662;</span></span></summary>
              <div class="summary-body">
                <div id="sum-lines"></div>
                <p id="sum-msg" class="msg" aria-live="polite"></p>
                <dl class="totals" id="sum-totals"></dl>
                <div id="addons" class="addons" hidden>
                  <h3>${tr("Add before you pay")}</h3>
                  <p class="hint">${tr("Last-minute extras from this shop. One tap adds it to this same order.")}</p>
                  <div id="addon-row" class="addon-row"></div>
                  <p id="addon-msg" class="msg" aria-live="polite"></p>
                </div>
              </div>
            </details>
          </aside>
        </div>
      </section>

      <section id="related" class="panel" hidden aria-labelledby="rel-title">
        <h2 id="rel-title">${tr("You may also like")}</h2>
        <p class="hint">${tr("Similar products from the same department. Tap one to see it, or use the arrows to browse.")}</p>
        <div class="rel-wrap">
          <button type="button" class="rel-arrow prev" aria-label="${tr("Previous products")}">${I18N_ON ? "&#8250;" : "&#8249;"}</button>
          <div id="rel-row" class="rel-row"></div>
          <button type="button" class="rel-arrow next" aria-label="${tr("More products")}">${I18N_ON ? "&#8249;" : "&#8250;"}</button>
        </div>
      </section>`;

    const $ = (id) => document.getElementById(id);
    const sel = $("variant");
    const current = () => variants.find((v) => v.id === sel?.value) || buyable[0] || variants[0];
    if (sel && buyable[0]) sel.value = buyable[0].id;
    const showPrice = () => {
      const v = current();
      if (!v) return ($("price").textContent = tr("Currently unavailable"));
      const sale = v.compareAtPrice && v.compareAtPrice > v.price;
      $("price").innerHTML =
        esc(money(v.price, v.currency)) +
        (sale
          ? `<span class="was">${esc(money(v.compareAtPrice, v.currency))}</span><span class="sale">${tr("Sale")}</span>`
          : "");
      if (CPF && $("br-tax")) $("br-tax").textContent = brl(brImportTax(v.price));
    };
    sel?.addEventListener("change", showPrice);
    showPrice();

    // Colour/Size pickers: find the option matching every choice, show its price and photo, and
    // mark choices that are sold out (or don't exist) given the other choices.
    if (usePickers && sel) {
      const pick = [...document.querySelectorAll("select[data-dim]")];
      const photo = document.querySelector(".product .photo img");
      const firstPhoto = photo?.getAttribute("src") || "";
      const match = (vals) => variants.find((v) => v.options.every((x, d) => x === vals[d]));
      const choose = () => {
        const vals = pick.map((p) => p.value);
        pick.forEach((p, d) => {
          [...p.options].forEach((o) => {
            const v = match(vals.map((x, i) => (i === d ? o.value : x)));
            o.textContent =
              o.value + (!v ? tr(" (not available)") : v.inStock ? "" : tr(" (sold out)"));
          });
        });
        const v = match(vals);
        const ok = !!v && v.inStock;
        sel.value = v ? v.id : "";
        if (v) showPrice();
        if (photo) photo.src = v?.imageUrl ? safeImg(v.imageUrl) : firstPhoto;
        $("opt-hint").textContent = tr(
          ok
            ? "In stock and ready to ship."
            : v
              ? "That choice is sold out. Try another size or colour."
              : "That combination isn't made. Try another size or colour.",
        );
        if ($("buy")) $("buy").disabled = !ok;
        $("add").disabled = !ok;
      };
      // Start on the first in-stock option.
      const start = buyable[0] || variants[0];
      pick.forEach((p, d) => (p.value = start.options[d]));
      pick.forEach((p) => p.addEventListener("change", choose));
      choose();
    }

    let lastSummary = null;
    let locked = false; // true once the order exists: the summary can no longer change
    const showCart = (summary) => {
      lastSummary = summary;
      const n = summary?.cart?.items?.reduce((s, i) => s + i.quantity, 0) || 0;
      cartCount.textContent = !n
        ? ""
        : I18N_ON
          ? tr("Cart: {n} items · {total}", { n, total: money(summary.subtotal, site.currency) })
          : `Cart: ${n} item${n > 1 ? "s" : ""} · ${money(summary.subtotal, site.currency)}`;
      $("go").hidden = !n;
      if (!n) $("checkout").hidden = true;
      renderSummary(summary);
      // chambelli.com's header cart button reads this: item count + this page, opened at #cart.
      if (n) store.set(BAG, { n, url: location.pathname + location.search });
      else store.del(BAG);
    };

    /** The order summary: photos, quantity, Remove, delivery, tax and total. */
    function renderSummary(summary, order) {
      const lines = summary?.lines || [];
      const n = lines.reduce((s, l) => s + l.quantity, 0);
      const total = order ? order.total : summary?.subtotal || 0;
      $("sum-count").textContent = !n
        ? ""
        : I18N_ON
          ? tr("({n} items)", { n })
          : `(${n} item${n > 1 ? "s" : ""})`;
      $("sum-total").textContent = money(total, site.currency);
      $("sum-lines").innerHTML = lines
        .map(
          (l) => `<div class="line" data-v="${esc(l.variantId)}">
            ${l.imageUrl ? `<img src="${esc(safeImg(l.imageUrl))}" alt="" loading="lazy">` : "<span></span>"}
            <div><div class="t">${esc(nameOf(l.title))}</div>
              ${l.option ? `<div class="o">${esc(l.option)}</div>` : ""}
              ${
                locked
                  ? `<div class="o">${tr("Qty {n}", { n: l.quantity })}</div>`
                  : `<span class="stepper"><button type="button" data-q="-1" aria-label="${esc(tr("One fewer {t}", { t: nameOf(l.title) }))}">&minus;</button><span aria-live="polite">${l.quantity}</span><button type="button" data-q="1" aria-label="${esc(tr("One more {t}", { t: nameOf(l.title) }))}"${l.quantity >= (l.maxQuantity || 20) ? " disabled" : ""}>+</button></span><button type="button" class="rm" data-rm="1">${tr("Remove")}</button>`
              }</div>
            <div class="lt">${esc(money(l.lineTotal, site.currency))}</div></div>`,
        )
        .join("");
      const rows = [
        [tr("Subtotal"), money(summary?.subtotal || 0, site.currency)],
        [tr("Delivery"), `<span class="free">${tr("Included")}</span>`],
      ];
      if (CPF)
        // Brazil: estimate only, paid to Correios on delivery, so it is not in the total.
        rows.push([
          `<span lang="pt-BR">Imposto de importação estimado</span>`,
          `<span lang="pt-BR">${esc(brl(brImportTax(summary?.subtotal || 0)))} · pago na entrega</span>`,
        ]);
      else if (TAX_ROW)
        rows.push([
          tr(TAX_ROW[0]),
          order && market === "CA"
            ? money(order.total - (summary?.subtotal || 0), site.currency)
            : tr(TAX_ROW[1]),
        ]);
      $("sum-totals").innerHTML =
        rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") +
        `<dt class="grand">${order || market !== "CA" ? tr("Total") : "Estimated total"}</dt><dd class="grand">${esc(money(total, site.currency))}</dd>`;
      payLabel();
    }

    /** Quantity buttons and Remove in the order summary. */
    $("sum-lines").addEventListener("click", async (ev) => {
      const btn = ev.target.closest("button");
      const row = ev.target.closest(".line");
      if (!btn || !row || locked || !state.cartId) return;
      const line = (lastSummary?.lines || []).find((l) => l.variantId === row.dataset.v);
      if (!line) return;
      const quantity = btn.dataset.rm ? 0 : line.quantity + Number(btn.dataset.q || 0);
      const msg = $("sum-msg");
      row.querySelectorAll("button").forEach((b) => (b.disabled = true));
      msg.className = "msg";
      msg.textContent = tr("Updating…");
      try {
        const { body } = await call(
          `/v1/cart/${encodeURIComponent(state.cartId)}/items/${encodeURIComponent(line.variantId)}`,
          { method: "POST", body: JSON.stringify({ quantity }) },
        );
        msg.textContent = quantity
          ? ""
          : tr('Removed "{t}".', { t: nameOf(line.title).slice(0, 60) });
        showCart(body);
      } catch (e) {
        msg.className = "msg bad";
        msg.textContent = errText(e.code);
        row.querySelectorAll("button").forEach((b) => (b.disabled = false));
      }
    });

    if (state.cartId)
      call(`/v1/cart/${encodeURIComponent(state.cartId)}`)
        .then(({ body }) => {
          if (body?.cart?.status && body.cart.status !== "ACTIVE") {
            state = { sessionId: uuid() };
            save();
            return showCart(null);
          }
          showCart(body);
          // Arriving from the header cart button (#cart): go straight to the order summary and checkout.
          if (location.hash === "#cart" && !$("go").hidden) openCheckout();
        })
        .catch(() => showCart(null));
    else if (location.hash === "#cart") store.del(BAG);

    /**
     * Adds the chosen option (or, for a last-minute add-on, the given variant and quantity);
     * the API answers with the whole cart ({ cart, subtotal }).
     */
    const addToCart = async (retried, item) => {
      const v = item ? { id: item.variantId } : current();
      const qty = item
        ? item.quantity
        : Math.min(20, Math.max(1, parseInt($("qty").value, 10) || 1));
      try {
        const { body } = await call("/v1/cart/items", {
          method: "POST",
          body: JSON.stringify({
            sessionId: state.sessionId,
            websiteId: site.id,
            variantId: v.id,
            quantity: qty,
          }),
        });
        state.cartId = body.cart.id;
        save();
        return body;
      } catch (e) {
        // The saved cart was already checked out: start a fresh one, once.
        if (e.code === "CART_NOT_ORDERABLE" && !retried) {
          state = { sessionId: uuid() };
          save();
          return addToCart(true, item);
        }
        throw e;
      }
    };

    // ------------------------------------------------ related items + last-minute add-ons
    // Both come from the same chambelli.com department as this product, most alike first.
    const marketPath = location.pathname.split("/p/")[0];
    const productLink = (p) =>
      `${marketPath}/p/${encodeURIComponent(p.slug)}?site=${encodeURIComponent(p.site || site.slug)}`;
    const cardImg = (p) =>
      p.imageUrl ? `<img src="${esc(safeImg(p.imageUrl))}" alt="" loading="lazy">` : "";
    call(
      `/v1/products/${encodeURIComponent(product.slug)}/related?market=${encodeURIComponent(market)}${I18N_ON ? `&lang=${LANG}` : ""}`,
    )
      .then(({ body }) => {
        const others = (body?.products || []).filter(
          (p) => p.slug !== product.slug && p.currency === site.currency,
        );
        if (!others.length) return;
        for (const p of others)
          if (p.titleEn && p.title !== p.titleEn) LOCAL_NAMES.set(p.titleEn, p.title);

        // Few related products: hide the scroll arrows rather than show an almost-empty row.
        document.querySelectorAll(".rel-arrow").forEach((a) => (a.hidden = others.length < 4));
        $("rel-row").innerHTML = others
          .slice(0, 16)
          .map(
            (p) => `<a class="rel-card" href="${esc(productLink(p))}">${cardImg(p)}
              <span class="t">${esc(p.title)}</span>
              <span class="p">${esc(money(p.price, p.currency))}</span></a>`,
          )
          .join("");
        $("related").hidden = false;
        const row = $("rel-row");
        const step = () => Math.max(180, row.clientWidth * 0.8);
        document
          .querySelector(".rel-arrow.prev")
          .addEventListener("click", () =>
            row.scrollBy({ left: -step() * DIRX, behavior: "smooth" }),
          );
        document
          .querySelector(".rel-arrow.next")
          .addEventListener("click", () =>
            row.scrollBy({ left: step() * DIRX, behavior: "smooth" }),
          );

        // Add-ons: the 4 lowest-priced other products, easy to add without leaving checkout.
        const addons = [...others].sort((a, b) => a.price - b.price).slice(0, 4);
        $("addon-row").innerHTML = addons
          .map(
            (p, i) => `<div class="addon-card">${cardImg(p)}
              <span class="t">${esc(p.title)}</span>
              <span class="p">${esc(money(p.price, p.currency))}</span>
              <button type="button" class="secondary" data-i="${i}">${tr("Add")}</button></div>`,
          )
          .join("");
        $("addons").hidden = false;
        $("addon-row").addEventListener("click", async (ev) => {
          const btn = ev.target.closest("button[data-i]");
          if (!btn) return;
          const p = addons[Number(btn.dataset.i)];
          const msg = $("addon-msg");
          btn.disabled = true;
          msg.className = "msg";
          msg.textContent = tr("Adding…");
          try {
            showCart(await addToCart(false, { variantId: p.variantId, quantity: 1 }));
            btn.textContent = tr("Added ✓");
            msg.className = "msg good";
            msg.textContent = tr('Added "{t}" to your order.', { t: p.title.slice(0, 60) });
          } catch (e) {
            btn.disabled = false;
            msg.className = "msg bad";
            msg.textContent = errText(e.code);
          }
        });
      })
      .catch(() => {
        /* no related items: the page works without them */
      });

    $("add").addEventListener("click", async () => {
      const btn = $("add");
      const msg = $("add-msg");
      btn.disabled = true;
      msg.className = "msg";
      msg.textContent = tr("Adding…");
      try {
        showCart(await addToCart(false));
        msg.className = "msg good";
        msg.textContent = tr("Added to cart. Press Checkout when you're ready.");
      } catch (e) {
        msg.className = "msg bad";
        msg.textContent = errText(e.code);
      }
      btn.disabled = false;
    });

    // ------------------------------------------------------------------ checkout steps
    // Step 1 Delivery -> step 2 Payment -> step 3 Place order. Steps 1 and 2 fold into one-line
    // recaps with Edit links until the order is created; after that they are locked.
    $("eta").textContent = tr("Delivery included. Usually arrives {when}.", { when: etaText() });
    const wide = window.matchMedia ? window.matchMedia("(min-width: 901px)") : { matches: true };
    $("summary").open = wide.matches;

    function setStep(n) {
      [1, 2, 3].forEach((i) => {
        const li = $(`st-${i}`);
        li.className = i < n ? "done" : i === n ? "on" : "";
        if (i === n) li.setAttribute("aria-current", "step");
        else li.removeAttribute("aria-current");
      });
      $("step-delivery").classList.toggle("current", n === 1);
      $("step-pay").classList.toggle("current", n === 2);
      $("step-place").classList.toggle("current", n === 3);
      $("fields-delivery").hidden = n !== 1;
      $("recap-delivery").hidden = n === 1;
      $("edit-delivery").hidden = n === 1 || locked;
      $("fields-pay").hidden = n !== 2;
      $("recap-pay").hidden = n !== 3;
      $("edit-pay").hidden = n !== 3 || locked;
    }

    const openCheckout = () => {
      $("checkout").hidden = false;
      setStep(1);
      $("checkout").scrollIntoView({ behavior: "smooth", block: "start" });
      const first = [
        "email",
        "name",
        "line1",
        "city",
        "region",
        "postal",
        ...(GULF ? ["phone"] : []),
        ...(CPF ? ["cpf"] : []),
      ].find((id) => !$(id).value && !(id === "postal" && M.noPostal));
      $(first || "pay").focus({ preventScroll: true });
    };
    $("go").addEventListener("click", openCheckout);

    $("buy")?.addEventListener("click", async () => {
      const btn = $("buy");
      const msg = $("add-msg");
      btn.disabled = true;
      msg.className = "msg";
      msg.textContent = tr("One moment…");
      try {
        showCart(await addToCart(false));
        msg.textContent = "";
        openCheckout();
      } catch (e) {
        msg.className = "msg bad";
        msg.textContent = errText(e.code);
      }
      btn.disabled = false;
    });

    $("edit-delivery").addEventListener("click", () => {
      setStep(1);
      $("email").focus();
    });
    $("edit-pay").addEventListener("click", () => setStep(2));

    /** Checks the delivery fields; shows each problem under its field and in a list at the top. */
    const FIELD_NAMES = {
      email: tr("Email"),
      name: tr("Full name"),
      line1: tr("Address line 1"),
      city: tr("City"),
      region: bare(M.region),
      postal: M.postal,
      // Gulf (docs/SA-AE.md): the courier calls this number to confirm, so it is required.
      ...(GULF ? { phone: tr("Mobile number") } : {}),
      // Brazil (docs/BR.md): customs needs the CPF on the parcel.
      ...(CPF ? { cpf: "CPF" } : {}),
    };
    /** Saudi / UAE mobile: 05x xxx xxxx, 5x xxx xxxx, +9665…/+9715… or 009665…/009715….
     *  Pakistan mobile: 03xx xxxxxxx, 3xx xxxxxxx, +923… or 00923…. */
    const GULF_MOBILE_RE = {
      SA: /^(\+?966|00966|0)?5\d{8}$/,
      AE: /^(\+?971|00971|0)?5\d{8}$/,
      PK: /^(\+?92|0092|0)?3\d{9}$/,
    }[market];
    function checkDelivery() {
      const problems = [];
      for (const id of Object.keys(FIELD_NAMES)) {
        const el = $(id);
        const v = el.value.trim();
        let err = "";
        if (el.required && !v) err = tr("Enter your {f}.", { f: FIELD_NAMES[id].toLowerCase() });
        else if (id === "email" && v && !el.checkValidity())
          err = tr("Enter an email like name@example.com.");
        else if (id === "postal" && v && POSTAL_RE && !POSTAL_RE.test(v))
          err = tr("Check your {f}, for example {eg}.", {
            f: bare(M.postal).toLowerCase(),
            eg: M.postalEg,
          });
        else if (
          id === "phone" &&
          v &&
          GULF_MOBILE_RE &&
          !GULF_MOBILE_RE.test(v.replace(/[\s\-().]/g, ""))
        )
          err = tr("Enter a mobile number like {eg}.", { eg: PHONE_EG });
        else if (id === "cpf" && v && !cpfOk(v))
          err = "Check your CPF: 11 digits, like 123.456.789-09.";
        fieldError(el, err);
        if (err) problems.push({ id, err });
      }
      const box = $("err-summary");
      if (!problems.length) {
        box.hidden = true;
        return true;
      }
      box.innerHTML =
        `<strong>${problems.length === 1 ? tr("Please fix this to continue:") : tr("Please fix these {n} things to continue:", { n: problems.length })}</strong><ul>` +
        problems.map((p) => `<li><a href="#${p.id}">${esc(p.err)}</a></li>`).join("") +
        "</ul>";
      box.hidden = false;
      box.focus();
      return false;
    }
    function fieldError(el, err) {
      const id = `${el.id}-err`;
      let p = document.getElementById(id);
      if (!err) {
        el.removeAttribute("aria-invalid");
        p?.remove();
        return;
      }
      if (!p) {
        p = document.createElement("p");
        p.id = id;
        p.className = "err";
        el.insertAdjacentElement("afterend", p);
      }
      p.textContent = err;
      el.setAttribute("aria-invalid", "true");
      el.setAttribute("aria-errormessage", id);
    }
    $("err-summary").addEventListener("click", (ev) => {
      const a = ev.target.closest("a[href^='#']");
      if (!a) return;
      ev.preventDefault();
      $(a.getAttribute("href").slice(1))?.focus();
    });
    [
      "email",
      "name",
      "line1",
      "city",
      "region",
      "postal",
      "phone",
      ...(CPF ? ["cpf"] : []),
    ].forEach((id) => $(id).addEventListener("input", () => fieldError($(id), "")));

    $("to-pay").addEventListener("click", () => {
      if (!checkDelivery()) return;
      const val = (id) => $(id).value.trim();
      $("recap-delivery").textContent = [
        val("name"),
        [val("line1"), val("line2")].filter(Boolean).join(", "),
        [val("city"), val("region"), val("postal")].filter(Boolean).join(" "),
        val("email"),
      ]
        .filter(Boolean)
        .join(" · ");
      setStep(2);
      $("h-pay").scrollIntoView({ behavior: "smooth", block: "start" });
    });

    function provider() {
      const v = document.querySelector('input[name="pay"]:checked')?.value;
      return v === "STRIPE" || v === "COD" ? v : "PAYPAL";
    }
    function payLabel() {
      const total = money(lastSummary?.subtotal || 0, site.currency);
      const est = market === "CA" ? " + tax" : "";
      $("pay").textContent =
        provider() === "COD"
          ? tr("Place order · pay {total} on delivery", { total })
          : provider() === "STRIPE"
            ? tr("Continue to card payment · {total}", { total: total + est })
            : `Continue to PayPal · ${total}${est}`;
    }
    document
      .querySelectorAll('input[name="pay"]')
      .forEach((r) => r.addEventListener("change", payLabel));
    payLabel();

    $("co-form").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const msg = $("co-msg");
      // Enter pressed in a delivery field: go to the payment step, don't start paying yet.
      if ($("fields-pay").hidden) {
        $("to-pay").click();
        return;
      }
      if (!checkDelivery()) {
        setStep(1);
        return;
      }
      if (!state.cartId || !lastSummary?.lines?.length) {
        msg.className = "msg bad";
        msg.textContent = tr("Your cart is empty. Add the item first.");
        return;
      }
      const val = (id) => $(id).value.trim() || undefined;
      const chosen = provider();
      // One key per cart: a retry (e.g. after cancelling on PayPal) reuses the same order.
      state.checkoutKey ||= `web-${uuid()}`;
      save();
      const payBtn = $("pay");
      payBtn.disabled = true;
      msg.className = "msg";
      msg.textContent =
        chosen === "COD"
          ? tr("Placing your order…")
          : chosen === "STRIPE"
            ? tr("Preparing the card form…")
            : "Taking you to PayPal…";
      try {
        const { body } = await call("/v1/checkout", {
          method: "POST",
          body: JSON.stringify({
            cartId: state.cartId,
            websiteId: site.id,
            customerEmail: val("email"),
            customerName: val("name"),
            address: {
              name: val("name"),
              line1: val("line1"),
              line2: val("line2"),
              city: val("city"),
              region: val("region"),
              postalCode: val("postal"),
              country: M.country,
              phone: val("phone"),
              ...(CPF ? { taxId: val("cpf") } : {}),
            },
            paymentProvider: chosen,
            idempotencyKey: state.checkoutKey,
          }),
        });
        store.set(LAST, {
          url: location.href,
          title: product.title,
          siteId: site.id,
          orderNumber: body.orderNumber,
        });
        // Cash on delivery (Saudi Arabia / UAE / Pakistan): the order is placed, nothing to pay online.
        if (body.cashOnDelivery) {
          store.del(cartKey(site.id));
          store.del(BAG);
          app.innerHTML = `<div class="panel"><h2>${tr("Thank you, your order is placed!")} ${ur("شکریہ، آپ کا آرڈر موصول ہو گیا")}</h2>
            <p class="msg good">${tr("Order {ref} is confirmed. Please have {amt} ready to pay when it arrives.", { ref: `<strong>${esc(body.orderNumber)}</strong>`, amt: `<strong>${esc(money(body.total, body.currency))}</strong>` })}</p>
            <p>${tr("Our courier will call {phone} to confirm the order and the delivery time, usually within a day. Delivery takes {a} to {b} days. Your receipt is on its way to {email}.", { phone: `<strong dir="ltr">${esc(val("phone") || "")}</strong>`, a: ETA_MIN, b: ETA_MAX, email: esc(val("email") || tr("your email")) })}</p>
            <p>${tr("Questions? Email {mail}.", { mail: `<a href="mailto:agents@getservices.ai?subject=Order%20${encodeURIComponent(body.orderNumber || "")}">agents@getservices.ai</a>` })}</p>
            <p><a href="${esc(location.pathname + location.search)}">${esc(tr("Back to {t}", { t: product.title }))}</a></p></div>`;
          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }
        // The order now exists: lock the summary and show the real total (with tax in Canada).
        locked = true;
        renderSummary(lastSummary, body);
        $("addons").hidden = true;
        if (chosen === "STRIPE") {
          if (!body.clientSecret)
            throw Object.assign(new Error("NO_CLIENT_SECRET"), { code: "STRIPE_NOT_CONFIGURED" });
          $("recap-pay").textContent = tr("Card · order {ref}", { ref: body.orderNumber });
          setStep(3);
          await showCardForm(body, val("email"));
          msg.textContent = "";
          return;
        }
        if (!body.approveUrl)
          throw Object.assign(new Error("NO_APPROVE_URL"), { code: "PAYPAL_NOT_CONFIGURED" });
        location.assign(body.approveUrl);
      } catch (e) {
        // This cart was already turned into an order: start a fresh cart for the next try.
        if (e.code === "CART_NOT_ORDERABLE") {
          state = { sessionId: uuid() };
          save();
          showCart(null);
        }
        msg.className = "msg bad";
        msg.textContent = errText(e.code);
        payBtn.disabled = false;
      }
    });

    /** Shows Stripe's secure card form for this order (step 3), then confirms the payment. */
    async function showCardForm(order, email) {
      const stripe = await loadStripe(modes.stripePublishableKey);
      // Stripe's form in Chambelli's colors. Help: https://docs.stripe.com/elements/appearance-api
      const elements = stripe.elements({
        clientSecret: order.clientSecret,
        appearance: {
          theme: "stripe",
          variables: {
            colorPrimary: "#534ab7",
            colorText: "#26215c",
            colorDanger: "#a32d2d",
            borderRadius: "8px",
          },
        },
      });
      const card = elements.create("payment", { layout: "tabs" });
      $("card-box").hidden = false;
      card.mount("#card-element");
      $("card-pay").textContent = tr("Place order · {amt}", {
        amt: money(order.total, order.currency),
      });
      $("step-place").scrollIntoView({ behavior: "smooth", block: "start" });
      $("card-pay").onclick = async () => {
        const cmsg = $("card-msg");
        $("card-pay").disabled = true;
        cmsg.className = "msg";
        cmsg.textContent = tr("Processing your payment…");
        const { error } = await stripe.confirmPayment({
          elements,
          confirmParams: {
            return_url: `${location.origin}${marketPath}/checkout/return?stripe=1`,
            receipt_email: email,
          },
        });
        // confirmPayment only returns here when the payment could not go through.
        cmsg.className = "msg bad";
        cmsg.textContent =
          error?.message || tr("The payment did not go through. Please try again.");
        $("card-pay").disabled = false;
      };
    }
  }

  /** Loads Stripe.js once (https://docs.stripe.com/js). */
  function loadStripe(publishableKey) {
    if (!publishableKey)
      return Promise.reject(Object.assign(new Error("NO_KEY"), { code: "STRIPE_NOT_CONFIGURED" }));
    if (window.Stripe) return Promise.resolve(window.Stripe(publishableKey));
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://js.stripe.com/v3/";
      s.onload = () => resolve(window.Stripe(publishableKey));
      s.onerror = () =>
        reject(Object.assign(new Error("STRIPE_LOAD"), { code: "STRIPE_NOT_CONFIGURED" }));
      document.head.appendChild(s);
    });
  }
})();
