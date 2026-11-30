/* ═══════════════════════════════════════════════════════
   BLINK PARTNER — Main Logic
   Requires firestore.rules update for full functionality
═══════════════════════════════════════════════════════ */

import { auth, db } from "./partner-firebase.js";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";
import {
  doc, getDoc, getDocs, updateDoc, onSnapshot, collection, query,
  where, orderBy, runTransaction, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

/* ===================== STATE ===================== */
const state = {
  user: null,
  partnerData: null,
  restaurantId: null,
  restaurantData: null,
  orders: [],
  products: [],
  productsLoaded: false,
  productsLoadError: false,
  unsubscribers: [],
  audioEnabled: false,
  audioInterval: null,
  pendingAcceptOrder: null,
  pendingRejectOrder: null,
  confirmCallback: null,
  completedFilter: "all",
  productSearch: "",
  tempCloseTick: null
};

/* ===================== DOM SHORTCUT ===================== */
const $ = id => document.getElementById(id);


/* ===================== LANGUAGE SYSTEM ===================== */

const translations = {
  fr: {
    "اللغة / Langue / Language": "Langue / Language",
    "جاري تحميل التطبيق...": "Chargement de l’application...",
    "مرحباً بعودتك": "Bon retour",
    "سجل الدخول لإدارة طلبات مطعمك": "Connectez-vous pour gérer les commandes de votre restaurant",
    "البريد الإلكتروني": "Adresse e-mail",
    "كلمة المرور": "Mot de passe",
    "أدخل كلمة المرور": "Entrez votre mot de passe",
    "تسجيل الدخول": "Se connecter",
    "حسابك محمي بواسطة Blink": "Votre compte est protégé par Blink",
    "القائمة": "Menu",
    "الإشعارات": "Notifications",
    "إغلاق": "Fermer",
    "غير متصل": "Déconnecté",
    "الطلبات الجديدة": "Nouvelles commandes",
    "قيد التحضير": "En préparation",
    "مكتملة وملغاة": "Terminées et annulées",
    "المنتجات": "Produits",
    "الإحصائيات": "Statistiques",
    "الإعدادات": "Paramètres",
    "تسجيل الخروج": "Se déconnecter",
    "مرحباً بك في Blink": "Bienvenue sur Blink",
    "حالة العمل": "État du restaurant",
    "استعد لاستقبال الطلبات": "Préparez-vous à recevoir des commandes",
    "قم بتفعيل الحالة لتستقبل الطلبات": "Activez le statut pour recevoir des commandes",
    "طلبات جديدة": "Nouvelles commandes",
    "لا توجد طلبات جديدة": "Aucune nouvelle commande",
    "ستظهر هنا الطلبات الجديدة من الزبائن": "Les nouvelles commandes apparaîtront ici",
    "الطلبات قيد التحضير": "Commandes en préparation",
    "لا توجد طلبات قيد التحضير": "Aucune commande en préparation",
    "الطلبات المقبولة ستظهر هنا": "Les commandes acceptées apparaîtront ici",
    "سجل الطلبات": "Historique des commandes",
    "لا توجد طلبات سابقة": "Aucune commande précédente",
    "سيظهر سجل الطلبات هنا": "L’historique des commandes apparaîtra ici",
    "الكل": "Tout",
    "مكتملة": "Terminées",
    "ملغاة": "Annulées",
    "مرفوضة": "Refusées",
    "إدارة قائمة الطعام": "Gestion du menu",
    "يمكنك فقط تفعيل أو تعطيل المنتجات. لإضافة أو تعديل الأسعار، تواصل مع فريق Blink.": "Vous pouvez activer ou désactiver les produits. Pour ajouter des produits ou modifier les prix, contactez l’équipe Blink.",
    "ابحث باسم المنتج...": "Rechercher un produit...",
    "لا توجد منتجات": "Aucun produit",
    "أداء اليوم": "Performance du jour",
    "تحديث": "Actualiser",
    "طلبات اليوم": "Commandes du jour",
    "قيمة الطلبات": "Valeur des commandes",
    "أفضل المنتجات اليوم": "Meilleurs produits du jour",
    "لا توجد بيانات بعد": "Aucune donnée pour le moment",
    "إعدادات المطعم": "Paramètres du restaurant",
    "ساعات العمل": "Horaires d’ouverture",
    "وقت التحضير الافتراضي": "Temps de préparation par défaut",
    "بالدقائق": "En minutes",
    "حفظ": "Enregistrer",
    "إيقاف مؤقت": "Fermeture temporaire",
    "15 دقيقة": "15 minutes",
    "30 دقيقة": "30 minutes",
    "60 دقيقة": "60 minutes",
    "إغلاق طارئ": "Fermeture d’urgence",
    "معلومات الحساب": "Informations du compte",
    "رقم الهاتف:": "Téléphone :",
    "جديدة": "Nouvelles",
    "التحضير": "Préparation",
    "تفاصيل الطلب": "Détails de la commande",
    "قبول الطلب": "Accepter la commande",
    "حدد وقت التحضير المتوقع لهذا الطلب": "Sélectionnez le temps de préparation estimé",
    "وقت التحضير (دقيقة)": "Temps de préparation (minutes)",
    "إلغاء": "Annuler",
    "رفض الطلب": "Refuser la commande",
    "سبب الرفض *": "Motif du refus *",
    "-- اختر سبباً --": "-- Choisir un motif --",
    "نفاد المخزون": "Rupture de stock",
    "مشغول جداً": "Trop occupé",
    "سنغلق قريباً": "Fermeture imminente",
    "منتج غير متوفر": "Produit indisponible",
    "مشكلة في العنوان": "Problème d’adresse",
    "سبب آخر": "Autre motif",
    "ملاحظات (اختياري)": "Remarques (facultatif)",
    "وضح للزبون سبب الرفض...": "Expliquez au client le motif du refus...",
    "تأكيد الرفض": "Confirmer le refus",
    "تأكيد": "Confirmer",
    "هل أنت متأكد؟": "Êtes-vous sûr ?",
    "المطعم": "Restaurant",
    "مطعمك": "Votre restaurant",
    "عميل": "Client",
    "منتج": "Produit",
    "عام": "Général",
    "الإجمالي": "Total",
    "ملاحظة:": "Remarque :",
    "المنتجات": "Produits",
    "لا توجد تفاصيل": "Aucun détail",
    "العميل:": "Client :",
    "هاتف:": "Téléphone :",
    "العنوان:": "Adresse :",
    "طريقة الدفع:": "Mode de paiement :",
    "نقدي": "Espèces",
    "مدفوع مسبقاً": "Payé à l’avance",
    "وقت القبول:": "Heure d’acceptation :",
    "وقت التحضير:": "Temps de préparation :",
    "السائق:": "Livreur :",
    "حالة المطعم": "Statut du restaurant",
    "مفتوح": "Ouvert",
    "مغلق": "Fermé",
    "عطلة": "Fermé",
    "جديد": "Nouveau",
    "مرفوض": "Refusé",
    "مكتمل": "Terminé",
    "ملغي": "Annulé",
    "جاهز": "Prêt",
    "في التوصيل": "En livraison"
    
  },

  en: {
    "اللغة / Langue / Language": "Language",
"جاري تحميل التطبيق...": "Loading application...",
    "مرحباً بعودتك": "Welcome back",
    "سجل الدخول لإدارة طلبات مطعمك": "Sign in to manage your restaurant orders",
    "البريد الإلكتروني": "Email",
    "كلمة المرور": "Password",
    "أدخل كلمة المرور": "Enter your password",
    "تسجيل الدخول": "Sign in",
    "حسابك محمي بواسطة Blink": "Your account is protected by Blink",
    "القائمة": "Menu",
    "الإشعارات": "Notifications",
    "إغلاق": "Close",
    "غير متصل": "Offline",
    "الطلبات الجديدة": "New orders",
    "قيد التحضير": "Preparing",
    "مكتملة وملغاة": "Completed and cancelled",
    "المنتجات": "Products",
    "الإحصائيات": "Statistics",
    "الإعدادات": "Settings",
    "تسجيل الخروج": "Log out",
    "مرحباً بك في Blink": "Welcome to Blink",
    "حالة العمل": "Restaurant status",
    "استعد لاستقبال الطلبات": "Get ready to receive orders",
    "قم بتفعيل الحالة لتستقبل الطلبات": "Turn on your status to receive orders",
    "طلبات جديدة": "New orders",
    "لا توجد طلبات جديدة": "No new orders",
    "ستظهر هنا الطلبات الجديدة من الزبائن": "New customer orders will appear here",
    "الطلبات قيد التحضير": "Orders in preparation",
    "لا توجد طلبات قيد التحضير": "No orders being prepared",
    "الطلبات المقبولة ستظهر هنا": "Accepted orders will appear here",
    "سجل الطلبات": "Order history",
    "لا توجد طلبات سابقة": "No previous orders",
    "سيظهر سجل الطلبات هنا": "Order history will appear here",
    "الكل": "All",
    "مكتملة": "Completed",
    "ملغاة": "Cancelled",
    "مرفوضة": "Rejected",
    "إدارة قائمة الطعام": "Menu management",
    "يمكنك فقط تفعيل أو تعطيل المنتجات. لإضافة أو تعديل الأسعار، تواصل مع فريق Blink.": "You can only enable or disable products. To add products or change prices, contact the Blink team.",
    "ابحث باسم المنتج...": "Search products...",
    "لا توجد منتجات": "No products",
    "أداء اليوم": "Today's performance",
    "تحديث": "Refresh",
    "طلبات اليوم": "Today's orders",
    "قيمة الطلبات": "Order value",
    "أفضل المنتجات اليوم": "Top products today",
    "لا توجد بيانات بعد": "No data yet",
    "إعدادات المطعم": "Restaurant settings",
    "ساعات العمل": "Working hours",
    "وقت التحضير الافتراضي": "Default preparation time",
    "بالدقائق": "In minutes",
    "حفظ": "Save",
    "إيقاف مؤقت": "Temporary closure",
    "15 دقيقة": "15 minutes",
    "30 دقيقة": "30 minutes",
    "60 دقيقة": "60 minutes",
    "إغلاق طارئ": "Emergency closure",
    "معلومات الحساب": "Account information",
    "رقم الهاتف:": "Phone:",
    "جديدة": "New",
    "التحضير": "Preparing",
    "تفاصيل الطلب": "Order details",
    "قبول الطلب": "Accept order",
    "حدد وقت التحضير المتوقع لهذا الطلب": "Set the estimated preparation time",
    "وقت التحضير (دقيقة)": "Preparation time (minutes)",
    "إلغاء": "Cancel",
    "رفض الطلب": "Reject order",
    "سبب الرفض *": "Reason for rejection *",
    "-- اختر سبباً --": "-- Select a reason --",
    "نفاد المخزون": "Out of stock",
    "مشغول جداً": "Too busy",
    "سنغلق قريباً": "Closing soon",
    "منتج غير متوفر": "Item unavailable",
    "مشكلة في العنوان": "Address issue",
    "سبب آخر": "Other reason",
    "ملاحظات (اختياري)": "Notes (optional)",
    "وضح للزبون سبب الرفض...": "Explain the reason to the customer...",
    "تأكيد الرفض": "Confirm rejection",
    "تأكيد": "Confirm",
    "هل أنت متأكد؟": "Are you sure?",
    "المطعم": "Restaurant",
    "مطعمك": "Your restaurant",
    "عميل": "Customer",
    "منتج": "Product",
    "عام": "General",
    "الإجمالي": "Total",
    "ملاحظة:": "Note:",
    "لا توجد تفاصيل": "No details",
    "العميل:": "Customer:",
    "هاتف:": "Phone:",
    "العنوان:": "Address:",
    "طريقة الدفع:": "Payment method:",
    "نقدي": "Cash",
    "مدفوع مسبقاً": "Paid in advance",
    "وقت القبول:": "Accepted at:",
    "وقت التحضير:": "Preparation time:",
    "السائق:": "Driver:",
    "حالة المطعم": "Restaurant status",
    "مفتوح": "Open",
    "مغلق": "Closed",
    "عطلة": "Closed",
    "جديد": "New",
    "مرفوض": "Rejected",
    "مكتمل": "Completed",
    "ملغي": "Cancelled",
    "جاهز": "Ready",
    "في التوصيل": "Out for delivery"
  }
};

const LANGUAGE_KEY = "blink_partner_language";
let currentLanguage = localStorage.getItem(LANGUAGE_KEY) || "ar";
const originalTextNodes = new WeakMap();
const originalAttributes = new WeakMap();

function translateText(text) {
  const dictionary = translations[currentLanguage] || {};
  return dictionary[text] || text;
}

function translateElement(root = document.body) {
  if (!root) return;

  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (!node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (node.parentElement?.closest("script, style, textarea, input")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  let node;
  while ((node = walker.nextNode())) {
    if (!originalTextNodes.has(node)) {
      originalTextNodes.set(node, node.nodeValue);
    }

    const original = originalTextNodes.get(node);
    const trimmed = original.trim();
    const translated = translateText(trimmed);

    node.nodeValue = original.replace(trimmed, translated);
  }

  root.querySelectorAll("[placeholder], [aria-label], [title]").forEach(el => {
    ["placeholder", "aria-label", "title"].forEach(attr => {
      if (!el.hasAttribute(attr)) return;

      let saved = originalAttributes.get(el);
      if (!saved) {
        saved = {};
        originalAttributes.set(el, saved);
      }

      if (!(attr in saved)) saved[attr] = el.getAttribute(attr);
      el.setAttribute(attr, translateText(saved[attr]));
    });
  });
}

function applyLanguage(language) {
  currentLanguage = ["ar", "fr", "en"].includes(language) ? language : "ar";
  localStorage.setItem(LANGUAGE_KEY, currentLanguage);

  const isArabic = currentLanguage === "ar";
  document.documentElement.lang = currentLanguage;
  document.documentElement.dir = isArabic ? "rtl" : "ltr";

  translateElement(document.body);

  const selector = $("languageSelect");
  if (selector) selector.value = currentLanguage;
}

function setupLanguageSelector() {
  const selector = $("languageSelect");
  if (!selector) return;

  selector.value = currentLanguage;
  selector.addEventListener("change", () => {
    applyLanguage(selector.value);
  });

  applyLanguage(currentLanguage);
}

// ترجم النصوص التي تظهر لاحقاً داخل الطلبات والنوافذ
const languageObserver = new MutationObserver(mutations => {
  if (!currentLanguage || currentLanguage === "ar") return;

  mutations.forEach(mutation => {
    mutation.addedNodes.forEach(node => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!originalTextNodes.has(node)) {
          originalTextNodes.set(node, node.nodeValue);
        }
        const original = originalTextNodes.get(node);
        const trimmed = original.trim();
        node.nodeValue = original.replace(trimmed, translateText(trimmed));
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        translateElement(node);
      }
    });
  });
});

languageObserver.observe(document.body, {
  childList: true,
  subtree: true
});

/* ===================== HELPERS ===================== */
function setText(id, v) { const el = $(id); if (el) el.textContent = v ?? ""; }
function setHTML(id, html) { const el = $(id); if (el) el.innerHTML = html; }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
function toDate(v) {
  if (!v) return null;
  if (typeof v.toDate === "function") return v.toDate();
  if (typeof v === "object" && typeof v.seconds === "number") {
    return new Date(v.seconds * 1000 + (v.nanoseconds || 0) / 1e6);
  }
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}
function formatTime(date) {
  if (!date) return "—";
  const d = date instanceof Date ? date : toDate(date);
  if (!d) return "—";
  return d.toLocaleTimeString("ar-MA", { hour: "2-digit", minute: "2-digit" });
}

// ✅ دالة حساب المسافة بين نقطتين بالكيلومتر
function getDistanceFromLatLonInKm(lat1, lon1, lat2, lon2) {
  const R = 6371; // نصف قطر الأرض
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}




function formatDateTime(date) {
  if (!date) return "—";
  const d = date instanceof Date ? date : toDate(date);
  if (!d) return "—";
  return d.toLocaleString("ar-MA", {
    month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
}
function timeAgo(date) {
  if (!date) return "—";
  const diff = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diff < 10) return "الآن";
  if (diff < 60) return `منذ ${diff} ثانية`;
  if (diff < 3600) return `منذ ${Math.floor(diff / 60)} د`;
  if (diff < 86400) return `منذ ${Math.floor(diff / 3600)} س`;
  return formatDateTime(date);
}
function formatMoney(n) {
  return `${Number(n || 0).toFixed(2)} DH`;
}
// ✅ دالة التحقق مما إذا كان التاريخ هو "اليوم" بتوقيت المغرب
function isTodayMorocco(date) {
  if (!date) return false;
  const now = new Date();
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const orderDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return todayStr === orderDateStr;
}
function countdownStr(msLeft) {
  if (msLeft <= 0) return "00:00";
  const totalSec = Math.floor(msLeft / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
function refreshIcons() {
  if (window.lucide?.createIcons) {
    try { window.lucide.createIcons(); } catch (e) {}
  }
}

/* ===================== TOAST ===================== */
function showToast(msg, type = "success") {
  const container = $("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 300);
  }, 3500);
}

/* ===================== AUDIO ===================== */
const beepAudio = new Audio("https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3");
beepAudio.preload = "auto";

function playBeep() {
  try {
    beepAudio.currentTime = 0;
    beepAudio.volume = 1;
    beepAudio.play().catch(() => {});
  } catch (_) {}
}

function startAudioLoop() {
  if (state.audioInterval) return;
  playBeep();
  state.audioInterval = setInterval(playBeep, 1500);
}

function stopAudioLoop() {
  if (state.audioInterval) {
    clearInterval(state.audioInterval);
    state.audioInterval = null;
  }
}

function enableAudio() {
  return new Promise((resolve, reject) => {
    beepAudio.currentTime = 0;
    beepAudio.volume = 0.85;
    const p = beepAudio.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        beepAudio.pause();
        beepAudio.currentTime = 0;
        state.audioEnabled = true;
        resolve();
      }).catch(reject);
    } else {
      beepAudio.pause();
      state.audioEnabled = true;
      resolve();
    }
  });
}
// محاولة تفعيل الصوت تلقائياً عند فتح التطبيق
enableAudio()
  .then(() => {
    manageAudioForNewOrders();
  })
  .catch(() => {
    // إذا منع المتصفح التشغيل التلقائي،
    // يتم التفعيل عند أول تفاعل مع الصفحة
  });

// التفعيل عند أول لمسة أو ضغط داخل الصفحة
async function unlockPartnerAudio() {
  if (state.audioEnabled) return;
  
  try {
    await enableAudio();
    manageAudioForNewOrders();
  } catch (err) {
    console.log("Audio requires user interaction:", err);
  }
}

document.addEventListener("pointerdown", unlockPartnerAudio, {
  once: true
});

document.addEventListener("keydown", unlockPartnerAudio, {
  once: true
});




/* ===================== LOGIN ===================== */
$("loginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("loginEmail")?.value.trim();
  const password = $("loginPassword")?.value;
  const errEl = $("loginError");
  const btn = $("loginBtn");

  if (errEl) errEl.textContent = "";
  if (!email || !password) {
    if (errEl) errEl.textContent = "أدخل البريد وكلمة المرور";
    return;
  }

  if (btn) { btn.disabled = true; btn.textContent = "جاري الدخول..."; }
  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    console.error("Login error:", err);
    let msg = "تعذر تسجيل الدخول";
    if (err.code === "auth/invalid-credential" || err.code === "auth/wrong-password") {
      msg = "البريد أو كلمة المرور غير صحيحة";
    } else if (err.code === "auth/too-many-requests") {
      msg = "محاولات كثيرة. حاول لاحقاً";
    } else if (err.code === "auth/network-request-failed") {
      msg = "تعذر الاتصال. تحقق من الإنترنت";
    }
    if (errEl) errEl.textContent = msg;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "تسجيل الدخول"; }
  }
});

$("logoutBtn")?.addEventListener("click", async () => {
  try {
    cleanup();
    await signOut(auth);
  } catch (err) {
    console.error("Logout error:", err);
  }
});

/* ===================== CLEANUP ===================== */
function cleanup() {
  state.unsubscribers.forEach((unsub) => {
    try { unsub(); } catch (_) {}
  });
  state.unsubscribers = [];

  stopAudioLoop();

  if (state.tempCloseTick) {
    clearInterval(state.tempCloseTick);
    state.tempCloseTick = null;
  }

  state.user = null;
  state.partnerData = null;
  state.restaurantId = null;
  state.restaurantData = null;
  state.orders = [];
  state.products = [];
  state.productsLoaded = false;
  state.productsLoadError = false;
}

/* ===================== AUTH STATE ===================== */
onAuthStateChanged(auth, async (user) => {
  const loader = $("appLoader");

  if (!user) {
    cleanup();
    if (loader) loader.classList.add("hidden");
    $("view-login")?.classList.add("active");
    $("mainApp")?.classList.add("hidden");
    refreshIcons();
    return;
  }

  try {
    // 1. Get user doc
    const userSnap = await getDoc(doc(db, "users", user.uid));
    if (!userSnap.exists()) throw new Error("USER_NOT_FOUND");

    const userData = userSnap.data();
    if (userData.role !== "partner") throw new Error("NOT_PARTNER");

    const restaurantId = userData.restaurantId;
    if (!restaurantId) throw new Error("NO_RESTAURANT_LINK");

    // 2. Get restaurant
    const restSnap = await getDoc(doc(db, "restaurants", restaurantId));
    if (!restSnap.exists()) throw new Error("RESTAURANT_NOT_FOUND");

    // 3. Set state
    state.user = user;
    state.partnerData = userData;
    state.restaurantId = restaurantId;
    state.restaurantData = { id: restaurantId, ...restSnap.data() };

    // 4. Show app
    $("view-login")?.classList.remove("active");
    $("mainApp")?.classList.remove("hidden");
    if (loader) loader.classList.add("hidden");

    // 5. Setup
    setupHeader();
    setupListeners();
    setupNavigation();
    setupOpenToggle();
    setupAcceptModal();
    setupRejectModal();
    setupCompletedFilters();
    setupProductSearch();
    renderAll();

    refreshIcons();
  } catch (err) {
    console.error("Auth flow error:", err);
    let msg = "تعذر تحميل الحساب";
    if (err.message === "NOT_PARTNER") msg = "هذا الحساب ليس حساب مطعم شريك";
    else if (err.message === "NO_RESTAURANT_LINK") msg = "لا يوجد مطعم مرتبط بحسابك";
    else if (err.message === "RESTAURANT_NOT_FOUND") msg = "ملف المطعم غير موجود";

    showToast(msg, "error");
    setTimeout(async () => {
      try { await signOut(auth); } catch (_) {}
    }, 1500);
  }
});

/* ===================== HEADER ===================== */
function setupHeader() {
  const name = state.restaurantData?.name || "المطعم";
  setText("headerRestaurantName", name);
  setText("restaurantNameHome", name);
  setText("menuName", name);
  setText("settingsRestaurantName", name);
  setText("menuPhone", state.restaurantData?.phone || "—");
  setText("settingsPhone", state.restaurantData?.phone || "—");
  setText("settingsEmail", state.user?.email || "—");

  const avatar = $("menuAvatar");
  if (avatar) {
    const image = state.restaurantData?.image || state.restaurantData?.logo;
    if (image) {
      avatar.src = image;
      avatar.onerror = () => {
        avatar.onerror = null;
        avatar.src = placeholderRestaurant();
      };
    } else {
      avatar.src = placeholderRestaurant();
    }
  }
}

function placeholderRestaurant() {
  const letter = (state.restaurantData?.name || "B").trim()[0].toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120">
    <rect width="120" height="120" fill="#059669"/>
    <text x="50%" y="50%" dy=".35em" text-anchor="middle" fill="#fff" font-family="Arial" font-size="56" font-weight="700">${letter}</text>
  </svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

/* ===================== LISTENERS ===================== */
function setupListeners() {
  // Restaurant snapshot
  const restUnsub = onSnapshot(
    doc(db, "restaurants", state.restaurantId),
    (snap) => {
      if (!snap.exists()) return;
      state.restaurantData = { id: snap.id, ...snap.data() };
      renderStatusCard();
      renderSettings();
      checkTempCloseAutoReopen();
    },
    (err) => console.error("Restaurant listener:", err)
  );
  state.unsubscribers.push(restUnsub);

  // Orders snapshot
  const ordersQ = query(
    collection(db, "orders"),
    where("restaurantId", "==", state.restaurantId),
    orderBy("createdAt", "desc")
  );

  const ordersUnsub = onSnapshot(
    ordersQ,
    (snap) => {
      state.orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAll();
      manageAudioForNewOrders();
    },
    (err) => {
      console.error("Orders listener:", err);
      if (err.code === "failed-precondition") {
        showToast("يجب إنشاء Index في Firebase (restaurantId + createdAt)", "error");
      }
    }
  );
  state.unsubscribers.push(ordersUnsub);

  // Products snapshot
 // Products snapshot
state.productsLoaded = false;
state.productsLoadError = false;
state.products = [];
renderProducts();

const productsUnsub = onSnapshot(
  collection(db, "restaurants", state.restaurantId, "menu"),
  
  (snap) => {
    state.products = snap.docs.map((d) => ({
      id: d.id,
      ...d.data()
    }));
    
    state.productsLoaded = true;
    state.productsLoadError = false;
    
    renderProducts();
  },
  
  (err) => {
    console.error("Products listener error:", err);
    
    state.productsLoaded = true;
    state.productsLoadError = true;
    
    renderProducts();
    
    showToast("تعذر تحميل المنتجات. تحقق من الاتصال والصلاحيات.", "error");
  }
);

state.unsubscribers.push(productsUnsub);
}

/* ===================== AUDIO FOR NEW ORDERS ===================== */
function manageAudioForNewOrders() {
  const newOrders = state.orders.filter((o) => o.confirmationStatus === "pending");

  if (newOrders.length > 0 && state.audioEnabled) {
    if (!state.audioInterval) startAudioLoop();
  } else {
    stopAudioLoop();
  }
}

/* ===================== STATUS ===================== */
function getRestaurantOpenState() {
  const r = state.restaurantData || {};

  if (r.emergencyClosed === true) {
    return { state: "emergency", isOpen: false, label: "إغلاق طارئ" };
  }

  const tempUntil = toDate(r.tempClosedUntil);
  if (tempUntil && tempUntil.getTime() > Date.now()) {
    return { state: "temp", isOpen: false, label: "إغلاق مؤقت", until: tempUntil };
  }

  if (r.isOpen === true) {
    return { state: "open", isOpen: true, label: "مفتوح" };
  }

  return { state: "closed", isOpen: false, label: "مغلق" };
}

function renderStatusCard() {
  const openInfo = getRestaurantOpenState();

  // Toggle switch
  const toggle = $("openToggle");
  if (toggle) toggle.checked = openInfo.isOpen;
  setText("openStatusText", openInfo.label);

  // Menu status badge
  const menuBadge = $("menuStatusBadge");
  if (menuBadge) {
    menuBadge.classList.toggle("is-open", openInfo.isOpen);
    setText("menuStatusText", openInfo.label);
  }

  // Status card
  const card = $("statusCard");
  if (card) {
    card.classList.remove("is-closed", "is-busy", "is-temp-closed");
    if (openInfo.state === "closed") card.classList.add("is-closed");
    else if (openInfo.state === "temp") card.classList.add("is-temp-closed");
  }

  if (openInfo.state === "open") {
    setText("statusCardTitle", "المطعم مفتوح");
    setText("statusCardSub", "يستقبل الطلبات الآن");
  } else if (openInfo.state === "temp" && openInfo.until) {
    const remaining = Math.max(0, openInfo.until.getTime() - Date.now());
    setText("statusCardTitle", "إغلاق مؤقت");
    setText("statusCardSub", `يعود بعد ${countdownStr(remaining)}`);
  } else if (openInfo.state === "emergency") {
    setText("statusCardTitle", "إغلاق طارئ");
    setText("statusCardSub", "لن تستقبل طلبات حتى تفتح المطعم يدوياً");
  } else {
    setText("statusCardTitle", "المطعم مغلق");
    setText("statusCardSub", "قم بتفعيل الحالة لاستقبال الطلبات");
  }

  // Menu working hours
  const wh = state.restaurantData?.workingHours;
  if (wh) {
    const today = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date().getDay()];
    const day = wh[today];
    if (day && !day.closed) {
      setText("menuWorkingHours", `${day.open || "—"} - ${day.close || "—"}`);
    } else {
      setText("menuWorkingHours", "عطلة اليوم");
    }
  }
}

/* ===================== OPEN TOGGLE ===================== */
function setupOpenToggle() {
  const toggle = $("openToggle");
  if (!toggle) return;

  toggle.onchange = async (e) => {
    const wantOpen = e.target.checked;
    toggle.disabled = true;

    try {
      const ref = doc(db, "restaurants", state.restaurantId);
      await updateDoc(ref, {
        isOpen: wantOpen,
        tempClosedUntil: null,
        emergencyClosed: false,
        updatedAt: serverTimestamp()
      });
      showToast(wantOpen ? "تم فتح المطعم" : "تم إغلاق المطعم");
    } catch (err) {
      console.error("Toggle error:", err);
      e.target.checked = !wantOpen;
      if (err.code === "permission-denied") {
        showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
      } else {
        showToast("تعذر تغيير الحالة", "error");
      }
    } finally {
      toggle.disabled = false;
    }
  };
}

/* ===================== TEMP CLOSE ===================== */
window.temporaryClose = async function (minutes) {
  try {
    const until = new Date(Date.now() + minutes * 60000);
    await updateDoc(doc(db, "restaurants", state.restaurantId), {
      isOpen: false,
      tempClosedUntil: Timestamp.fromDate(until),
      emergencyClosed: false,
      updatedAt: serverTimestamp()
    });
    showToast(`تم الإغلاق المؤقت لمدة ${minutes} دقيقة`);
  } catch (err) {
    console.error("Temp close error:", err);
    if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
    } else {
      showToast("تعذر الإغلاق المؤقت", "error");
    }
  }
};

window.cancelTemporaryClose = async function () {
  try {
    await updateDoc(doc(db, "restaurants", state.restaurantId), {
      isOpen: true,
      tempClosedUntil: null,
      updatedAt: serverTimestamp()
    });
    showToast("تم إلغاء الإغلاق المؤقت");
  } catch (err) {
    showToast("تعذر الإلغاء", "error");
  }
};

function checkTempCloseAutoReopen() {
  const r = state.restaurantData || {};
  const tempUntil = toDate(r.tempClosedUntil);
  if (!tempUntil) return;

  const remaining = tempUntil.getTime() - Date.now();

  if (remaining <= 0 && r.isOpen === false && r.emergencyClosed !== true) {
    // Auto reopen
    updateDoc(doc(db, "restaurants", state.restaurantId), {
      isOpen: true,
      tempClosedUntil: null,
      updatedAt: serverTimestamp()
    }).then(() => {
      showToast("انتهى الإغلاق المؤقت. المطعم مفتوح الآن.");
    }).catch(() => {});
    return;
  }

  // Live countdown
  if (state.tempCloseTick) clearInterval(state.tempCloseTick);
  const statusEl = $("tempCloseStatus");
  const remainingEl = $("tempCloseRemaining");

  if (statusEl) statusEl.classList.remove("hidden");

  state.tempCloseTick = setInterval(() => {
    const left = tempUntil.getTime() - Date.now();
    if (left <= 0) {
      if (statusEl) statusEl.classList.add("hidden");
      clearInterval(state.tempCloseTick);
      state.tempCloseTick = null;
      return;
    }
    if (remainingEl) remainingEl.textContent = countdownStr(left);
  }, 1000);

  if (remainingEl) remainingEl.textContent = countdownStr(remaining);
}

/* ===================== EMERGENCY CLOSE ===================== */
window.toggleEmergencyClose = async function () {
  const isEmergency = state.restaurantData?.emergencyClosed === true;

  if (!isEmergency) {
    if (!confirm("تفعيل الإغلاق الطارئ سيوقف كل الطلبات فوراً. متابعة؟")) return;
  }

  try {
    await updateDoc(doc(db, "restaurants", state.restaurantId), {
      emergencyClosed: !isEmergency,
      isOpen: isEmergency,
      tempClosedUntil: null,
      updatedAt: serverTimestamp()
    });
    updateEmergencyButton();
    showToast(isEmergency ? "تم إلغاء الإغلاق الطارئ" : "تم تفعيل الإغلاق الطارئ", isEmergency ? "success" : "warning");
  } catch (err) {
    console.error("Emergency close error:", err);
    if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
    } else {
      showToast("تعذر تنفيذ الإغلاق الطارئ", "error");
    }
  }
};

function updateEmergencyButton() {
  const isEmergency = state.restaurantData?.emergencyClosed === true;
  const btn = $("emergencyCloseBtn");
  const txt = $("emergencyCloseText");
  if (btn) btn.classList.toggle("outline-btn", isEmergency);
  if (txt) txt.textContent = isEmergency ? "إلغاء الإغلاق الطارئ" : "تفعيل الإغلاق الطارئ";
}

/* ===================== RENDER ALL ===================== */
function renderAll() {
  renderStatusCard();
  renderNewOrders();
  renderPreparingOrders();
  renderCompletedOrders();
  renderStats();
  renderSettings();
  updateEmergencyButton();
  updateNavBadges();
  refreshIcons();
}

function updateNavBadges() {
  const newCount = state.orders.filter((o) => o.confirmationStatus === "pending").length;
  
  // ✅ التعديل هنا: حساب فقط الطلبات التي لا تزال قيد التحضير (واستبعاد الجاهزة)
  const prepCount = state.orders.filter(
    (o) => o.confirmationStatus === "confirmed" &&
    o.status !== "ready" && // استبعاد الطلبات الجاهزة من العداد
    !["delivered", "cancelled", "rejected"].includes(o.status)
  ).length;
  
  const navNew = $("navNewOrdersCount");
  const navPrep = $("navPreparingCount");
  const bottomBadge = $("bottomNewOrdersBadge");
  const notifBadge = $("notifBadge");
  
  if (navNew) {
    navNew.textContent = newCount;
    navNew.classList.toggle("hidden", newCount === 0);
  }
  
  if (navPrep) {
    navPrep.textContent = prepCount;
    // إذا أصبح الرقم صفر (كل الطلبات صارت جاهزة)، سيختفي العداد
    navPrep.classList.toggle("hidden", prepCount === 0);
  }
  
  if (bottomBadge) bottomBadge.classList.toggle("hidden", newCount === 0);
  
  if (notifBadge) {
    // إجمالي الإشعارات (الجديدة + قيد التحضير فقط)
    const total = newCount + prepCount;
    notifBadge.textContent = total > 9 ? "9+" : String(total);
    notifBadge.classList.toggle("hidden", total === 0);
  }
  
  setText("newOrdersCount", String(newCount));
}




/* ===================== ORDER STATUS HELPERS ===================== */
function isDelivered(s) { return ["delivered", "تم التوصيل"].includes(s); }
function isCancelled(s) { return ["cancelled", "rejected", "مرفوض", "ملغي"].includes(s); }

function getStatusBadge(order) {
  if (order.confirmationStatus === "pending") {
    return { cls: "new", label: "جديد" };
  }
  if (order.confirmationStatus === "rejected") {
    return { cls: "cancelled", label: "مرفوض" };
  }
  if (isDelivered(order.status)) {
    return { cls: "completed", label: "مكتمل" };
  }
  if (isCancelled(order.status)) {
    return { cls: "cancelled", label: "ملغي" };
  }
  if (order.status === "ready") {
    return { cls: "ready", label: "جاهز" };
  }
  if (order.status === "assigned" || order.status === "accepted" || order.status === "picked_up" || order.status === "on_the_way") {
    return { cls: "preparing", label: "في التوصيل" };
  }
  return { cls: "preparing", label: "قيد التحضير" };
}

function renderOrderCard(order, mode) {
  const badge = getStatusBadge(order);
  const createdAt = toDate(order.createdAt);
  const items = order.items || [];
  const itemsHtml = items.map((i) =>
    `<div>${esc(i.quantity || 1)}× ${esc(i.name || "منتج")} — ${formatMoney(i.price)}</div>`
  ).join("");
  
  const total = Number(order.total ?? order.totalAmount ?? 0);
  
  // ✅ إظهار بيانات السائق إذا تم تعيينه
let driverHtml = "";
if (order.driverId && order.driverName) {
  driverHtml = `
      <div style="background:#F0FDF4; border:1px solid #BBF7D0; padding:10px; border-radius:8px; margin-bottom:12px; display:flex; align-items:center; gap:10px;">
        <div style="background:#22C55E; color:white; border-radius:50%; width:32px; height:32px; display:flex; justify-content:center; align-items:center;">
          <i data-lucide="bike" style="width:16px;height:16px;"></i>
        </div>
        <div style="flex:1;">
          <p style="margin:0; font-size:12px; color:#166534;">السائق في الطريق</p>
          <strong style="font-size:14px; color:#14532D;">${esc(order.driverName)}</strong>
        </div>
        ${order.driverPhone ? `<a href="tel:${order.driverPhone}" style="background:#22C55E; color:white; padding:6px 12px; border-radius:8px; text-decoration:none; font-size:12px; font-weight:bold;">اتصال</a>` : ''}
      </div>
    `;
}
  
  let countdownHtml = "";
  if (mode === "new" && order.confirmationStatus === "pending" && createdAt) {
    const elapsed = Date.now() - createdAt.getTime();
    const deadline = 5 * 60 * 1000;
    const left = Math.max(0, deadline - elapsed);
    const cls = left < 60000 ? "is-warning" : "";
    countdownHtml = `<span class="offer-countdown ${cls}" data-order-countdown="${order.id}">
      <i data-lucide="clock" style="width:12px;height:12px;"></i>
      ${countdownStr(left)}
    </span>`;
  }
  
  // ✅ حساب العداد الدائري للطلبات قيد التحضير
  let timerHtml = "";
  if (mode === "preparing" && order.status !== "ready") {
    let endTimeMs = 0;
    let totalDurationSec = 0;
    
    if (order.estimatedReadyAt) {
      endTimeMs = toDate(order.estimatedReadyAt)?.getTime() || 0;
    }
    
    if (order.confirmedAt && order.preparationTime) {
      const confirmedMs = toDate(order.confirmedAt)?.getTime() || 0;
      totalDurationSec = Number(order.preparationTime) * 60;
      if (!endTimeMs) endTimeMs = confirmedMs + (totalDurationSec * 1000);
    }
    
    if (endTimeMs > 0 && totalDurationSec > 0) {
      timerHtml = `
        <div class="circular-timer-wrapper" data-end-time="${endTimeMs}" data-total-duration="${totalDurationSec}">
          <svg viewBox="0 0 100 100">
            <circle class="ring-bg" cx="50" cy="50" r="45"></circle>
            <circle class="ring-progress" cx="50" cy="50" r="45" stroke-dasharray="282.7" stroke-dashoffset="0"></circle>
          </svg>
          <div class="timer-text">--:--</div>
        </div>
      `;
    }
  }
  
  let actionsHtml = "";
  if (mode === "new" && order.confirmationStatus === "pending") {
    actionsHtml = `
      <div class="order-actions">
        <button class="outline-btn" onclick="openRejectModal('${order.id}')">
          <i data-lucide="x"></i> رفض
        </button>
        <button class="primary-btn" onclick="openAcceptModal('${order.id}')">
          <i data-lucide="check"></i> قبول
        </button>
      </div>
    `;
  } else if (mode === "preparing" && order.confirmationStatus === "confirmed") {
    const canMarkReady = ["pending", "confirmed", "preparing"].includes(order.status);
    const hasDriver = !!order.driverId;
    
    actionsHtml = `
      <div class="order-actions">
        <button class="outline-btn" onclick="openOrderDetails('${order.id}')">
          <i data-lucide="eye"></i> تفاصيل
        </button>
        ${canMarkReady ? `
          <button class="primary-btn" onclick="markOrderReady('${order.id}')">
            <i data-lucide="package-check"></i> جاهز
          </button>
        ` : ""}
        ${hasDriver ? `
          <button class="outline-btn" onclick="alertDriverLate('${order.id}')" title="إبلاغ عن تأخر السائق">
            <i data-lucide="alert-triangle"></i>
          </button>
        ` : ""}
      </div>
    `;
  }
  
  return `
    <div class="order-card is-${badge.cls}">
      <div class="order-card-header">
        <div class="order-card-header-left">
          <div class="order-number">
            <i data-lucide="receipt" style="width:14px;height:14px;"></i>
            #${order.id.substring(0, 6).toUpperCase()}
          </div>
          <div class="order-time">${createdAt ? timeAgo(createdAt) : "—"} · ${formatTime(createdAt)}</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end;">
          <span class="order-status-badge ${badge.cls}">${badge.label}</span>
          ${countdownHtml}
        </div>
      </div>

      <!-- ✅ العداد الدائري هنا -->
      ${timerHtml}
      <!-- ✅ بيانات السائق (إن وجد) -->
      ${driverHtml}

      <div class="customer-name-centered">
        <i data-lucide="user" style="width:16px;height:16px;color:var(--primary);"></i>
        ${esc(order.customerName || "عميل")}
      </div>

      ${itemsHtml ? `<div class="order-items-preview">${itemsHtml}</div>` : ""}

      ${order.note ? `<div class="order-note"><strong>ملاحظة:</strong> ${esc(order.note)}</div>` : ""}

      <div class="order-footer">
        <div>
          <span class="order-total-label">الإجمالي</span>
          <div class="order-total">${formatMoney(total)}</div>
        </div>
      </div>

      ${actionsHtml}
    </div>
  `;
}
/* ===================== NEW ORDERS ===================== */
function renderNewOrders() {
  const list = $("newOrdersList");
  if (!list) return;

  const newOrders = state.orders.filter((o) => o.confirmationStatus === "pending");

  if (newOrders.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><i data-lucide="inbox"></i></div>
        <h3>لا توجد طلبات جديدة</h3>
        <p>ستظهر هنا الطلبات الجديدة من الزبائن</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  list.innerHTML = newOrders.map((o) => renderOrderCard(o, "new")).join("");
  refreshIcons();
  startCountdownTicker();
}

let countdownTicker = null;
function startCountdownTicker() {
  if (countdownTicker) clearInterval(countdownTicker);
  countdownTicker = setInterval(() => {
    document.querySelectorAll("[data-order-countdown]").forEach((el) => {
      const orderId = el.getAttribute("data-order-countdown");
      const order = state.orders.find((o) => o.id === orderId);
      if (!order) return;
      const createdAt = toDate(order.createdAt);
      if (!createdAt) return;
      const left = Math.max(0, 5 * 60 * 1000 - (Date.now() - createdAt.getTime()));
      const cls = left < 60000 ? "is-warning" : "";
      el.className = `offer-countdown ${cls}`;
      el.innerHTML = `<i data-lucide="clock" style="width:12px;height:12px;"></i> ${countdownStr(left)}`;
    });
  }, 1000);
}

/* ===================== PREPARING ORDERS ===================== */
function renderPreparingOrders() {
  const list = $("preparingOrdersList");
  if (!list) return;

  const preparing = state.orders.filter(
    (o) => o.confirmationStatus === "confirmed" &&
           !["delivered", "cancelled", "rejected"].includes(o.status)
  );

  if (preparing.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><i data-lucide="chef-hat"></i></div>
        <h3>لا توجد طلبات قيد التحضير</h3>
        <p>الطلبات المقبولة ستظهر هنا</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  list.innerHTML = preparing.map((o) => renderOrderCard(o, "preparing")).join("");
  refreshIcons();
}

/* ===================== COMPLETED ORDERS ===================== */
function setupCompletedFilters() {
  document.querySelectorAll("#view-completed .filter-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#view-completed .filter-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      state.completedFilter = chip.dataset.filter || "all";
      renderCompletedOrders();
    });
  });
}

function renderCompletedOrders() {
  const list = $("completedOrdersList");
  if (!list) return;
  
  // 1. جلب كل الطلبات التي انتهت (مكتملة، ملغاة، أو مرفوضة)
  let completed = state.orders.filter((o) => {
    return isDelivered(o.status) || isCancelled(o.status) || o.confirmationStatus === "rejected";
  });
  
  // 2. تطبيق الفلتر المحدد بدقة
  if (state.completedFilter === "delivered") {
    completed = completed.filter((o) => isDelivered(o.status));
  } else if (state.completedFilter === "cancelled") {
    // الملغاة هي التي حالتها cancelled وليست مرفوضة من المطعم
    completed = completed.filter((o) => o.status === "cancelled" && o.confirmationStatus !== "rejected");
  } else if (state.completedFilter === "rejected") {
    // المرفوضة هي التي يكون confirmationStatus فيها rejected
    completed = completed.filter((o) => o.confirmationStatus === "rejected" || o.status === "rejected");
  }
  
  // 3. منع التكرار (Deduplication) لضمان عدم ظهور الطلب مرتين
  const seen = new Set();
  completed = completed.filter(o => {
    if (seen.has(o.id)) return false;
    seen.add(o.id);
    return true;
  });
  
  if (completed.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><i data-lucide="history"></i></div>
        <h3>لا توجد طلبات سابقة</h3>
        <p>سيظهر سجل الطلبات هنا</p>
      </div>
    `;
    refreshIcons();
    return;
  }
  
  list.innerHTML = completed.slice(0, 50).map((o) => renderOrderCard(o, "completed")).join("");
  refreshIcons();
}

/* ===================== PRODUCTS ===================== */
function setupProductSearch() {
  const input = $("productSearchInput");
  if (!input) return;
  input.addEventListener("input", (e) => {
    state.productSearch = e.target.value.toLowerCase().trim();
    renderProducts();
  });
}

function renderProducts() {
  const list = $("productsList");
  if (!list) return;

  let products = state.products;
  // لا تعرض حالة "لا توجد منتجات" قبل انتهاء التحميل
if (!state.productsLoaded) {
  list.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">
        <i data-lucide="loader-circle"></i>
      </div>
      <h3>جاري تحميل المنتجات...</h3>
      <p>يرجى الانتظار</p>
    </div>
  `;
  refreshIcons();
  return;
}

// عرض رسالة الخطأ إذا فشل تحميل المنتجات
if (state.productsLoadError) {
  list.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon">
        <i data-lucide="alert-circle"></i>
      </div>
      <h3>تعذر تحميل المنتجات</h3>
      <p>تحقق من اتصال الإنترنت ثم أعد تحميل الصفحة</p>
    </div>
  `;
  refreshIcons();
  return;
}
  if (state.productSearch) {
    products = products.filter((p) =>
      (p.name || "").toLowerCase().includes(state.productSearch)
    );
  }

  if (products.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><i data-lucide="utensils"></i></div>
        <h3>لا توجد منتجات</h3>
        <p>${state.productSearch ? "لا توجد نتائج للبحث" : "سيتم تحميل منتجات مطعمك قريباً"}</p>
      </div>
    `;
    refreshIcons();
    return;
  }

  list.innerHTML = products.map((p) => {
    const isAvailable = p.available !== false;
    return `
      <div class="product-card ${isAvailable ? "" : "is-unavailable"}">
        <img class="product-image" src="${esc(p.image || "")}" alt="${esc(p.name || "")}" onerror="this.src='data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56"><rect width="56" height="56" fill="#E8EDF3"/></svg>')}'">
        <div class="product-info">
          <h4>${esc(p.name || "منتج")}</h4>
          <p>${esc(p.category || "عام")}</p>
          <span class="product-price">${formatMoney(p.price)}</span>
        </div>
        <label class="switch">
          <input type="checkbox" ${isAvailable ? "checked" : ""} onchange="toggleProductAvailable('${p.id}', this.checked)">
          <span class="switch-slider"></span>
        </label>
      </div>
    `;
  }).join("");
  refreshIcons();
}

window.toggleProductAvailable = async function (productId, available) {
  try {
    await updateDoc(doc(db, "restaurants", state.restaurantId, "menu", productId), {
      available: available,
      updatedAt: serverTimestamp()
    });
    showToast(available ? "تم تفعيل المنتج" : "تم تعطيل المنتج");
  } catch (err) {
    console.error("Toggle product error:", err);
    if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
    } else {
      showToast("تعذر تحديث المنتج", "error");
    }
    renderProducts(); // revert UI
  }
};

/* ===================== STATS ===================== */
function renderStats() {
  // ✅ استخدام دالة التوقيت المغربي لفلترة الطلبات
  const todayOrders = state.orders.filter((o) => {
    const created = toDate(o.createdAt);
    return created && isTodayMorocco(created);
  });
  
  const completed = todayOrders.filter((o) => isDelivered(o.status)).length;
  
  // ✅ احتساب الملغاة والمرفوضة
  const cancelled = todayOrders.filter((o) => isCancelled(o.status) || o.confirmationStatus === "rejected").length;
  
  // ✅ حساب الإيرادات بالاعتماد على الحقول الفعلية دون تكرار
  const revenue = todayOrders
    .filter((o) => isDelivered(o.status))
    .reduce((sum, o) => {
      let amount = 0;
      if (o.pricing && typeof o.pricing.total === 'number') amount = o.pricing.total;
      else if (o.pricing && typeof o.pricing.subtotal === 'number') amount = o.pricing.subtotal;
      else if (typeof o.total === 'number') amount = o.total;
      else if (typeof o.subtotal === 'number') amount = o.subtotal;
      return sum + (amount || 0);
    }, 0);
  
  setText("statTodayOrders", String(todayOrders.length));
  setText("statCompletedOrders", String(completed));
  setText("statCancelledOrders", String(cancelled));
  setText("statTodayRevenue", formatMoney(revenue));
  
  // ✅ تجميع المنتجات باستخدام المعرف (ID) لمنع الدمج الخاطئ
  const productCounts = {};
  todayOrders.filter((o) => isDelivered(o.status)).forEach((o) => {
    (o.items || []).forEach((item) => {
      const key = item.id || item.name || "unknown";
      if (!productCounts[key]) {
        productCounts[key] = { name: item.name || "منتج", count: 0 };
      }
      productCounts[key].count += Number(item.quantity || 1);
    });
  });
  
  const sorted = Object.values(productCounts).sort((a, b) => b.count - a.count).slice(0, 5);
  const topList = $("topProductsList");
  if (topList) {
    if (sorted.length === 0) {
      topList.innerHTML = `<div class="empty-state" style="padding:20px;"><p style="font-size:12px;color:var(--text-muted);">لا توجد بيانات بعد</p></div>`;
    } else {
      topList.innerHTML = sorted.map((item) => `
        <div class="top-product-row">
          <span>${esc(item.name)}</span>
          <strong>${item.count}×</strong>
        </div>
      `).join("");
    }
  }
}
window.refreshStats = function () {
  renderStats();
  showToast("تم التحديث");
};

/* ===================== SETTINGS ===================== */
function renderSettings() {
  // Default prep time
  const prepInput = $("defaultPrepTime");
  if (prepInput) {
    prepInput.value = state.restaurantData?.defaultPrepTime || 20;
  }

  // Work hours
  renderWorkHours();
}

function renderWorkHours() {
  const container = $("workHoursForm");
  if (!container) return;

  const days = [
    { key: "sat", label: "السبت" },
    { key: "sun", label: "الأحد" },
    { key: "mon", label: "الإثنين" },
    { key: "tue", label: "الثلاثاء" },
    { key: "wed", label: "الأربعاء" },
    { key: "thu", label: "الخميس" },
    { key: "fri", label: "الجمعة" }
  ];

  const wh = state.restaurantData?.workingHours || {};

  container.innerHTML = days.map(({ key, label }) => {
    const day = wh[key] || {};
    const isClosed = day.closed === true;
    return `
      <div class="day-row" data-day="${key}">
        <label>${label}</label>
       <div class="day-hours">
  <input type="time"
    data-day="${key}"
    data-field="open"
    value="${esc(day.open || "09:00")}"
    ${isClosed ? "disabled" : ""}>

  <input type="time"
    data-day="${key}"
    data-field="close"
    value="${esc(day.close || "23:00")}"
    ${isClosed ? "disabled" : ""}>

  <span class="closed-label"
    style="${isClosed ? "" : "display:none;"}">
    عطلة
  </span>
</div>
        <label class="switch" style="width:36px;height:20px;">
          <input type="checkbox" data-day="${key}" data-field="closed" ${isClosed ? "checked" : ""}>
          <span class="switch-slider" style="border-radius:20px;"></span>
        </label>
      </div>
    `;
  }).join("") + `
    <button type="button" class="primary-btn" style="margin-top:12px;width:100%;" onclick="saveWorkHours()">
      <i data-lucide="save"></i> حفظ ساعات العمل
    </button>
  `;
 // تحديث حالة اليوم مباشرة دون إعادة بناء النموذج
container.querySelectorAll('input[data-field="closed"]').forEach((inp) => {
  inp.addEventListener("change", () => {
    const row = inp.closest(".day-row");
    if (!row) return;
    
    const isClosed = inp.checked;
    
    row.querySelectorAll('input[data-field="open"], input[data-field="close"]')
      .forEach((timeInput) => {
        timeInput.disabled = isClosed;
      });
    
    const closedLabel = row.querySelector(".closed-label");
    if (closedLabel) {
      closedLabel.style.display = isClosed ? "" : "none";
    }
  });
});

  refreshIcons();
}

window.saveWorkHours = async function () {
  const container = $("workHoursForm");
  if (!container) return;

  const workingHours = {};
  const days = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"];

  days.forEach((key) => {
    const closedInput = container.querySelector(`input[data-day="${key}"][data-field="closed"]`);
    const isClosed = closedInput ? closedInput.checked : false;

    if (isClosed) {
      workingHours[key] = { closed: true };
    } else {
      const openInput = container.querySelector(`input[data-day="${key}"][data-field="open"]`);
      const closeInput = container.querySelector(`input[data-day="${key}"][data-field="close"]`);
      workingHours[key] = {
        closed: false,
        open: openInput?.value || "09:00",
        close: closeInput?.value || "23:00"
      };
    }
  });

  try {
    await updateDoc(doc(db, "restaurants", state.restaurantId), {
      workingHours,
      updatedAt: serverTimestamp()
    });
    showToast("تم حفظ ساعات العمل");
  } catch (err) {
    console.error("Save work hours error:", err);
    if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
    } else {
      showToast("تعذر الحفظ", "error");
    }
  }
};

window.saveDefaultPrepTime = async function () {
  const input = $("defaultPrepTime");
  if (!input) return;

  const value = parseInt(input.value, 10);
  if (!Number.isFinite(value) || value < 5 || value > 120) {
    showToast("أدخل قيمة صحيحة (5 - 120 دقيقة)", "error");
    return;
  }

  try {
    await updateDoc(doc(db, "restaurants", state.restaurantId), {
      defaultPrepTime: value,
      updatedAt: serverTimestamp()
    });
    showToast("تم حفظ وقت التحضير الافتراضي");
  } catch (err) {
    console.error("Save prep time error:", err);
    if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
    } else {
      showToast("تعذر الحفظ", "error");
    }
  }
};

/* ===================== ACCEPT MODAL ===================== */
function setupAcceptModal() {
  document.querySelectorAll(".prep-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".prep-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const input = $("prepTimeInput");
      if (input) input.value = btn.dataset.minutes;
    });
  });

  $("prepTimeInput")?.addEventListener("input", (e) => {
    const val = e.target.value;
    document.querySelectorAll(".prep-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.minutes === val);
    });
  });

  $("confirmAcceptBtn")?.addEventListener("click", async () => {
    if (!state.pendingAcceptOrder) return;

    const minutes = parseInt($("prepTimeInput")?.value || "20", 10);
    if (!Number.isFinite(minutes) || minutes < 5 || minutes > 120) {
      showToast("أدخل وقتاً بين 5 و 120 دقيقة", "error");
      return;
    }

    const btn = $("confirmAcceptBtn");
    btn.disabled = true;

    try {
      await acceptOrder(state.pendingAcceptOrder, minutes);
      closeModal("acceptModal");
    } catch (err) {
      console.error("Accept error:", err);
      // message already shown in acceptOrder
    } finally {
      btn.disabled = false;
      state.pendingAcceptOrder = null;
    }
  });
}

window.openAcceptModal = function (orderId) {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return;

  state.pendingAcceptOrder = orderId;

  const defaultPrep = state.restaurantData?.defaultPrepTime || 20;
  const input = $("prepTimeInput");
  if (input) input.value = defaultPrep;

  document.querySelectorAll(".prep-btn").forEach((b) => {
    b.classList.toggle("active", parseInt(b.dataset.minutes, 10) === defaultPrep);
  });

  openModal("acceptModal");
};

async function acceptOrder(orderId, prepMinutes) {
  const orderRef = doc(db, "orders", orderId);
  const restRef = doc(db, "restaurants", state.restaurantId);

  try {
    const now = new Date();
    const readyAt = new Date(now.getTime() + prepMinutes * 60000);

    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error("ORDER_NOT_FOUND");

      const order = orderSnap.data();

      if (order.restaurantId !== state.restaurantId) throw new Error("NOT_YOURS");
      if (order.confirmationStatus !== "pending") throw new Error("ALREADY_HANDLED");

      tx.update(orderRef, {
        confirmationStatus: "confirmed",
        status: "confirmed",
        confirmedAt: serverTimestamp(),
        confirmedByUid: state.user.uid,
        confirmedByName: state.partnerData?.name || state.user.email,
        preparationTime: prepMinutes,
        estimatedReadyAt: Timestamp.fromDate(readyAt),
        updatedAt: serverTimestamp()
      });
    });

    showToast(`تم قبول الطلب. جاهز خلال ${prepMinutes} دقيقة.`);
  } catch (err) {
    console.error("Accept order error:", err);

    if (err.message === "ALREADY_HANDLED") {
      showToast("تم التعامل مع هذا الطلب مسبقاً", "warning");
    } else if (err.message === "NOT_YOURS") {
      showToast("هذا الطلب لا يخص مطعمك", "error");
    } else if (err.message === "ORDER_NOT_FOUND") {
      showToast("الطلب لم يعد موجوداً", "error");
    } else if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
    } else {
      showToast("تعذر قبول الطلب", "error");
    }
    throw err;
  }
}

/* ===================== REJECT MODAL ===================== */
function setupRejectModal() {
  $("confirmRejectBtn")?.addEventListener("click", async () => {
    if (!state.pendingRejectOrder) return;

    const reason = $("rejectReasonSelect")?.value;
    const notes = $("rejectNotesInput")?.value.trim() || "";

    if (!reason) {
      showToast("اختر سبب الرفض", "error");
      return;
    }

    const btn = $("confirmRejectBtn");
    btn.disabled = true;

    try {
      await rejectOrder(state.pendingRejectOrder, reason, notes);
      closeModal("rejectModal");
    } catch (err) {
      console.error("Reject error:", err);
    } finally {
      btn.disabled = false;
      state.pendingRejectOrder = null;
    }
  });
}

window.openRejectModal = function (orderId) {
  state.pendingRejectOrder = orderId;
  const select = $("rejectReasonSelect");
  const notes = $("rejectNotesInput");
  if (select) select.value = "";
  if (notes) notes.value = "";
  openModal("rejectModal");
};

async function rejectOrder(orderId, reason, notes) {
  const orderRef = doc(db, "orders", orderId);

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error("ORDER_NOT_FOUND");

      const order = orderSnap.data();

      if (order.restaurantId !== state.restaurantId) throw new Error("NOT_YOURS");
      if (order.confirmationStatus !== "pending") throw new Error("ALREADY_HANDLED");

      tx.update(orderRef, {
        confirmationStatus: "rejected",
        status: "cancelled",
        rejectedAt: serverTimestamp(),
        rejectionReason: reason,
        rejectionNotes: notes,
        updatedAt: serverTimestamp()
      });
    });

    showToast("تم رفض الطلب", "warning");
  } catch (err) {
    console.error("Reject order error:", err);

    if (err.message === "ALREADY_HANDLED") {
      showToast("تم التعامل مع هذا الطلب مسبقاً", "warning");
    } else if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
    } else {
      showToast("تعذر رفض الطلب", "error");
    }
    throw err;
  }
}

/* ===================== MARK READY ===================== */

window.markOrderReady = async function(orderId) {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return;
  
  if (!["pending", "confirmed", "preparing"].includes(order.status)) {
    showToast("لا يمكن تغيير حالة الطلب الآن", "warning");
    return;
  }
  
  try {
    await updateDoc(doc(db, "orders", orderId), {
      status: "ready",
      readyAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    showToast("تم تحديد الطلب كجاهز، جاري البحث عن سائق... 🏍️");
    
    // ✅ استدعاء محرك البحث فوراً
    dispatchOrderToNearestDriver(orderId);
    
  } catch (err) {
    console.error("Mark ready error:", err);
    if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية. يجب تحديث Firestore Rules.", "error");
    } else {
      showToast("تعذر تحديث الطلب", "error");
    }
  }
};


/* ===================== DRIVER LATE ALERT ===================== */
window.alertDriverLate = async function (orderId) {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return;

  if (!order.driverId) {
    showToast("لم يتم تعيين سائق بعد", "warning");
    return;
  }

  try {
    await updateDoc(doc(db, "orders", orderId), {
      restaurantAlert: "driver_late",
      restaurantAlertAt: serverTimestamp(),
      restaurantAlertBy: state.user.uid,
      updatedAt: serverTimestamp()
    });
    showToast("تم إرسال تنبيه للفريق");
  } catch (err) {
    console.error("Alert error:", err);
    if (err.code === "permission-denied") {
      showToast("ليس لديك صلاحية", "error");
    } else {
      showToast("تعذر إرسال التنبيه", "error");
    }
  }
};

/* ===================== ORDER DETAILS MODAL ===================== */
window.openOrderDetails = function (orderId) {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return;

  const items = (order.items || []).map((i) =>
    `<div class="order-details-item">
      <strong>${esc(i.quantity || 1)}× ${esc(i.name || "منتج")}</strong>
      <span>${formatMoney(i.price)}</span>
    </div>`
  ).join("") || "<p style='text-align:center;color:var(--muted);font-size:12px;'>لا توجد تفاصيل</p>";

  const content = `
    <div style="margin-bottom:16px;">
      <div class="detail-row"><span>رقم الطلب:</span><strong>#${order.id.substring(0,8).toUpperCase()}</strong></div>
      <div class="detail-row"><span>العميل:</span><strong>${esc(order.customerName || "عميل")}</strong></div>
      <div class="detail-row"><span>هاتف:</span><strong>${esc(order.customerPhone || "—")}</strong></div>
      <div class="detail-row"><span>العنوان:</span><strong>${esc(order.address || order.deliveryAddress || "—")}</strong></div>
      <div class="detail-row"><span>طريقة الدفع:</span><strong>${order.paymentMethod === "Cash" ? "نقدي" : "مدفوع مسبقاً"}</strong></div>
      ${order.confirmedAt ? `<div class="detail-row"><span>وقت القبول:</span><strong>${formatTime(toDate(order.confirmedAt))}</strong></div>` : ""}
      ${order.preparationTime ? `<div class="detail-row"><span>وقت التحضير:</span><strong>${order.preparationTime} دقيقة</strong></div>` : ""}
      ${order.driverName ? `<div class="detail-row"><span>السائق:</span><strong>${esc(order.driverName)}</strong></div>` : ""}
    </div>

    <h4 style="font-size:13px;font-weight:800;margin-bottom:8px;">المنتجات</h4>
    <div class="order-details-list">${items}</div>

    ${order.note ? `<div class="order-note" style="margin-top:12px;"><strong>ملاحظة:</strong> ${esc(order.note)}</div>` : ""}

    <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
      <span style="font-size:13px;color:var(--text-secondary);">الإجمالي</span>
      <strong style="font-size:20px;font-family:var(--font-num);color:var(--primary);">${formatMoney(order.total)}</strong>
    </div>
  `;

  setHTML("orderDetailsContent", content);
  openModal("orderDetailsModal");
};

/* ===================== MODAL HELPERS ===================== */
function openModal(id) {
  $(id)?.classList.remove("hidden");
  setTimeout(refreshIcons, 50);
}

window.closeModal = function (id) {
  $(id)?.classList.add("hidden");
};

// Close on overlay click
document.querySelectorAll(".modal-overlay").forEach((overlay) => {
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.classList.add("hidden");
  });
});

/* ===================== NAVIGATION ===================== */
const viewTitles = {
  "view-new-orders": "الطلبات الجديدة",
  "view-preparing": "قيد التحضير",
  "view-completed": "مكتملة وملغاة",
  "view-products": "المنتجات",
  "view-stats": "الإحصائيات",
  "view-settings": "الإعدادات"
};

function setupNavigation() {
  document.querySelectorAll(".nav-link[data-target], .bottom-nav .nav-item[data-target]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      const target = el.dataset.target;
      if (target) goToView(target);
    });
  });

  $("menuToggleBtn")?.addEventListener("click", openSideMenu);
  $("closeMenuBtn")?.addEventListener("click", closeSideMenu);
  $("sideMenuOverlay")?.addEventListener("click", closeSideMenu);
  $("notifBtn")?.addEventListener("click", () => {
    goToView("view-new-orders");
    showToast(`${state.orders.filter((o) => o.confirmationStatus === "pending").length} طلب جديد`);
  });

 
}

function goToView(viewId) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  $(viewId)?.classList.add("active");

  document.querySelectorAll(".nav-link").forEach((l) => {
    l.classList.toggle("active", l.dataset.target === viewId);
  });
  document.querySelectorAll(".bottom-nav .nav-item").forEach((l) => {
    l.classList.toggle("active", l.dataset.target === viewId);
  });

  closeSideMenu();
  window.scrollTo({ top: 0, behavior: "smooth" });

  if (viewId === "view-stats") renderStats();
  if (viewId === "view-settings") renderSettings();
}

function openSideMenu() {
  $("sideMenu")?.classList.add("open");
  $("sideMenuOverlay")?.classList.remove("hidden");
}

function closeSideMenu() {
  $("sideMenu")?.classList.remove("open");
  $("sideMenuOverlay")?.classList.add("hidden");
}

/* ===================== INIT ===================== */
document.addEventListener("DOMContentLoaded", () => {
  setupLanguageSelector();
  refreshIcons();
});

/* ===================== TIMER ENGINE ===================== */
// يعمل هذا المؤقت في الخلفية لتحديث كل العدادات المعروضة في الشاشة
/* ===================== TIMER ENGINE (Updated: Negative Time) ===================== */
/* ===================== 🏍️ DISPATCHER SYSTEM (البحث عن سائق) ===================== */
let dispatcherInterval = null;

// دالة البحث عن سائق وإرسال العرض
async function dispatchOrderToNearestDriver(orderId) {
  if (!state.restaurantId) return;
  
  try {
    const orderRef = doc(db, "orders", orderId);
    const orderSnap = await getDoc(orderRef);
    if (!orderSnap.exists()) return;
    
    const orderData = orderSnap.data();
    
    // إذا كان الطلب لديه سائق بالفعل أو تم إلغاؤه أو تسليمه، لا تفعل شيئاً
    if (orderData.driverId || orderData.status === "cancelled" || orderData.status === "delivered") return;
    
    // إذا كان هناك عرض ساري المفعول، لا ترسل عرضاً جديداً
    if (orderData.offeredTo && orderData.offerExpiresAt) {
      const expiry = toDate(orderData.offerExpiresAt);
      if (expiry && expiry.getTime() > Date.now()) return; // لا يزال العرض فعالاً
    }
    
    // جلب إحداثيات المطعم
    const restLocation = state.restaurantData?.location;
    if (!restLocation) {
      console.warn("إحداثيات المطعم غير محددة في قاعدة البيانات (restaurantData.location).");
      return;
    }
    
    const restLat = restLocation.lat || restLocation.latitude || restLocation._lat;
    const restLng = restLocation.lng || restLocation.longitude || restLocation._long;
    
    if (!restLat || !restLng) {
      console.warn("إحداثيات المطعم (lat/lng) غير صالحة.");
      return;
    }
    
    // جلب السائقين المتاحين (حالتهم online)
    const driversQuery = query(
      collection(db, "drivers"),
      where("status", "==", "online")
    );
    const driversSnap = await getDocs(driversQuery);
    const availableDrivers = [];
    
    const now = Date.now();
    driversSnap.forEach(docSnap => {
      const driver = { id: docSnap.id, ...docSnap.data() };
      
      // استبعاد السائق المشغول، أو المحظور، أو الذي نبضه قديم (أكثر من 5 دقائق)
      if (driver.currentOrderId) return;
      if (driver.adminStatus === "banned") return;
      
      const lastHeartbeat = toDate(driver.lastHeartbeat);
      if (!lastHeartbeat || (now - lastHeartbeat.getTime()) > 5 * 60 * 1000) return;
      
      // استبعاد السائق الذي رفض الطلب مسبقاً
      const rejectedBy = orderData.rejectedBy || [];
      if (rejectedBy.includes(driver.id)) return;
      
      // حساب المسافة
      if (driver.location) {
        const dLat = driver.location.lat || driver.location.latitude || driver.location._lat;
        const dLng = driver.location.lng || driver.location.longitude || driver.location._long;
        
        if (dLat && dLng) {
          const distance = getDistanceFromLatLonInKm(restLat, restLng, dLat, dLng);
          
          if (distance <= 15) { // 15 كم كحد أقصى
            availableDrivers.push({ ...driver, distance });
          }
        }
      }
    });
    
    // إذا لم يوجد سائق متاح، سننتظر الـ Interval ليعيد المحاولة
    if (availableDrivers.length === 0) {
      console.log("لا يوجد سائقين متاحين حالياً للطلب:", orderId);
      return;
    }
    
    // ترتيب السائقين حسب الأقرب
    availableDrivers.sort((a, b) => a.distance - b.distance);
    const nearestDriver = availableDrivers[0];
    
    // إرسال العرض للسائق لمدة دقيقتين (120 ثانية)
    const offerExpiresAt = Timestamp.fromDate(new Date(now + 120 * 1000));
    
    await updateDoc(orderRef, {
      status: "searching_driver",
      offeredTo: nearestDriver.id,
      offerExpiresAt: offerExpiresAt,
      lastOfferResult: "pending",
      updatedAt: serverTimestamp()
    });
    
    console.log(`تم إرسال عرض للسائق ${nearestDriver.name} (يبعد ${nearestDriver.distance.toFixed(1)} كم)`);
    
  } catch (err) {
    console.error("Dispatch error:", err);
  }
}

// دالة الفحص الدوري (كل 30 ثانية)
function startDispatcherEngine() {
  if (dispatcherInterval) clearInterval(dispatcherInterval);
  
  dispatcherInterval = setInterval(() => {
    if (!state.orders || !state.orders.length) return;
    
    state.orders.forEach(order => {
      // 1. إذا كان الطلب جاهزاً (ready) أو قيد التحضير ويقترب من الجاهزية بـ 5 دقائق
      if ((order.status === "ready" || order.status === "confirmed") && !order.driverId && order.status !== "cancelled") {
        
        let shouldDispatch = false;
        
        if (order.status === "ready") {
          shouldDispatch = true; // جاهز فوراً
        } else if (order.status === "confirmed" && order.estimatedReadyAt) {
          const readyTime = toDate(order.estimatedReadyAt);
          if (readyTime && (readyTime.getTime() - Date.now() <= 5 * 60 * 1000)) {
            shouldDispatch = true; // تبقى 5 دقائق أو أقل
          }
        }
        
        if (shouldDispatch) {
          // التحقق من عدم وجود عرض ساري المفعول
          if (order.offeredTo && order.offerExpiresAt) {
            const expiry = toDate(order.offerExpiresAt);
            if (expiry && expiry.getTime() > Date.now()) return; // لا يزال العرض فعالاً
          }
          
          // إذا كان هناك عرض سابق انتهى وقته، قم بمسحه أولاً ثم أعد البحث
          if (order.offeredTo && order.status === "searching_driver") {
            updateDoc(doc(db, "orders", order.id), {
              offeredTo: null,
              offerExpiresAt: null,
              lastOfferResult: "expired",
              updatedAt: serverTimestamp()
            }).then(() => {
              dispatchOrderToNearestDriver(order.id);
            }).catch(console.error);
          } else {
            dispatchOrderToNearestDriver(order.id);
          }
        }
      }
      
      // 2. إذا كان الطلب في حالة البحث (searching_driver) وانتهى وقت العرض
      if (order.status === "searching_driver" && order.offeredTo && order.offerExpiresAt) {
        const expiry = toDate(order.offerExpiresAt);
        if (expiry && expiry.getTime() <= Date.now()) {
          updateDoc(doc(db, "orders", order.id), {
            offeredTo: null,
            offerExpiresAt: null,
            lastOfferResult: "expired",
            updatedAt: serverTimestamp()
          }).then(() => {
            dispatchOrderToNearestDriver(order.id);
          }).catch(console.error);
        }
      }
    });
  }, 30000); // كل 30 ثانية
}

// تشغيل المحرك عند فتح التطبيق
document.addEventListener("DOMContentLoaded", () => {
  setTimeout(startDispatcherEngine, 5000); // ننتظر 5 ثواني حتى يتم تحميل البيانات
});
setInterval(() => {
  document.querySelectorAll('.circular-timer-wrapper').forEach(wrapper => {
    const endTime = parseInt(wrapper.getAttribute('data-end-time'), 10);
    const totalDuration = parseInt(wrapper.getAttribute('data-total-duration'), 10);
    const now = Date.now();
    const remainingMs = endTime - now;
    
    const textEl = wrapper.querySelector('.timer-text');
    const circleEl = wrapper.querySelector('.ring-progress');
    if (!textEl || !circleEl) return;
    
    // حساب القيمة المطلقة للوقت (سواء كان متبقياً أو متأخراً)
    const absMs = Math.abs(remainingMs);
    const totalSeconds = Math.floor(absMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    
    // تنسيق الوقت بصيغة MM:SS
    const timeString = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    
    if (remainingMs > 0) {
      // 1. الوقت لم ينته بعد (العد التنازلي الطبيعي)
      textEl.textContent = timeString;
      
      const elapsedSec = totalDuration - Math.floor(remainingMs / 1000);
      const progress = Math.max(0, Math.min(1, elapsedSec / totalDuration));
      const circumference = 282.7; // 2 * PI * r (r=45)
      circleEl.style.strokeDashoffset = circumference * progress;
      
      // تغيير اللون تدريجياً
      const percentLeft = 1 - progress;
      let color = '#10b981'; // أخضر
      if (percentLeft < 0.15) {
        color = '#ef4444'; // أحمر (آخر 15%)
      } else if (percentLeft < 0.4) {
        color = '#f59e0b'; // برتقالي (آخر 40%)
      }
      circleEl.style.stroke = color;
      
    } else {
      // 2. انتهى الوقت ودخلنا في الوقت الإضافي (سالب)
      textEl.textContent = `-${timeString}`;
      
      // تثبيت لون الدائرة على الأحمر بالكامل
      circleEl.style.stroke = '#ef4444';
      
      // جعل الدائرة ممتلئة باللون الأحمر (أو فارغة حسب رغبتك، هنا جعلناها ممتلئة لتنبيه المطعم)
      // strokeDashoffset = 0 تعني دائرة مغلقة بالكامل
      circleEl.style.strokeDashoffset = 0;
    }
  });
}, 1000);