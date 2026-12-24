import type { Messages } from "./en";

export const ar: Messages = {
  languageName: "العربية",
  appName: "بقالة",
  description: "أرسل قوائم المشتريات إلى جهات اتصالك.",
  mainNavigation: "القائمة الرئيسية",
  lists: {
    title: "القوائم",
    emptyTitle: "لا توجد قوائم بعد",
    emptyText: "ستظهر قوائم مشترياتك هنا.",
  },
  inbox: {
    title: "الوارد",
    emptyTitle: "صندوق الوارد فارغ",
    emptyText: "ستظهر هنا القوائم التي يرسلها إليك الآخرون.",
  },
  household: {
    title: "البيت",
    emptyTitle: "لا يوجد بيت بعد",
    emptyText: "ستظهر هنا القوائم التي تشاركها مع أهل بيتك.",
  },
  profile: {
    title: "حسابي",
    phone: "رقم جوالك",
    signOut: "تسجيل الخروج",
  },
  signIn: {
    title: "تسجيل الدخول",
    country: "رمز الدولة",
    phone: "رقم الجوال",
    sendCode: "أرسل الرمز",
    codeSent: "أرسلنا رمزًا من ٦ أرقام إلى",
    enterCode: "أدخل الرمز المكون من ٦ أرقام للرقم",
    code: "الرمز",
    verify: "دخول",
    resend: "أرسل رمزًا جديدًا",
    resendIn: "يمكنك طلب رمز جديد بعد",
    changeNumber: "تغيير الرقم",
    errors: {
      invalidPhone: "أدخل رقم جوال صحيحًا.",
      invalidCode: "الرمز مكون من ٦ أرقام.",
      wrongCode: "الرمز غير صحيح. تأكد منه وحاول مرة أخرى.",
      expired: "لم يعد هذا الرمز صالحًا. اطلب رمزًا جديدًا.",
      tooManyAttempts: "محاولات خاطئة كثيرة. اطلب رمزًا جديدًا.",
      tooManyGuesses: "محاولات خاطئة كثيرة لهذا الرقم. حاول مرة أخرى غدًا.",
      cooldown: "انتظر قليلًا قبل طلب رمز آخر.",
      tooManyCodes: "طُلبت رموز كثيرة. حاول مرة أخرى لاحقًا.",
      sendFailed: "تعذر إرسال الرمز. حاول مرة أخرى.",
      smsUnavailable: "لا يمكننا إرسال الرموز الآن. حاول مرة أخرى لاحقًا.",
      unavailable: "تسجيل الدخول لا يعمل الآن. حاول مرة أخرى لاحقًا.",
    },
  },
  sms: {
    code: "رمز الدخول إلى بقالة هو",
  },
  notFound: {
    title: "الصفحة غير موجودة",
    text: "لم نجد الصفحة التي طلبتها.",
    home: "اذهب إلى قوائمك",
  },
  error: {
    title: "حدث خطأ",
    text: "حاول مرة أخرى بعد قليل.",
    retry: "حاول مرة أخرى",
  },
};
