import { db, auth } from "./firebase-driver.js";

import {
  onAuthStateChanged, signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";

import {
  doc, getDoc, updateDoc, onSnapshot, collection, query, where,
  runTransaction, getDocs, serverTimestamp, arrayUnion, orderBy, limit
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

/* ===================== STATE ===================== */
const state = {
  user: null, driverData: null,
  activeOrders: [], historyOrders: [],
  currentOffer: null, offerTimer: null, offerDeadline: 0,
  map: null, driverMarker: null, customerMarker: null, restaurantMarker: null,
  heartbeatInterval: null, gpsInterval: null,
  currentLocation: null, lastLocationUpdate: 0, lastRouteUpdate: 0,
  unsubscribers: [], orderUnsubs: [],
  isProcessing: false, backgroundWritesLocked: false,
  offerDocs: [], dismissed: new Set(),
  formsBound: false, activeOrdersSnapshotReady: false,
  previousAdminStatus: null,
  backgroundWrites: new Set(),
    earningsPeriod: "today",
    requestOffers: [], currentRequestOffer: null, requestTimer: null
  };

const $ = id => document.getElementById(id);
const isDelivered = s => ["delivered", "تم التوصيل"].includes(s);
const isCancelled = s => ["cancelled", "Cancelled", "rejected", "مرفوض", "ملغي"].includes(s);
const isOfferEligible = s => s === "searching_driver";

/* ===================== EXTERNAL ORDER HELPERS ===================== */
function isExternalOrder(order) {
  if (!order) return false;
  return order.orderType === "external" ||
    order.orderType === "package" ||
    order.orderSubtype === "external" ||
    (order.pickupLocation && !order.restaurantId);
}

function getPickupLabel(order) {
  if (isExternalOrder(order)) return order.pickupAddress || "نقطة استلام";
  return order.restaurantName || order.restaurant?.name || "المطعم";
}

function getPickupTitle(order) {
  return isExternalOrder(order) ? "نقطة الاستلام" : "المطعم";
}

function getDeliveryLabel(order) {
  const a = order.delivery?.address || order.address || order.deliveryAddress || order.customerAddress;
  return (typeof a === "string" && a.trim()) ? a : "عنوان غير محدد";
}

function getOrderTypeLabel(order) {
  if (!isExternalOrder(order)) return "طلب مطعم";
  if (order.orderType === "package") return "توصيل طرد";
  return "خدمة مخصصة";
}

function getDriverEarning(order) {
  return Number(order.driverFee ?? order.driverEarnings ?? order.deliveryFee ?? 0);
}

/* ===================== DISTANCE HELPERS ===================== */
function haversineKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const routeCache = new Map();
async function getRoadInfo(from, to) {
  if (!from || !to) return null;
  const key = `${from[0].toFixed(3)},${from[1].toFixed(3)}|${to[0].toFixed(3)},${to[1].toFixed(3)}`;
  if (routeCache.has(key)) return routeCache.get(key);
  let info = null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=false`, { signal: ctrl.signal });
    clearTimeout(t);
    const rt = (await r.json()).routes?.[0];
    if (rt) info = { km: rt.distance / 1000, min: Math.max(1, Math.round(rt.duration / 60)), approx: false };
  } catch (_) {}
  if (!info) { // احتياطي: خط مستقيم × 1.3
    const km = haversineKm(from, to) * 1.3;
    info = { km, min: Math.max(1, Math.round(km / 25 * 60)), approx: true };
  }
  routeCache.set(key, info);
  return info;
}
function formatKm(km) { return km < 1 ? `${Math.round(km * 1000)} م` : `${km.toFixed(1)} كم`; }
const fmtInfo = i => i ? `${i.approx ? "≈ " : ""}${formatKm(i.km)}` : "—";

// تحديث المسافة إلى الوجهة تلقائياً عند تحرك السائق
async function refreshDriverDistance() {
  if (!state.currentLocation) return;
  const els = document.querySelectorAll(".js-dist-target");
  for (const el of els) {
    const lat = parseFloat(el.dataset.lat), lng = parseFloat(el.dataset.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const info = await getRoadInfo(state.currentLocation, [lat, lng]);
    if (info) el.textContent = `${fmtInfo(info)} • ${info.min} د`;
  }
}

function waLink(phone) {
  let p = String(phone || "").replace(/\D/g, "");
  if (p.startsWith("00")) p = p.slice(2);
  else if (p.startsWith("0")) p = "212" + p.slice(1);
  return p ? `https://wa.me/${p}` : "";
}

function safeText(v, fb = "") { return v === null || v === undefined || v === "" ? fb : String(v); }
function setText(id, v) { const el = $(id); if (el) el.textContent = safeText(v); }
function setImage(id, v, fbName = "Driver") {
  const el = $(id); if (!el || el.tagName !== "IMG") return;
  const fallback = initialsAvatar(fbName);
  el.onerror = () => { el.onerror = null; el.src = fallback; };
  el.alt = fbName ? `صورة ${fbName}` : "صورة السائق";
  el.src = v || fallback;
}
function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ===================== BACKGROUND WRITES ===================== */
function trackBackgroundWrite(promise) {
  const tracked = Promise.resolve(promise);
  state.backgroundWrites.add(tracked);
  tracked.finally(() => state.backgroundWrites.delete(tracked));
  return tracked;
}
async function waitForBackgroundWrites() {
  const pending = [...state.backgroundWrites];
  if (pending.length) await Promise.allSettled(pending);
}
function canWriteBackground() { return !state.isProcessing && !state.backgroundWritesLocked; }

/* ===================== UI / TOAST / AUDIO ===================== */
function showToast(message, type = "success") {
  const c = $("toastContainer"); if (!c) return;
  const t = document.createElement("div");
  t.className = `toast ${type}`; t.textContent = message;
  c.appendChild(t); setTimeout(() => t.remove(), 3500);
}

const beepAudio = new Audio("https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3");
let offerSoundInterval = null;
function playOfferBeep() { try { beepAudio.currentTime = 0; beepAudio.volume = 1; beepAudio.play().catch(() => {}); } catch (_) {} }
function startOfferSound() { stopOfferSound(); playOfferBeep(); offerSoundInterval = setInterval(playOfferBeep, 1500); }
function stopOfferSound() { if (offerSoundInterval) { clearInterval(offerSoundInterval); offerSoundInterval = null; } }

window.enableAudio = async function () {
  const btn = $("audioPromptBtn");
  try {
    beepAudio.currentTime = 0; beepAudio.volume = 0.8;
    await beepAudio.play(); beepAudio.pause(); beepAudio.currentTime = 0;
    btn?.classList.add("activated"); if (btn) btn.style.display = "none";
    showToast("تم تفعيل نظام التنبيه الصوتي 🔔");
  } catch (_) {
    if (btn) btn.style.display = "none";
    showToast("لم يتم تفعيل الصوت. تحقق من إعدادات المتصفح", "error");
  }
};

const notifications = {
  items: [],
  key() { return state.driverData?.id ? `notifications_${state.driverData.id}` : null; },
  init() {
    const k = this.key(); if (!k) return;
    try { const s = localStorage.getItem(k); this.items = s ? JSON.parse(s) : []; if (!Array.isArray(this.items)) this.items = []; }
    catch (_) { this.items = []; }
    this.render(); this.updateBadge();
  },
  add(type, title, message, refId) {
    const k = this.key(); if (!k) return false;
    if (refId ? this.items.some(n => n.refId === refId) : this.items.some(n => n.title === title && n.message === message)) return false;
    this.items.unshift({ id: Date.now(), refId: refId || null, type, title, message, time: new Date().toISOString(), read: false });
    if (this.items.length > 50) this.items = this.items.slice(0, 50);
    this.save(); this.updateBadge(); this.render();
    return true;
  },
 
 
  save() { const k = this.key(); if (!k) return; try { localStorage.setItem(k, JSON.stringify(this.items)); } catch (_) {} },
  updateBadge() {
    const b = $("notifBadge"); if (!b) return;
    const u = this.items.filter(n => !n.read).length;
    b.textContent = u > 9 ? "9+" : String(u); b.classList.toggle("hidden", u === 0);
  },
  markAllRead() { this.items.forEach(n => n.read = true); this.save(); this.updateBadge(); this.render(); },
  render() {
    const l = $("notificationsList"); if (!l) return;
    if (!this.items.length) {
      l.innerHTML = `<div class="empty-state"><i data-lucide="bell-off"></i><p>لا توجد إشعارات</p></div>`;
      window.lucide?.createIcons?.(); return;
    }
    l.innerHTML = this.items.map(n => {
      const color = n.type === "warning" ? "#EF4444" : n.type === "order" ? "#059669" : "#3B82F6";
      const icon = n.type === "warning" ? "alert-triangle" : n.type === "order" ? "package" : "info";
      const time = new Date(n.time).toLocaleString("ar-MA", { hour: "2-digit", minute: "2-digit" });
      return `<div style="padding:12px;border:1px solid var(--border);border-radius:12px;margin-bottom:10px;background:${n.read ? "var(--surface)" : "var(--primary-soft)"}">
        <div style="display:flex;gap:10px;align-items:flex-start">
          <div style="width:32px;height:32px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;flex-shrink:0"><i data-lucide="${icon}" style="width:16px;height:16px"></i></div>
          <div style="flex:1;min-width:0">
            <div style="display:flex;justify-content:space-between;gap:8px"><strong style="font-size:13px">${esc(n.title)}</strong><small style="color:var(--muted);font-size:10px">${esc(time)}</small></div>
            <p style="font-size:12px;color:var(--text-secondary);margin-top:4px;line-height:1.4;word-break:break-word">${esc(n.message)}</p>
          </div>
        </div></div>`;
    }).join("");
    window.lucide?.createIcons?.();
  }
};

/* ===================== SIDE MENU / NOTIFICATIONS PANEL ===================== */
function closeSideMenu() { $("sideMenu")?.classList.remove("open"); $("sideMenuOverlay")?.classList.add("hidden"); }
function openSideMenu() { $("sideMenu")?.classList.add("open"); $("sideMenuOverlay")?.classList.remove("hidden"); }
function closeNotifPanel() { $("notificationsPanel")?.classList.remove("open"); $("notificationsOverlay")?.classList.add("hidden"); }
function openNotifPanel() { $("notificationsPanel")?.classList.add("open"); $("notificationsOverlay")?.classList.remove("hidden"); setTimeout(() => notifications.markAllRead(), 1500); }

/* ===================== NAVIGATION ===================== */
const headerTitles = {
  "view-home": "الرئيسية", "view-orders-active": "الطلب الحالي", "view-order-details": "تفاصيل الطلب",
  "view-history": "سجل الطلبات", "view-earnings": "الأرباح", "view-profile": "حسابي",
  "view-edit-profile": "تعديل المعلومات", "view-vehicle": "المركبة", "view-documents": "الوثائق",
  "view-settings": "الإعدادات", "view-offer": "طلب جديد"
};
window.goToView = function (viewId) {
  if (state.currentOffer && viewId !== "view-offer") return;
  const t = $(viewId); if (!t) return;
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  t.classList.add("active");
  document.querySelectorAll(".nav-item, .bottom-nav-item, .nav-link").forEach(i => i.classList.remove("active"));
  document.querySelectorAll(`[data-target="${viewId}"]`).forEach(i => i.classList.add("active"));
  setText("headerTitle", headerTitles[viewId] || "Blink");
  closeSideMenu(); window.scrollTo(0, 0);

  if (viewId === "view-orders-active" && state.map) setTimeout(() => state.map?.invalidateSize(), 300);
  if (viewId === "view-history") renderHistory();
  if (viewId === "view-earnings") renderEarnings();
};
document.querySelectorAll(".nav-item, .bottom-nav-item, .nav-link").forEach(el => {
  el.addEventListener("click", e => { e.preventDefault(); if (el.dataset.target) window.goToView(el.dataset.target); });
});
$("menuToggleBtn")?.addEventListener("click", openSideMenu);
$("closeMenuBtn")?.addEventListener("click", closeSideMenu);
$("sideMenuOverlay")?.addEventListener("click", closeSideMenu);
$("notifBtn")?.addEventListener("click", openNotifPanel);
$("closeNotifPanel")?.addEventListener("click", closeNotifPanel);
$("notificationsOverlay")?.addEventListener("click", closeNotifPanel);
$("audioPromptBtn")?.addEventListener("click", window.enableAudio);

/* ===================== HEARTBEAT & GPS ===================== */
function stopHeartbeatAndGPS() {
  if (state.heartbeatInterval) clearInterval(state.heartbeatInterval);
  if (state.gpsInterval) clearInterval(state.gpsInterval);
  state.heartbeatInterval = null; state.gpsInterval = null; state.lastLocationUpdate = 0;
}
function requestDriverLocation() {
  if (!state.driverData || isDriverSuspended() || !canWriteBackground() || !navigator.geolocation) {
    console.warn("GPS skipped:", { hasDriver: !!state.driverData, suspended: isDriverSuspended(), processing: state.isProcessing, locked: state.backgroundWritesLocked, hasGeo: !!navigator.geolocation });
    return;
  }
  const driverId = state.driverData.id;

  navigator.geolocation.getCurrentPosition(
    async (position) => {
    if (!state.driverData || state.driverData.id !== driverId || isDriverSuspended()) return;

      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

      state.currentLocation = [lat, lng];
      updateDriverMapMarker([lat, lng]);
      refreshDriverDistance();
      if (!canWriteBackground()) return;

      // 1) تحديث موقع السائق في وثيقة drivers
      try {
        await trackBackgroundWrite(updateDoc(doc(db, "drivers", driverId), {
          location: { lat, lng },
          locationUpdatedAt: serverTimestamp(),
          lastHeartbeat: serverTimestamp()
        }));
        if (state.driverData?.id === driverId) state.driverData.location = { lat, lng };
      } catch (error) {
        console.warn("تعذر تحديث موقع السائق:", error);
      }

      // 2) إرسال الموقع لوثيقة الطلب النشط (حتى لو فشلت الخطوة 1)
      const activeOrder = (state.activeOrders || []).find((o) =>
        ["assigned", "picked_up", "on_the_way"].includes(o.status)
      );
      const orderId = activeOrder?.id || state.driverData?.currentOrderId;
      console.log("GPS tick:", { orderId, activeCount: (state.activeOrders || []).length, status: state.driverData?.status });

      if (orderId) {
        try {
          await trackBackgroundWrite(updateDoc(doc(db, "orders", orderId), {
            driverLocation: { lat, lng },
            driverLocationUpdatedAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          }));
        } catch (error) {

        }
      }
    },
    (error) => console.warn("GPS error:", error.message),
    { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
  );
}
function startHeartbeatAndGPS() {
  if (!state.driverData || isDriverSuspended()) return;
  if (!["online", "online_busy"].includes(state.driverData.status)) return;
  if (!state.heartbeatInterval) {
    state.heartbeatInterval = setInterval(async () => {
      if (!state.driverData || isDriverSuspended() || !canWriteBackground()) return;
      try {
        await trackBackgroundWrite(updateDoc(doc(db, "drivers", state.driverData.id), { lastHeartbeat: serverTimestamp() }));
      } catch (error) { console.warn("Heartbeat update failed:", error); }
    }, 60000);
  }
  if (!navigator.geolocation) return;
  if (!state.gpsInterval) { requestDriverLocation(); state.gpsInterval = setInterval(requestDriverLocation, 30000); }
}

/* ===================== LOGIN / LOGOUT ===================== */
$("loginForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("loginEmail")?.value.trim(); const password = $("loginPassword")?.value;
  const errorEl = $("loginError"); const btn = $("loginBtn");
  if (errorEl) { errorEl.textContent = ""; errorEl.classList.remove("hidden"); }
  if (!email || !password) { if (errorEl) errorEl.textContent = "يرجى إدخال البريد وكلمة المرور"; return; }
  if (btn) { btn.disabled = true; btn.textContent = "جاري الدخول..."; }
  try { await signInWithEmailAndPassword(auth, email, password); }
  catch (err) { console.error("Login error:", err); if (errorEl) errorEl.textContent = "تعذر تسجيل الدخول. تحقق من بياناتك."; }
  finally { if (btn) { btn.disabled = false; btn.textContent = "تسجيل الدخول"; } }
});
$("logoutBtn")?.addEventListener("click", async () => {
  cleanupAll();
  try { await signOut(auth); } catch (error) { console.error("Logout error:", error); }
  showToast("تم تسجيل الخروج");
});
function cleanupAll() {
  if (state.heartbeatInterval) clearInterval(state.heartbeatInterval);
  if (state.gpsInterval) clearInterval(state.gpsInterval);
  stopOfferSound();
  if (state.offerTimer) clearInterval(state.offerTimer);
  state.unsubscribers.forEach(fn => { try { fn(); } catch (_) {} }); state.unsubscribers = [];
  state.orderUnsubs.forEach(fn => { try { fn(); } catch (_) {} }); state.orderUnsubs = [];
  if (state.map) { try { state.map.remove(); } catch (_) {} state.map = null; }
  state.currentOffer = null; state.driverData = null; state.user = null;
  state.activeOrders = []; state.offerDocs = []; state.historyOrders = []; state.dismissed.clear();
  if (state.requestTimer) { clearInterval(state.requestTimer); state.requestTimer = null; }
  state.currentRequestOffer = null; state.requestOffers = [];
  $("requestOfferOverlay")?.remove();
}

/* ===================== AUTH ===================== */
onAuthStateChanged(auth, async user => {
  if (!user) {
    cleanupAll();
    $("appLoader")?.classList.add("hidden"); $("view-login")?.classList.add("active"); $("mainApp")?.classList.add("hidden");
    return;
  }
  try {
    const userSnap = await getDoc(doc(db, "users", user.uid));
    if (!userSnap.exists() || userSnap.data().role !== "driver") {
      await signOut(auth); showToast("هذا الحساب غير مسجل كسائق", "error"); return;
    }
    const driverDocId = userSnap.data().driverDocId;
    if (!driverDocId) throw new Error("لا يوجد ملف سائق مرتبط بحسابك");
    const driverSnap = await getDoc(doc(db, "drivers", driverDocId));
    if (!driverSnap.exists()) throw new Error("ملف السائق غير موجود");
    state.user = user; state.driverData = { id: driverDocId, ...driverSnap.data() };
    $("view-login")?.classList.remove("active"); $("mainApp")?.classList.remove("hidden"); $("appLoader")?.classList.add("hidden");
    notifications.init(); fillDriverProfile(); setupOrdersListeners(); setupOnlineToggle();
    bindDriverForms(); applySavedTheme();
       if (["online", "online_busy"].includes(state.driverData.status)) startHeartbeatAndGPS();
    subscribeDriverSnapshot(driverDocId);
    subscribeDriverWarnings(driverDocId);
    
  } catch (err) {
    console.error("Driver authentication error:", err);
    $("appLoader")?.classList.add("hidden"); $("view-login")?.classList.add("active");
    showToast(err.message || "تعذر تحميل الحساب", "error");
    try { await signOut(auth); } catch (_) {}
  }
});

/* ===================== TIMER / HELPERS ===================== */
function stopOfferTimer() { if (state.offerTimer) { clearInterval(state.offerTimer); state.offerTimer = null; } }
function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000 + (value.nanoseconds || 0) / 1e6);
  const d = new Date(value); return Number.isNaN(d.getTime()) ? null : d;
}
function isDriverSuspended(d = state.driverData) {
  if (!d) return false;
  if (d.adminStatus === "banned") return true;
  if (d.adminStatus === "suspended_temp") {
    const until = toDate(d.suspendedUntil);
    return !until || until.getTime() > Date.now();
  }
  return false;
}

/* ===================== DRIVER PROFILE ===================== */
function initialsAvatar(name) {
  const ini = String(name || "س").trim().split(/\s+/).slice(0, 2).map(x => x[0] || "").join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="100%" height="100%" rx="80" fill="#e8f7f1"/><text x="50%" y="55%" dominant-baseline="middle" text-anchor="middle" font-family="Arial" font-size="58" font-weight="700" fill="#059669">${esc(ini)}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}
function fillDriverProfile() {
  const d = state.driverData; if (!d) return;
  const name = d.name || state.user?.displayName || "السائق";
  const phone = d.phone || state.user?.phoneNumber || "لم يضف رقم الهاتف";
  const image = d.image || state.user?.photoURL || initialsAvatar(name);
  ["driverNameHome", "menuName", "profileName"].forEach(id => setText(id, name));
  ["menuPhone", "profilePhone"].forEach(id => setText(id, phone));
  ["menuAvatar", "profileAvatar"].forEach(id => setImage(id, image, name));
  setText("profileRating", d.rating?.average ? Number(d.rating.average).toFixed(1) : "لا يوجد تقييم بعد");
  setText("profileDriverId", d.driverId || "—");
  setText("verificationStatus", d.verificationStatus === "verified" ? "الحساب موثق" : d.verificationStatus === "rejected" ? "الوثائق مرفوضة" : "التحقق قيد المراجعة");
  setText("homeRating", d.rating?.average ? Number(d.rating.average).toFixed(1) : "—");
  setText("vType", vehicleName(d.vehicle)); setText("vPlate", d.plate || "غير مسجل");
  if ($("editName")) $("editName").value = d.name || "";
  if ($("editPhone")) $("editPhone").value = d.phone || "";
  updateAdminStatusUI(d); setupOnlineToggle();
}
function vehicleName(v) { const map = { moto: "دراجة نارية", motorcycle: "دراجة نارية", bike: "دراجة", bicycle: "دراجة", car: "سيارة", scooter: "سكوتر" }; return map[v] || v || "غير مسجل"; }
function updateAdminStatusUI(d) {
  const banner = $("warningBanner"); if (!banner || !d) return;
  const status = d.adminStatus || "active"; const suspended = isDriverSuspended(d);
  if (status === "warned" || suspended) {
    const title = banner.querySelector("strong");
    if (title) title.textContent = status === "warned" ? "إنذار من الإدارة" : "حسابك موقوف";
    setText("warningMessageText", d.adminNotes || "يرجى التواصل مع الإدارة.");
    banner.classList.remove("hidden");
  } else banner.classList.add("hidden");
  state.previousAdminStatus = status;
}

/* ===================== DRIVER SNAPSHOT ===================== */
function subscribeDriverSnapshot(driverId) {
  const unsub = onSnapshot(doc(db, "drivers", driverId), async snap => {
    if (!snap.exists()) return;
    const prevStatus = state.driverData?.status;
    const prevOrderId = state.driverData?.currentOrderId;
    state.driverData = { id: snap.id, ...snap.data() };
    fillDriverProfile();

    // إصلاح تلقائي: التحقق من الطلب العالق
    if (state.driverData.currentOrderId && !state.isProcessing) {
      try {
        const orderSnap = await getDoc(doc(db, "orders", state.driverData.currentOrderId));
        let isStale = false;

        if (!orderSnap.exists()) {
          isStale = true; // الطلب محذوف من قاعدة البيانات
        } else {
          const o = orderSnap.data();
          // إذا كان الطلب مكتملاً أو ملغياً أو مسنداً لسائق آخر
          if (isDelivered(o.status) || isCancelled(o.status) || o.driverId !== driverId) {
            isStale = true;
          }
        }

        if (isStale) {
          console.log("Auto-cleaning stale order:", state.driverData.currentOrderId);
          await updateDoc(doc(db, "drivers", driverId), {
            currentOrderId: null,
            status: "online",
            updatedAt: serverTimestamp()
          });
          return; // سننتظر تحديث الـ snapshot مرة أخرى
        }
      } catch (e) {
        console.warn("Auto-cleanup check failed:", e);
      }
    }

    if (isDriverSuspended()) stopHeartbeatAndGPS();
    else {
      const shouldRun = ["online", "online_busy"].includes(state.driverData.status);
      if (!shouldRun) stopHeartbeatAndGPS();
      else if (prevStatus !== state.driverData.status || prevOrderId !== state.driverData.currentOrderId) startHeartbeatAndGPS();
    }
    evaluateOffers();
    handleRequestOffers();
    }, error => console.error("Driver snapshot error:", error));
  state.unsubscribers.push(unsub);
}

/* ===================== ADMIN WARNINGS → DRIVER ===================== */
function subscribeDriverWarnings(driverId) {
  const q = query(collection(db, "drivers", driverId, "warnings"), orderBy("createdAt", "desc"), limit(20));
  let first = true;
  const unsub = onSnapshot(q, snap => {
    const docs = snap.docs.map(d => ({ id: d.id, ...d.data() })).reverse(); // الأقدم أولاً
    docs.forEach(w => {
      const msg = `${w.reason || "إنذار من الإدارة"}${w.orderNumber ? ` (الطلب #${w.orderNumber})` : ""}`;
      const added = notifications.add("warning", "⚠️ إنذار من الإدارة", msg, w.id);
      const createdMs = toDate(w.createdAt)?.getTime() || Date.now();
      if (added && (!first || Date.now() - createdMs < 10 * 60 * 1000)) {
        showToast("وصلك إنذار من الإدارة — راجع الإشعارات", "error");
        playOfferBeep();
      }
    });
    first = false;
  }, err => console.warn("Warnings listener:", err.message));
  state.unsubscribers.push(unsub);
}

/* ===================== ONLINE TOGGLE ===================== */
function setupOnlineToggle() {
  const toggle = $("onlineToggle"); const d = state.driverData; if (!toggle || !d) return;
  const suspended = isDriverSuspended(d);
  const busy = d.status === "online_busy" || !!d.currentOrderId;
  const online = d.status === "online" || busy;
  toggle.checked = online && !suspended; toggle.disabled = busy || suspended;
  setText("statusText", suspended ? "الحساب موقوف" : busy ? "لديك طلب" : online ? "متصل الآن" : "غير متصل");
  toggle.onchange = async e => {
    const wantOnline = e.target.checked;
    if (isDriverSuspended()) { e.target.checked = false; showToast("حسابك موقوف من الإدارة", "error"); return; }
    if (state.isProcessing) { e.target.checked = !wantOnline; return; }
    toggle.disabled = true;
    try {
      await updateDoc(doc(db, "drivers", d.id), { status: wantOnline ? "online" : "offline", updatedAt: serverTimestamp() });
      state.driverData.status = wantOnline ? "online" : "offline";
      if (wantOnline) startHeartbeatAndGPS(); else stopHeartbeatAndGPS();
      setupOnlineToggle(); evaluateOffers();
    } catch (error) {
      console.error("Online toggle error:", error); e.target.checked = !wantOnline; showToast("تعذر تغيير حالة الاتصال", "error");
    } finally { toggle.disabled = false; setupOnlineToggle(); }
  };
}

/* ===================== ORDERS LISTENERS ===================== */
function setupOrdersListeners() {
  if (!state.driverData) return;
  state.orderUnsubs.forEach(fn => { try { fn(); } catch (_) {} }); state.orderUnsubs = [];
  const id = state.driverData.id; if (!id) return;

  const offersQ = query(collection(db, "orders"), where("offeredTo", "==", id));
  const driverQ = query(collection(db, "orders"), where("driverId", "==", id));

  const u1 = onSnapshot(offersQ, snap => {
    state.offerDocs = snap.docs.map(x => ({ id: x.id, ...x.data() })).filter(o => isOfferEligible(o.status));
    evaluateOffers();
  }, error => console.error("Offers listener error:", error));

  const u2 = onSnapshot(driverQ, snap => {
    const allDriverOrders = snap.docs.map(x => ({ id: x.id, ...x.data() }));

    state.activeOrders = allDriverOrders.filter(o => !isDelivered(o.status) && !isCancelled(o.status));
    state.historyOrders = allDriverOrders
      .filter(o => isDelivered(o.status))
      .sort((a, b) => (b.deliveredAt?.toMillis?.() || 0) - (a.deliveredAt?.toMillis?.() || 0));

    renderActiveOrders(state.activeOrders);
    renderHistory();
    renderEarnings();

  }, error => console.error("Driver orders listener error:", error));

  // مستمع عروض «طلب سائق من المطعم»
  const u3 = onSnapshot(
    query(collection(db, "driver_request_offers"), where("driverId", "==", id)),
    snap => {
      state.requestOffers = snap.docs.map(x => ({ id: x.id, ...x.data() }));
      handleRequestOffers();
    },
    error => console.error("Restaurant request offers listener error:", error)
  );

  state.orderUnsubs.push(u1, u2, u3);
}

/* ===================== OFFER MANAGEMENT ===================== */
function evaluateOffers() {
  if (state.currentOffer || state.currentRequestOffer || state.isProcessing || isDriverSuspended()) return;
  if (state.driverData?.status !== "online" || state.driverData?.currentOrderId) return;
  const next = state.offerDocs.find(o => !state.dismissed.has(o.id));
  if (next) { showOffer(next); return; }
  evaluateRequestOffers();
}
function showOffer(order) {
  if (state.currentOffer || !isOfferEligible(order.status) || isDriverSuspended()) return;
  const expiry = toDate(order.offerExpiresAt);
  if (!expiry || expiry.getTime() <= Date.now()) {
    state.dismissed.add(order.id);
    releaseExpiredOfferIfMine(order.id);
    return;
  }
  state.currentOffer = order;

  const isExt = isExternalOrder(order);

  // عنوان المصدر
  setText("offerRest", isExt ? getPickupLabel(order) : (order.restaurantName || order.restaurant?.name || "المطعم"));

  // التسمية فوق العنوان
  setText("offerRestLabel", isExt ? "نقطة الاستلام" : "المطعم");

  // السطر الفرعي (للطلبات الخارجية: الوجهة)
  const subEl = $("offerRestSub");
  if (subEl) {
    if (isExt) {
      subEl.style.display = "block";
      subEl.textContent = `إلى: ${getDeliveryLabel(order)}`;
    } else {
      subEl.style.display = "none";
      subEl.textContent = "";
    }
  }

  // الأيقونة
  const iconEl = $("offerTypeIcon");
  if (iconEl) {
    iconEl.innerHTML = isExt ? `<i data-lucide="package"></i>` : `<i data-lucide="utensils"></i>`;
    window.lucide?.createIcons?.();
  }

  // الأجرة
  const fee = getDriverEarning(order);
  setText("offerPrice", `${Number.isFinite(fee) ? fee.toFixed(2) : "0.00"} DH`);

  window.goToView("view-offer"); startOfferSound();
  state.offerDeadline = expiry.getTime(); stopOfferTimer();
  state.offerTimer = setInterval(() => {
    const left = Math.max(0, Math.ceil((state.offerDeadline - Date.now()) / 1000));
    setText("timerText", left);
    if (!left && !state.isProcessing) {
      state.dismissed.add(order.id);
      releaseExpiredOfferIfMine(order.id);
      hideOffer();
    }
  }, 250);
  setText("timerText", Math.max(0, Math.ceil((state.offerDeadline - Date.now()) / 1000)));
  const acceptBtn = $("acceptOfferBtn");
  if (acceptBtn) { acceptBtn.disabled = false; acceptBtn.onclick = acceptCurrentOffer; }
  const rejectBtn = $("rejectOfferBtn");
  if (rejectBtn) rejectBtn.onclick = () => $("rejectReasonModal")?.classList.remove("hidden");
}
function hideOffer() {
  stopOfferSound(); stopOfferTimer(); state.currentOffer = null;
  if (state.activeOrders.length) window.goToView("view-orders-active"); else window.goToView("view-home");
  setTimeout(evaluateOffers, 300);
}

/* ===================== RELEASE EXPIRED OFFER ===================== */
async function releaseExpiredOfferIfMine(orderId) {
  if (!state.driverData) return;
  try {
    const ref = doc(db, "orders", orderId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const o = snap.data();
    if (o.offeredTo !== state.driverData.id) return;
    if (o.status !== "searching_driver") return;
    const exp = toDate(o.offerExpiresAt);
    const stillActive = exp && exp.getTime() > Date.now();
    if (stillActive) return;
    await updateDoc(ref, {
      offeredTo: null,
      offerExpiresAt: null,
      lastOfferResult: "expired",
      updatedAt: serverTimestamp()
    });
    state.offerDocs = state.offerDocs.filter(x => x.id !== orderId);
  } catch (err) {
    console.warn("releaseExpiredOfferIfMine failed:", err);
  }
}

/* ===================== REJECT OFFER ===================== */
window.submitRejectOffer = async function (reason = "other") {
  const order = state.currentOffer; if (!order || !state.driverData) return;
  try {
    await updateDoc(doc(db, "orders", order.id), {
      rejectedBy: arrayUnion(state.driverData.id),
      lastRejectReason: reason,
      updatedAt: serverTimestamp()
    });
    state.dismissed.add(order.id); state.offerDocs = state.offerDocs.filter(o => o.id !== order.id);
    $("rejectReasonModal")?.classList.add("hidden"); hideOffer(); showToast("تم الرفض");
  } catch (err) { showToast("تعذر الرفض", "error"); }
};

/* ===================== ACCEPT OFFER ===================== */
function mkErr(code) { const e = new Error(code); e.customCode = code; return e; }
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }
function isRetryableAcceptError(err) {
  const code = err.customCode || err.code;
  const msg = String(err.message || "");
  if (code === "aborted" || code === "failed-precondition" || code === "unavailable") return true;
  if (msg.toLowerCase().includes("version") || msg.toLowerCase().includes("contention")) return true;
  return false;
}
function translateAcceptError(err) {
  const code = err.customCode || err.code;
  const msg = String(err.message || "");
  if (code === "permission-denied") return { message: "لا تملك صلاحية قبول هذا الطلب.", dismiss: true };
  if (code === "aborted" || code === "failed-precondition" || msg.toLowerCase().includes("version")) return { message: "حدث تعارض مؤقت. أعد المحاولة.", dismiss: false };
  if (code === "unavailable" || msg.includes("network") || msg.includes("unavailable")) return { message: "تعذر الاتصال بالإنترنت.", dismiss: false };
  if (code === "ORDER_MISSING") return { message: "الطلب لم يعد موجوداً.", dismiss: true };
  if (code === "DRIVER_MISSING") return { message: "ملف السائق غير موجود.", dismiss: true };
  if (code === "DRIVER_SUSPENDED") return { message: "حسابك موقوف. راجع الإدارة.", dismiss: false };
  if (code === "DRIVER_BUSY") return { message: "لديك طلب نشط بالفعل.", dismiss: false };
  if (code === "DRIVER_NOT_ONLINE") return { message: "حسابك غير متصل.", dismiss: false };
  if (code === "ORDER_NOT_AVAILABLE") return { message: "الطلب لم يعد متاحاً.", dismiss: true };
  if (code === "ORDER_NOT_YOURS") return { message: "هذا الطلب لم يعد موجهاً إليك.", dismiss: true };
  if (code === "OFFER_NO_EXPIRY") return { message: "انتهت صلاحية العرض.", dismiss: true };
  if (code === "OFFER_EXPIRED") return { message: "انتهت مهلة قبول الطلب.", dismiss: true };
  return { message: msg || "تعذر قبول الطلب.", dismiss: false };
}

async function acceptCurrentOffer() {
  if (!state.currentOffer || state.isProcessing || !state.driverData || isDriverSuspended()) return;
  const selected = state.currentOffer;
  const driverId = state.driverData.id;
  state.isProcessing = true;
  let accepted = false;

  const acceptBtn = $("acceptOfferBtn");
  if (acceptBtn) { acceptBtn.disabled = true; acceptBtn.textContent = "جاري القبول..."; }

  // نوقف النبض مؤقتاً ونصفّر المتغير ليُعاد تشغيله لاحقاً
  if (state.heartbeatInterval) { clearInterval(state.heartbeatInterval); state.heartbeatInterval = null; }

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(doc(db, "orders", selected.id));
      const driverSnap = await tx.get(doc(db, "drivers", driverId));
      if (!orderSnap.exists() || !driverSnap.exists()) throw new Error("البيانات غير موجودة");

      const order = orderSnap.data();
      const driver = driverSnap.data();
            if (driver.currentOrderId && driver.currentOrderId !== selected.id) throw new Error("لديك طلب نشط");
      if (driver.currentRequestId) throw new Error("لديك مهمة مطعم نشطة");
      if (order.status !== "searching_driver") throw new Error("الطلب لم يعد متاحاً");
      if (order.offeredTo !== driverId) throw new Error("العرض ليس لك");

      const expiry = toDate(order.offerExpiresAt);
      if (!expiry || expiry.getTime() <= Date.now()) throw new Error("انتهت صلاحية العرض");

      tx.update(doc(db, "orders", selected.id), {
        status: "assigned",
        driverId,
        driverName: driver.name || "سائق",
        driverPhone: driver.phone || state.user?.phoneNumber || "",
        offeredTo: null,
        assignedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      tx.update(doc(db, "drivers", driverId), {
        status: "online_busy",
        currentOrderId: selected.id,
        updatedAt: serverTimestamp()
      });
    });

    state.driverData.status = "online_busy";
    state.driverData.currentOrderId = selected.id;
    state.offerDocs = state.offerDocs.filter((o) => o.id !== selected.id);
    accepted = true;
    hideOffer();
    showToast("تم قبول الطلب بنجاح");
  } catch (err) {
    showToast(err.message || "تعذر قبول الطلب", "error");
    state.dismissed.add(selected.id);
    hideOffer();
  } finally {
    state.isProcessing = false;
    if (acceptBtn) { acceptBtn.disabled = false; acceptBtn.textContent = "قبول"; }

    // بعد انتهاء المعالجة: أعد تشغيل النبض و GPS، وأرسل الموقع فوراً للمطعم
    startHeartbeatAndGPS();
    if (accepted) requestDriverLocation();
  }
}

/* ===================== MAP & ACTIVE ORDER WORKFLOW ===================== */
function validLatLng(v) {
  if (!v || typeof v !== "object") return null;
  const lat = Number(v.lat ?? v.latitude ?? v._lat); const lng = Number(v.lng ?? v.lon ?? v.longitude ?? v._long);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return [lat, lng];
}

function orderCoords(o, type) {
  if (type === "restaurant") {
    for (const x of [o.restaurantLocation, o.restaurantCoordinates, o.restaurant?.location, o.pickup]) {
      const c = validLatLng(x); if (c) return c;
    }
    return null;
  }
  const direct = [
    o.delivery, o.delivery?.location,
    o.customerLocation, o.deliveryLocation, o.deliveryCoordinates, o.customerCoordinates,
    o.destinationLocation, o.dropoffLocation, o.location, o.coordinates, o.addressLocation,
    o.address?.location, o.deliveryAddress?.location,
    { lat: o.latitude, lng: o.longitude }, { lat: o.lat, lng: o.lng }
  ];
  for (const x of direct) { const c = validLatLng(x); if (c) return c; }
  // بحث تلقائي في أي حقل اسمه يشبه موقع أو إحداثيات
  for (const [k, v] of Object.entries(o)) {
    if (/restaurant|pickup|driver/i.test(k)) continue;
    if (v && typeof v === "object" && /loc|coord|geo|lat/i.test(k)) {
      const c = validLatLng(v); if (c) return c;
    }
  }
  return null;
}



async function getRestaurantCoords(order) {
  // الطلبات الخارجية: استخدام pickupLocation
  if (isExternalOrder(order)) {
    const loc = order.pickupLocation;
    if (loc?.lat && loc?.lng) {
      const lat = Number(loc.lat), lng = Number(loc.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return [lat, lng];
    }
    return null;
  }

  // الطلبات العادية: من بيانات الطلب أو من مجموعة restaurants
  let coords = orderCoords(order, "restaurant");
  if (coords) return coords;

  if (order.restaurantId) {
    try {
      const restSnap = await getDoc(doc(db, "restaurants", order.restaurantId));
      if (restSnap.exists()) {
        const rData = restSnap.data();
        return validLatLng(rData.location || rData.coordinates);
      }
    } catch (e) { console.warn("Could not fetch restaurant coords:", e); }
  }
  return null;
}

async function getRestaurantDetails(order) {
  // الطلبات الخارجية: بيانات نقطة الاستلام
  if (isExternalOrder(order)) {
    return {
      address: order.pickupAddress || "نقطة استلام",
      phone: "" // لا نعرض هاتف العميل في بطاقة الاستلام
    };
  }

  // الطلبات العادية
  let address = order.restaurantAddress || "";
  let phone = order.restaurantPhone || "";

  if ((!address || !phone) && order.restaurantId) {
    try {
      const restSnap = await getDoc(doc(db, "restaurants", order.restaurantId));
      if (restSnap.exists()) {
        const rData = restSnap.data();
        address = address || rData.address || rData.street || rData.city || rData.location?.address || rData.location?.street || "";
        phone = phone || rData.phone || rData.phoneNumber || "";
      }
    } catch (e) { console.warn("Could not fetch restaurant details:", e); }
  }

  return {
    address: address || "الموقع متاح على الخريطة",
    phone
  };
}

function getActionButtonText(status, order) {
  const isExt = order && isExternalOrder(order);
  if (status === "assigned") return isExt ? "استلمت الغرض" : "استلمت الطلب من المطعم";
  if (status === "picked_up" || status === "on_the_way") return isExt ? "تم توصيل الغرض" : "تم توصيل الطلب للزبون";
  return "متابعة";
}
function getNextStatus(current) {
  if (current === "assigned") return "picked_up";
  if (current === "picked_up" || current === "on_the_way") return "delivered";
  return null;
}

/* ===================== HOME SUMMARY (الصفحة الرئيسية) ===================== */
// تضع قيمة داخل عنصر: تجرب الـ id أولاً، وإذا لم تجده تبحث عنه بنص العنوان داخل الصفحة الرئيسية
function setHomeValue(ids, labelText, value) {
  let el = null;
  for (const id of ids) { el = $(id); if (el) break; }

  if (!el) {
    const home = $("view-home");
    if (home) {
      const label = [...home.querySelectorAll("*")].find(
        (n) => n.children.length === 0 && n.textContent.trim() === labelText
      );
      if (label) {
        el = label.nextElementSibling || label.parentElement?.lastElementChild || null;
        if (el === label) el = null;
      }
    }
  }
  if (el) el.textContent = value;
}

function updateHomeSummary() {
  // 1) أرباح اليوم + عدد طلبات اليوم (نفس طريقة حساب صفحة الأرباح)
  const todayStr = new Date().toDateString();
  let todayEarnings = 0;
  let todayCount = 0;

  (state.historyOrders || []).forEach((o) => {
    if (!o.deliveredAt) return;
    const d = o.deliveredAt.toDate ? o.deliveredAt.toDate() : new Date(o.deliveredAt);
    if (!Number.isNaN(d.getTime()) && d.toDateString() === todayStr) {
      todayEarnings += getDriverEarning(o);
      todayCount++;
    }
  });

  setHomeValue(["homeEarnings", "homeTodayEarnings", "todayEarnings"], "أرباح اليوم", `DH ${todayEarnings.toFixed(2)}`);
  setHomeValue(["homeOrders", "homeTodayOrders", "todayOrders"], "طلبات اليوم", String(todayCount));

  // 2) بيانات الطلب الحالي
  const current = (state.activeOrders || [])[0];
    const statusLabels = { assigned: "في الطريق للمطعم", picked_up: "تم الاستلام", on_the_way: "في الطريق للزبون" };
  setText("activeOrderStatus", current ? (statusLabels[current.status] || "قيد التنفيذ") : "—");
  if (current) {
    const amount = Number(current.pricing?.total ?? current.total ?? current.totalAmount ?? current.subtotal ?? 0) || 0;
    setHomeValue(["homeOrderRestaurant", "homeCurrentRestaurant", "activeOrderRestaurant"], "المطعم", getPickupLabel(current));
    setHomeValue(["homeOrderTotal", "homeCurrentTotal", "activeOrderTotal"], "قيمة الطلب", `DH ${amount.toFixed(2)}`);
  } else {
    setHomeValue(["homeOrderRestaurant", "homeCurrentRestaurant", "activeOrderRestaurant"], "المطعم", "—");
    setHomeValue(["homeOrderTotal", "homeCurrentTotal", "activeOrderTotal"], "قيمة الطلب", "DH 0.00");
  }
}

async function renderActiveOrders(orders) {
  updateHomeSummary(); // تحديث ملخص الصفحة الرئيسية
  const list = $("activeOrdersList");
  const empty = $("homeEmptyState");
  const summary = $("activeOrderSummary");
  const mapBox = $("map-container");

  if (!orders.length) {
    if (list) list.innerHTML = `<div class="empty-state"><p>لا يوجد طلب نشط حالياً</p></div>`;
    empty?.classList.remove("hidden"); summary?.classList.add("hidden"); mapBox?.classList.add("hidden"); return;
  }

  const first = orders[0];
  empty?.classList.add("hidden"); summary?.classList.remove("hidden"); mapBox?.classList.remove("hidden");

  if (list) {
    let html = '';
    for (const o of orders) {
      const btnText = getActionButtonText(o.status, o);
      const nextStatus = getNextStatus(o.status);

      const restCoords = await getRestaurantCoords(o);
      const restDetails = await getRestaurantDetails(o);
      const custCoords = orderCoords(o, "customer");

      const isExt = isExternalOrder(o);
      const pickupTitle = getPickupTitle(o);
      const pickupLabel = getPickupLabel(o);
      const deliveryLabel = getDeliveryLabel(o);

      let navCoords = null;
      let navLabel = "";
      if (o.status === 'assigned' && restCoords) {
        navCoords = restCoords;
        navLabel = isExt ? "التوجه لنقطة الاستلام" : "التوجه إلى المطعم";
      }
      if ((o.status === 'picked_up' || o.status === 'on_the_way') && custCoords) {
        navCoords = custCoords;
        navLabel = isExt ? "التوجه لنقطة التسليم" : "التوجه إلى الزبون";
      }

      // المسافات (مسافة الطريق الحقيقية عبر OSRM)
      const tripInfo = await getRoadInfo(restCoords, custCoords); // مطعم ← زبون
     const myPos = state.currentLocation || (state.driverData?.location ? validLatLng(state.driverData.location) : null);
const toTarget = (navCoords && myPos) ? await getRoadInfo(myPos, navCoords) : null; // أنت ← الوجهة
      // الأرباح والمبلغ
      const earning = getDriverEarning(o);
      const orderTotal = Number(o.pricing?.total ?? o.total ?? o.totalAmount ?? 0) || 0;
      const payRaw = String(o.paymentMethod || o.payment?.method || "").toLowerCase();
      const isCash = ["cash", "cod", "نقدا", "نقداً"].includes(payRaw);
      const earnHtml = `<div style="display:flex;justify-content:space-between;padding:12px;background:#ECFDF5;color:#047857;border-radius:12px;font-size:13px;margin-bottom:8px;"><span>أجرتك من هذا الطلب</span><strong>${earning.toFixed(2)} DH</strong></div>
        ${isCash && orderTotal ? `<div style="display:flex;justify-content:space-between;padding:12px;background:#FEF3C7;color:#92400E;border-radius:12px;font-size:13px;"><span>💵 المبلغ المطلوب تحصيله</span><strong>${orderTotal.toFixed(2)} DH</strong></div>` : ''}`;

      const isPickedUp = o.status === 'picked_up' || o.status === 'on_the_way';
      const isDelivered = o.status === 'delivered';

      // محتوى بطاقة المصدر: items للعادي، description للخارجي
      const cardBody = isExt
        ? `
          <div style="margin-top:12px; padding-top:12px; border-top:1px dashed var(--border);">
            <p style="font-size:12px; font-weight:bold; margin-bottom:6px; color:var(--text-secondary);">وصف المهمة:</p>
            <p style="margin:0; font-size:13px; color:var(--text); line-height:1.5;">${esc(o.description || o.title || "—")}</p>
            ${o.orderType ? `<p style="margin:8px 0 0; font-size:11px; color:var(--warning); font-weight:600;">${esc(getOrderTypeLabel(o))}</p>` : ''}
          </div>
        `
        : `
          <div style="margin-top:12px; padding-top:12px; border-top:1px dashed var(--border);">
            <p style="font-size:12px; font-weight:bold; margin-bottom:6px; color:var(--text-secondary);">محتويات الطلب:</p>
            <ul style="margin:0; padding:0 16px; font-size:13px; color:var(--text);">
              ${(o.items || []).map(i => `<li style="margin-bottom:4px;">${i.quantity || 1}× ${esc(i.name)}</li>`).join('') || '<li>لا توجد تفاصيل</li>'}
            </ul>
          </div>
        `;

      html += `
      <article class="driver-order-card" style="background: var(--surface); border-radius: 16px; padding: 20px; box-shadow: 0 4px 16px rgba(0,0,0,0.06); margin-bottom: 16px;">

        <!-- Progress Bar -->
        <div style="display:flex; justify-content:space-between; margin-bottom:24px; position:relative; padding: 0 10px;">
          <div style="position:absolute; top:12px; left:30px; right:30px; height:4px; background:#E5E7EB; z-index:1;"></div>
          <div style="position:absolute; top:12px; left:30px; right:${isDelivered ? '30px' : isPickedUp ? '50%' : 'calc(100% - 30px)'}; height:4px; background:var(--primary); z-index:2; transition:0.3s;"></div>

          <div style="z-index:3; text-align:center; width:60px;">
            <div style="width:24px; height:24px; border-radius:50%; background:var(--primary); color:#fff; margin:0 auto 4px; display:flex; align-items:center; justify-content:center; font-size:12px;">✓</div>
            <span style="font-size:10px; font-weight:bold; color:var(--primary);">مقبول</span>
          </div>
          <div style="z-index:3; text-align:center; width:60px;">
            <div style="width:24px; height:24px; border-radius:50%; background:${isPickedUp || isDelivered ? 'var(--primary)' : '#E5E7EB'}; color:#fff; margin:0 auto 4px; display:flex; align-items:center; justify-content:center; font-size:12px;">${isPickedUp || isDelivered ? '✓' : '2'}</div>
            <span style="font-size:10px; color:${isPickedUp || isDelivered ? 'var(--primary)' : '#9CA3AF'}; font-weight:bold;">استلام</span>
          </div>
          <div style="z-index:3; text-align:center; width:60px;">
            <div style="width:24px; height:24px; border-radius:50%; background:${isDelivered ? 'var(--primary)' : '#E5E7EB'}; color:#fff; margin:0 auto 4px; display:flex; align-items:center; justify-content:center; font-size:12px;">${isDelivered ? '✓' : '3'}</div>
            <span style="font-size:10px; color:${isDelivered ? 'var(--primary)' : '#9CA3AF'}; font-weight:bold;">تسليم</span>
          </div>
        </div>

        <!-- Trip Info -->
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:16px;">
          <div style="background:#F0FDF4; border-radius:12px; padding:12px; text-align:center;">
            <p style="margin:0 0 4px; font-size:11px; color:var(--text-secondary);">${isExt ? 'استلام ← تسليم' : 'مطعم ← زبون'}</p>
            <strong style="font-size:16px; color:#059669;">${fmtInfo(tripInfo)}</strong>
          </div>
          <div style="background:#EFF6FF; border-radius:12px; padding:12px; text-align:center;">
            <p style="margin:0 0 4px; font-size:11px; color:var(--text-secondary);">${o.status === 'assigned' ? 'المسافة إلى الاستلام' : 'المسافة إلى الزبون'}</p>
            <strong class="js-dist-target" data-lat="${navCoords ? navCoords[0] : ''}" data-lng="${navCoords ? navCoords[1] : ''}" style="font-size:14px; color:#1D4ED8;">${toTarget ? fmtInfo(toTarget) + ' • ' + toTarget.min + ' د' : '—'}</strong>
          </div>
          <div style="background:#FFFBEB; border-radius:12px; padding:12px; text-align:center;">
            <p style="margin:0 0 4px; font-size:11px; color:var(--text-secondary);">أرباحك</p>
            <strong style="font-size:16px; color:#B45309;">${earning.toFixed(2)} DH</strong>
          </div>
          <div style="background:#F5F3FF; border-radius:12px; padding:12px; text-align:center;">
            <p style="margin:0 0 4px; font-size:11px; color:var(--text-secondary);">قيمة الطلب</p>
            <strong style="font-size:16px; color:#6D28D9;">${orderTotal.toFixed(2)} DH</strong>
          </div>
        </div>

        <!-- Pickup Card (Restaurant or Pickup Point) -->
        <div style="border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 16px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
            <div style="flex:1;min-width:0;">
              <p style="margin:0 0 2px; font-size:11px; color:${isExt ? 'var(--warning)' : 'var(--primary)'}; font-weight:700; text-transform:uppercase; letter-spacing:0.5px;">${esc(pickupTitle)}</p>
              <h4 style="margin:0 0 4px; font-size:16px; font-weight:bold;">${esc(pickupLabel)}</h4>
              <p style="margin:0; font-size:12px; color:var(--text-secondary);">${esc(restDetails.address)}</p>
            </div>
            <div style="display:flex; gap:8px;">
              ${restDetails.phone ? `<a href="tel:${restDetails.phone}" style="width:36px;height:36px;border-radius:50%;background:#E0F2FE;color:#0284C7;display:flex;align-items:center;justify-content:center;"><i data-lucide="phone" style="width:16px;"></i></a>` : ''}
            </div>
          </div>
          ${cardBody}
        </div>

        <!-- Delivery Card (Customer or Destination) -->
        ${isPickedUp || isDelivered || isExt ? `
        <div style="border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 16px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
            <div style="flex:1;min-width:0;">
              <p style="margin:0 0 2px; font-size:11px; color:#6D28D9; font-weight:700; text-transform:uppercase; letter-spacing:0.5px;">${isExt ? 'نقطة التسليم' : 'الزبون'}</p>
              <h4 style="margin:0 0 4px; font-size:16px; font-weight:bold;">${esc(o.customerName || "الزبون")}</h4>
              <p style="margin:0; font-size:12px; color:var(--text-secondary);">${esc(deliveryLabel)}</p>
            </div>
            <div style="display:flex; gap:8px;">
              ${o.customerPhone ? `<a href="tel:${esc(o.customerPhone)}" style="width:36px;height:36px;border-radius:50%;background:#DCFCE7;color:#16A34A;display:flex;align-items:center;justify-content:center;"><i data-lucide="phone" style="width:16px;"></i></a>` : ''}
              ${o.customerPhone && waLink(o.customerPhone) ? `<a href="${waLink(o.customerPhone)}" target="_blank" rel="noopener" style="width:36px;height:36px;border-radius:50%;background:#DCFCE7;color:#16A34A;display:flex;align-items:center;justify-content:center;"><i data-lucide="message-circle" style="width:16px;"></i></a>` : ''}
            </div>
          </div>
          ${o.note ? `<div style="background:#FEF3C7; color:#92400E; padding:8px; border-radius:8px; font-size:12px; margin-top:8px;"><strong>ملاحظة:</strong> ${esc(o.note)}</div>` : ''}
        </div>` : ''}

        ${earnHtml}

        <!-- Actions -->
        <div style="display: flex; gap: 8px; flex-direction: column; margin-top: 20px;">
          ${navCoords ? `
          <button onclick="openNavigation(${navCoords[0]}, ${navCoords[1]})"
                  style="width:100%; padding:14px; background:#EFF6FF; color:#1D4ED8; border:1px solid #BFDBFE; border-radius:12px; font-weight:bold; font-size:15px; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:8px;">
            <i data-lucide="navigation"></i> ${navLabel} (Google Maps)
          </button>` : ''}

          ${nextStatus ? `
          <button onclick="updateOrderStatus('${o.id}', '${nextStatus}')"
                  style="width:100%; padding:16px; background:var(--primary); color:#fff; border:none; border-radius:12px; font-weight:bold; font-size:16px; cursor:pointer; transition: 0.2s; box-shadow: 0 4px 12px rgba(16, 185, 129, 0.3);">
            ${btnText}
          </button>` : `
          <div style="text-align: center; padding: 14px; color: var(--success); font-weight: bold; background: #ECFDF5; border-radius: 12px;">
            <i data-lucide="check-circle"></i> اكتمل هذا الطلب
          </div>`}
        </div>
      </article>
      `;
    }
    list.innerHTML = html;
  }

  drawOrderMap(first);
  window.lucide?.createIcons?.();
}

window.updateOrderStatus = async function(orderId, newStatus) {
  if (state.isProcessing) return;

  // تأكيد قبل التنفيذ (قبل تفعيل isProcessing حتى لا يتجمد التطبيق عند الإلغاء)
  const confirmMsg = newStatus === 'delivered' ? "هل سلّمت الطلب للزبون فعلاً؟" : "هل استلمت الطلب فعلاً؟";
  if (!confirm(confirmMsg)) return;

  state.isProcessing = true;

  document.querySelectorAll(`button[onclick*="updateOrderStatus('${orderId}'"]`).forEach(b => {
    b.disabled = true;
    b.style.opacity = "0.7";
  });

  try {
    const orderRef = doc(db, "orders", orderId);
    const driverRef = doc(db, "drivers", state.driverData.id);
    const now = serverTimestamp();

    let updateData = { status: newStatus, updatedAt: now };
    if (newStatus === 'picked_up') updateData.pickedUpAt = now;
    if (newStatus === 'delivered') updateData.deliveredAt = now;

    if (newStatus === 'delivered') {
      await runTransaction(db, async (tx) => {
        // يجب قراءة وثيقة الطلب ووثيقة السائق قبل تحديثهما
        const oSnap = await tx.get(orderRef);
        const dSnap = await tx.get(driverRef);

        if (!oSnap.exists() || oSnap.data().driverId !== state.driverData.id) throw new Error("Unauthorized");
        if (!dSnap.exists()) throw new Error("DriverNotFound");

        tx.update(orderRef, updateData);
        tx.update(driverRef, { currentOrderId: null, status: "online", updatedAt: now });
      });
      state.driverData.currentOrderId = null;
      state.driverData.status = "online";
      showToast("تم توصيل الطلب بنجاح! 🎉");
      window.goToView("view-home");
    } else {
      await updateDoc(orderRef, updateData);
      showToast("تم تحديث حالة الطلب بنجاح");
      const orderIndex = state.activeOrders.findIndex(o => o.id === orderId);
      if (orderIndex > -1) {
        state.activeOrders[orderIndex].status = newStatus;
        renderActiveOrders(state.activeOrders);
      }
    }
  } catch (error) {
    console.error("Update status error:", error);
    showToast("تعذر تحديث حالة الطلب، تحقق من الاتصال", "error");
  } finally {
    state.isProcessing = false;
  }
};

window.openNavigation = function(lat, lng) {
  if (!lat || !lng) return showToast("لا يوجد موقع متاح للتوجه إليه", "error");
  window.open(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`, '_blank');
};

async function drawOrderMap(order) {
  const box = $("map-container"); const el = $("map"); if (!box || !el) return;

  const customer = orderCoords(order, "customer");
  const rest = await getRestaurantCoords(order);
  const driver = state.currentLocation || (state.driverData?.location ? [state.driverData.location.lat, state.driverData.location.lng] : [33.5731, -7.5898]);
  const points = [driver, rest, customer].filter(Boolean);

  if (!points.length) return;
  box.classList.remove("hidden"); if (!window.L) return;

  if (!state.map) {
    state.map = L.map(el, { zoomControl: false }).setView(driver, 14);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(state.map);
  }

  // Driver Marker (Blue)
  if (driver) {
    const driverIcon = L.divIcon({ className: 'custom-marker', html: '<div style="background:#3B82F6;width:16px;height:16px;border-radius:50%;border:3px solid white;box-shadow:0 2px 5px rgba(0,0,0,0.3);"></div>', iconSize: [22,22], iconAnchor: [11,11] });
    if (!state.driverMarker) state.driverMarker = L.marker(driver, {icon: driverIcon}).addTo(state.map).bindPopup("أنت هنا");
    else state.driverMarker.setLatLng(driver);
  }

  // Restaurant Marker (Orange)
  if (rest) {
    const restIcon = L.divIcon({ className: 'custom-marker', html: '<div style="background:#F59E0B;width:16px;height:16px;border-radius:50%;border:3px solid white;box-shadow:0 2px 5px rgba(0,0,0,0.3);"></div>', iconSize: [22,22], iconAnchor: [11,11] });
    if (!state.restaurantMarker) state.restaurantMarker = L.marker(rest, {icon: restIcon}).addTo(state.map).bindPopup("المطعم");
    else state.restaurantMarker.setLatLng(rest);
  }

  // Customer Marker (Purple)
  if (customer) {
    const custIcon = L.divIcon({ className: 'custom-marker', html: '<div style="background:#8B5CF6;width:16px;height:16px;border-radius:50%;border:3px solid white;box-shadow:0 2px 5px rgba(0,0,0,0.3);"></div>', iconSize: [22,22], iconAnchor: [11,11] });
    if (!state.customerMarker) state.customerMarker = L.marker(customer, {icon: custIcon}).addTo(state.map).bindPopup("الزبون");
    else state.customerMarker.setLatLng(customer);
  }

  const bounds = L.latLngBounds(points);
  if (bounds.isValid()) state.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
}

function updateDriverMapMarker(coords) {
  if (!window.L || !state.map || !coords) return;
  const driverIcon = L.divIcon({ className: 'custom-marker', html: '<div style="background:#3B82F6;width:16px;height:16px;border-radius:50%;border:3px solid white;box-shadow:0 2px 5px rgba(0,0,0,0.3);"></div>', iconSize: [22,22], iconAnchor: [11,11] });
  if (!state.driverMarker) state.driverMarker = L.marker(coords, {icon: driverIcon}).addTo(state.map).bindPopup("موقعي");
  else state.driverMarker.setLatLng(coords);
}

/* ===================== HISTORY & EARNINGS ===================== */
function renderHistory() {
  const container = $("view-history");
  if (!container) return;

  container.innerHTML = `
    <div style="padding: 16px;">
      <div style="text-align: right; margin-bottom: 24px;">
        <p style="font-size: 13px; color: var(--text-secondary); margin-bottom: 4px;">سجل التوصيلات</p>
        <h2 style="margin: 0; font-size: 24px; font-weight: 900;">طلباتي السابقة</h2>
      </div>
      <div id="history-list-container"></div>
    </div>
  `;

  const listEl = $("history-list-container");

  if (!state.historyOrders.length) {
    listEl.innerHTML = `<div class="empty-state" style="text-align:center; padding:40px 20px; color:var(--text-muted); display:flex; flex-direction:column; align-items:center;">
      <i data-lucide="history" style="width:48px;height:48px;margin-bottom:12px;opacity:0.5;"></i>
      <p>لا توجد طلبات سابقة</p>
    </div>`;
    window.lucide?.createIcons?.();
    return;
  }

  listEl.innerHTML = state.historyOrders.map(o => {
    const dateStr = o.deliveredAt?.toDate ? o.deliveredAt.toDate().toLocaleString("ar-MA", { dateStyle: 'medium', timeStyle: 'short' }) : "غير محدد";
    const fee = getDriverEarning(o).toFixed(2);
    const isExt = isExternalOrder(o);

    return `
      <div style="background: var(--surface); border-radius: 12px; padding: 16px; margin-bottom: 12px; border: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
        <div style="flex:1;min-width:0;">
          <h4 style="margin: 0 0 6px; font-size: 15px; font-weight: bold; color: var(--text);">${esc(getPickupLabel(o))}</h4>
          <p style="margin: 0 0 4px; font-size: 11px; color: var(--text-muted);">${esc(isExt ? "خدمة مخصصة" : "مطعم")}</p>
          <p style="margin: 0; font-size: 12px; color: var(--text-secondary);"><i data-lucide="clock" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:4px;"></i>${dateStr}</p>
        </div>
        <div style="text-align: left;">
          <span class="badge" style="background:#ECFDF5; color:#059669; padding: 4px 8px; border-radius: 8px; font-size: 11px; font-weight: bold; display:inline-block; margin-bottom: 6px;">
            <i data-lucide="check-circle" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:2px;"></i> مكتمل
          </span>
          <div style="font-size: 15px; font-weight: 900; color: var(--text);">${fee} <span style="font-size:10px;">درهم</span></div>
        </div>
      </div>
    `;
  }).join("");
  window.lucide?.createIcons?.();
}

function periodStart(p) {
  const n = new Date();
  const d = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  if (p === "week") d.setDate(d.getDate() - 6);
  if (p === "month") d.setDate(1);
  return d;
}
window.setEarningsPeriod = function (p) { state.earningsPeriod = p; renderEarnings(); };

function renderEarnings() {
  const container = $("view-earnings");
  if (!container) return;
  const period = state.earningsPeriod || "today";
  const labels = { today: "اليوم", week: "آخر 7 أيام", month: "هذا الشهر" };
  const start = periodStart(period);
  const orders = state.historyOrders.filter(o => { const d = toDate(o.deliveredAt); return d && d >= start; });
  const total = orders.reduce((s, o) => s + getDriverEarning(o), 0);
  const avg = orders.length ? total / orders.length : 0;

  const tabs = Object.keys(labels).map(k => `
    <button onclick="setEarningsPeriod('${k}')" style="flex:1; padding:8px; border:none; border-radius:8px; font-size:13px; font-weight:bold; ${k === period ? 'color:var(--primary); background:#fff; box-shadow:0 1px 3px rgba(0,0,0,0.1);' : 'color:var(--text-secondary); background:transparent;'}">${labels[k]}</button>`).join("");

  const rows = orders.slice(0, 20).map(o => {
    const d = toDate(o.deliveredAt);
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:16px; background:var(--surface); border-radius:12px; border:1px solid var(--border);">
        <div style="flex:1; min-width:0;">
          <h5 style="margin:0 0 4px; font-size:14px; font-weight:bold;">${esc(getPickupLabel(o))}</h5>
          <span style="font-size:11px; color:var(--text-muted);">${d ? d.toLocaleString("ar-MA", { dateStyle: "medium", timeStyle: "short" }) : ""}</span>
        </div>
        <span style="font-size:15px; color:var(--success); font-weight:900;">+${getDriverEarning(o).toFixed(2)} DH</span>
      </div>`;
  }).join("") || '<p style="text-align:center; color:var(--text-muted); font-size:12px; padding:20px;">لا توجد أرباح في هذه الفترة</p>';

  container.innerHTML = `
    <div style="padding:16px;">
      <div style="text-align:right; margin-bottom:24px;">
        <p style="font-size:13px; color:var(--text-secondary); margin-bottom:4px;">ملخصك المالي</p>
        <h2 style="margin:0; font-size:24px; font-weight:900;">الأرباح</h2>
      </div>
      <div style="display:flex; background:#F3F4F6; border-radius:12px; padding:4px; margin-bottom:24px;">${tabs}</div>
      <div style="background:var(--primary); color:#fff; padding:24px; border-radius:20px; text-align:center; margin-bottom:24px; box-shadow:0 4px 16px rgba(16,185,129,0.3);">
        <p style="margin:0 0 8px; font-size:14px; opacity:0.9;">إجمالي أرباح ${labels[period]}</p>
        <h1 style="margin:0; font-size:36px; font-weight:900;">${total.toFixed(2)} <span style="font-size:16px; font-weight:normal;">DH</span></h1>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-bottom:24px;">
        <div style="background:var(--surface); border:1px solid var(--border); padding:16px; border-radius:16px; text-align:center;">
          <p style="margin:0 0 8px; font-size:12px; color:var(--text-secondary); font-weight:bold;">الطلبات المكتملة</p>
          <h3 style="margin:0; font-size:22px; font-weight:900;">${orders.length}</h3>
        </div>
        <div style="background:var(--surface); border:1px solid var(--border); padding:16px; border-radius:16px; text-align:center;">
          <p style="margin:0 0 8px; font-size:12px; color:var(--text-secondary); font-weight:bold;">متوسط الطلب</p>
          <h3 style="margin:0; font-size:22px; font-weight:900;">${avg.toFixed(2)} <span style="font-size:12px;">DH</span></h3>
        </div>
      </div>
      <h4 style="margin:0 0 12px; font-size:16px;">تفاصيل الأرباح</h4>
      <div style="display:flex; flex-direction:column; gap:8px;">${rows}</div>
    </div>`;
  window.lucide?.createIcons?.();
}

/* ===================== FORMS ===================== */
function bindDriverForms() {
  if (state.formsBound) return; state.formsBound = true;
  $("editProfileForm")?.addEventListener("submit", async e => {
    e.preventDefault(); if (!state.driverData) return;
    const name = $("editName")?.value.trim(); const phone = $("editPhone")?.value.trim();
    if (!name || !phone) return;
    if (state.isProcessing) { showToast("جاري معالجة عملية أخرى، حاول بعد لحظات.", "error"); return; }
    try {
      await updateDoc(doc(db, "drivers", state.driverData.id), { name, phone, updatedAt: serverTimestamp() });
      state.driverData.name = name; state.driverData.phone = phone;
      showToast("تم الحفظ بنجاح"); window.goToView("view-profile");
    } catch (error) { console.error("Edit profile error:", error); showToast("تعذر الحفظ", "error"); }
  });
}

/* ===================== THEME ===================== */
function applySavedTheme() {
  let dark = false; try { dark = localStorage.getItem("blinkDriverDark") === "1"; } catch (_) {}
  document.documentElement.toggleAttribute("data-theme", dark);
}

/* ===================== WAKE UP ON VISIBILITY ===================== */
// تحديث حالة السائق فوراً عند فتح الشاشة أو العودة للتطبيق
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.driverData) {
    if (["online", "online_busy"].includes(state.driverData.status)) {
      if (typeof startHeartbeatAndGPS === "function") startHeartbeatAndGPS();
      if (typeof requestDriverLocation === "function") requestDriverLocation();
      if (typeof evaluateOffers === "function") evaluateOffers();
    }
  }
});

/* ===================== REJECT MODAL BUTTONS ===================== */
document.querySelectorAll(".reject-reason-btn").forEach(btn => {
  btn.addEventListener("click", () => window.submitRejectOffer(btn.dataset.reason));
});
document.querySelector(".cancel-reject-btn")?.addEventListener("click", () => {
  $("rejectReasonModal")?.classList.add("hidden");
});

/* ═══════════════════════════════════════════════════════
   🍽️ مهام «طلب سائق من المطعم»
═══════════════════════════════════════════════════════ */
let releasingRequest = false;
const REQ_ERRORS = {
  OFFER_GONE: "المهمة لم تعد متاحة.",
  OFFER_EXPIRED: "انتهت مهلة قبول المهمة.",
  REQUEST_CLOSED: "المهمة ألغيت أو اكتمل عدد السائقين.",
  DRIVER_BUSY: "لديك طلب أو مهمة نشطة بالفعل.",
  DRIVER_OFFLINE: "حسابك غير متصل.",
  TASK_NOT_ACTIVE: "المهمة لم تعد نشطة."
};

function isRequestOfferLive(o) {
  return o && o.status === "offered"
    && (toDate(o.expiresAt)?.getTime() || 0) > Date.now()
    && !state.dismissed.has("req:" + o.id);
}

function evaluateRequestOffers() {
  const me = state.driverData;
  if (state.currentRequestOffer || !me || me.status !== "online" || me.currentOrderId || me.currentRequestId) return;
  const next = state.requestOffers.find(isRequestOfferLive);
  if (next) showRequestOffer(next);
}

function handleRequestOffers() {
  const me = state.driverData; if (!me) return;

  // 1) تحرير السائق إذا أُلغيت مهمته (أو انتهت)
  if (me.currentRequestId) {
    const mine = state.requestOffers.find(o => o.requestId === me.currentRequestId);
    if (mine && ["cancelled", "completed"].includes(mine.status)) {
      if (mine.status === "cancelled") showToast("المطعم ألغى المهمة", "error");
      releaseDriverFromRequest(me.currentRequestId);
    }
  }
  // 2) إغلاق نافذة العرض إذا لم يعد صالحاً (ألغاه المطعم أو انتهى)
  const cur = state.currentRequestOffer;
  if (cur) {
    const fresh = state.requestOffers.find(o => o.id === cur.id);
    if (!fresh || fresh.status !== "offered") hideRequestOffer();
  }
  renderActiveRequestCard();
  evaluateOffers();
}

async function releaseDriverFromRequest(requestId) {
  const d = state.driverData;
  if (!d || d.currentRequestId !== requestId || releasingRequest) return;
  releasingRequest = true;
  try {
    await updateDoc(doc(db, "drivers", d.id), {
      currentRequestId: null,
      status: d.currentOrderId ? "online_busy" : "online",
      updatedAt: serverTimestamp()
    });
  } catch (e) { console.warn("releaseDriverFromRequest failed:", e); }
  finally { releasingRequest = false; }
}

function ensureRequestOverlay() {
  let el = $("requestOfferOverlay");
  if (!el) {
    el = document.createElement("div");
    el.id = "requestOfferOverlay";
    el.style.cssText = "display:none;position:fixed;inset:0;z-index:9999;overflow:auto;background:var(--bg,#f4f7f8);padding:max(20px,env(safe-area-inset-top)) 20px 24px;";
    document.body.appendChild(el);
  }
  return el;
}

function showRequestOffer(o) {
  const exp = toDate(o.expiresAt)?.getTime();
  if (!exp || exp <= Date.now() || state.currentRequestOffer) return;
  state.currentRequestOffer = o;

  const loc = validLatLng(o.restaurantLocation);
  const el = ensureRequestOverlay();
  const row = (label, val) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px dashed var(--border);font-size:14px;"><span style="color:var(--text-secondary);">${label}</span><strong style="text-align:end;">${val}</strong></div>`;
  el.innerHTML = `
  <div style="max-width:480px;margin:0 auto;text-align:center;">
    <div style="display:inline-flex;align-items:center;gap:6px;background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;padding:6px 14px;border-radius:999px;font-weight:800;font-size:13px;margin-top:12px;">
      <i data-lucide="store" style="width:16px;height:16px;"></i> طلب سائق من المطعم
    </div>
    <h1 style="font-size:24px;margin:14px 0 4px;">مهمة مباشرة من مطعم</h1>
    <p style="color:var(--text-secondary);font-size:13px;margin:0 0 12px;">التوجه إلى المطعم لاستلام طلب توصيل هاتفي</p>
    <div id="reqOfferTimer" style="font-size:44px;font-weight:900;color:#059669;">${Math.ceil((exp - Date.now()) / 1000)}</div>
    <div style="text-align:right;background:var(--surface,#fff);border:1px solid var(--border);border-radius:16px;padding:14px 16px;margin:14px 0;">
      ${row("المطعم", esc(o.restaurantName))}
      ${row("العنوان", esc(o.restaurantAddress || "الموقع على الخريطة"))}
      ${row("المسافة إليك", `<span id="reqOfferDist">≈ ${formatKm(Number(o.distanceKm) || 0)}</span>`)}
      ${row("هاتف المطعم", o.restaurantPhone ? `<a href="tel:${esc(o.restaurantPhone)}" dir="ltr" style="color:#0284C7;">${esc(o.restaurantPhone)}</a>` : "—")}
      ${row("هاتف الزبون", `<a href="tel:${esc(o.customerPhone)}" dir="ltr" style="color:#16A34A;">${esc(o.customerPhone)}</a>`)}
    </div>
    ${loc ? `<button type="button" onclick="openNavigation(${loc[0]}, ${loc[1]})" style="width:100%;padding:14px;background:#EFF6FF;color:#1D4ED8;border:1px solid #BFDBFE;border-radius:12px;font-weight:bold;font-size:15px
    cursor:pointer;margin-bottom:10px;display:flex;align-items:center;justify-content:center;gap:8px;"><i data-lucide="map-pin" style="width:18px;height:18px;"></i> عرض موقع المطعم على الخريطة</button>` : ""}
    <div style="display:flex;gap:10px;">
      <button type="button" id="reqRejectBtn" class="secondary-btn" style="flex:1;">رفض</button>
      <button type="button" id="reqAcceptBtn" class="primary-btn" style="flex:2;">قبول المهمة</button>
    </div>
  </div>`;
  el.style.display = "block";
  window.lucide?.createIcons?.();
  startOfferSound();

  $("reqAcceptBtn").onclick = acceptRequestOffer;
  $("reqRejectBtn").onclick = rejectRequestOffer;

  if (loc && state.currentLocation) {
    getRoadInfo(state.currentLocation, loc).then(i => { if (i) setText("reqOfferDist", `${fmtInfo(i)} • ${i.min} د`); });
  }

  if (state.requestTimer) clearInterval(state.requestTimer);
  state.requestTimer = setInterval(() => {
    const left = Math.max(0, Math.ceil((exp - Date.now()) / 1000));
    setText("reqOfferTimer", left);
    if (!left && !state.isProcessing) expireRequestOffer(o);
  }, 500);
}

function hideRequestOffer() {
  stopOfferSound();
  if (state.requestTimer) { clearInterval(state.requestTimer); state.requestTimer = null; }
  state.currentRequestOffer = null;
  const el = $("requestOfferOverlay");
  if (el) { el.style.display = "none"; el.innerHTML = ""; }
  setTimeout(evaluateOffers, 300);
}

async function expireRequestOffer(o) {
  state.dismissed.add("req:" + o.id);
  hideRequestOffer();
  try {
    await updateDoc(doc(db, "driver_request_offers", o.id), { status: "expired", updatedAt: serverTimestamp() });
  } catch (_) { /* المطعم سيُنهي العرض عند الحاجة */ }
}

async function rejectRequestOffer() {
  const o = state.currentRequestOffer; if (!o) return;
  state.dismissed.add("req:" + o.id);
  hideRequestOffer();
  try {
    await updateDoc(doc(db, "driver_request_offers", o.id), {
      status: "rejected", rejectedAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    showToast("تم الرفض");
  } catch (e) { console.warn("reject request failed:", e); showToast("تعذر تسجيل الرفض", "error"); }
}

async function acceptRequestOffer() {
  const o = state.currentRequestOffer;
  if (!o || state.isProcessing || !state.driverData || isDriverSuspended()) return;
  const driverId = state.driverData.id;
  state.isProcessing = true;
  const btn = $("reqAcceptBtn"); if (btn) { btn.disabled = true; btn.textContent = "جاري القبول..."; }
  let accepted = false;

  try {
    const offerRef = doc(db, "driver_request_offers", o.id);
    const reqRef = doc(db, "driver_requests", o.requestId);
    const driverRef = doc(db, "drivers", driverId);

    await runTransaction(db, async (tx) => {
      const offerSnap = await tx.get(offerRef);
      const reqSnap = await tx.get(reqRef);
      const driverSnap = await tx.get(driverRef);

      if (!offerSnap.exists() || offerSnap.data().driverId !== driverId || offerSnap.data().status !== "offered") throw mkErr("OFFER_GONE");
      const exp = toDate(offerSnap.data().expiresAt);
      if (!exp || exp.getTime() <= Date.now()) throw mkErr("OFFER_EXPIRED");

      if (!reqSnap.exists()) throw mkErr("REQUEST_CLOSED");
      const r = reqSnap.data();
      const count = Number(r.acceptedCount || 0);
      if (!["offered", "partially_accepted"].includes(r.status) || count >= Number(r.requestedCount)) throw mkErr("REQUEST_CLOSED");

      if (!driverSnap.exists()) throw mkErr("DRIVER_OFFLINE");
      const d = driverSnap.data();
      if (d.currentOrderId || d.currentRequestId) throw mkErr("DRIVER_BUSY");
      if (d.status !== "online") throw mkErr("DRIVER_OFFLINE");

      const newCount = count + 1;
      tx.update(offerRef, { status: "accepted", acceptedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      tx.update(reqRef, {
        acceptedCount: newCount,
        acceptedDriverIds: [...(r.acceptedDriverIds || []), driverId],
        status: newCount >= Number(r.requestedCount) ? "accepted" : "partially_accepted",
        updatedAt: serverTimestamp()
      });
      tx.update(driverRef, { status: "online_busy", currentRequestId: o.requestId, updatedAt: serverTimestamp() });
    });

    accepted = true;
    state.driverData.status = "online_busy";
    state.driverData.currentRequestId = o.requestId;
    showToast("تم قبول المهمة ✅");
  } catch (err) {
    console.error("Accept request error:", err);
    const code = err.customCode || err.code;
    showToast(REQ_ERRORS[code] || (code === "permission-denied" ? "لا تملك صلاحية قبول هذه المهمة." : "تعذر قبول المهمة"), "error");
    state.dismissed.add("req:" + o.id);
  } finally {
    state.isProcessing = false;
    hideRequestOffer();
    if (accepted) { renderActiveRequestCard(); requestDriverLocation(); }
  }
}

const REQ_GRACE_MS = 5 * 60 * 1000;   // مهلة الوصول (نفس مهلة تطبيق الشريك)
let arrivingRequest = false;

function renderActiveRequestCard() {
  const box = $("activeRequestCard"); if (!box) return;
  const me = state.driverData;
  const o = me?.currentRequestId
    ? state.requestOffers.find(x => x.requestId === me.currentRequestId && x.status === "accepted")
    : null;
  if (!o) { box.innerHTML = ""; return; }

  const loc = validLatLng(o.restaurantLocation);
  const acceptedMs = toDate(o.acceptedAt)?.getTime() || 0;
  const arrived = !!o.arrivedAt;
  const link = (phone, color) => phone ? `<a href="tel:${esc(phone)}" dir="ltr" style="color:${color};font-weight:700;">${esc(phone)}</a>` : "—";

  const timerHtml = arrived
    ? `<div style="display:flex;align-items:center;gap:6px;padding:10px 12px;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:12px;color:#047857;font-weight:800;font-size:13px;margin:8px 0;"><i data-lucide="circle-check" style="width:16px;height:16px;"></i> تم تسجيل وصولك إلى المطعم</div>`
    : (acceptedMs ? `<div id="reqArrivalTimer" data-start="${acceptedMs}" style="padding:10px 12px;border-radius:12px;background:#FFFBEB;border:1px solid #FCD34D;color:#92400E;font-weight:800;font-size:14px;text-align:center;margin:8px 0;">—</div>` : "");

  const mainBtn = arrived
    ? `<button type="button" onclick="completeRequestTask('${o.id}')" style="padding:14px;background:var(--primary);color:#fff;border:none;border-radius:12px;font-weight:bold;font-size:15px;cursor:pointer;">تم استلام الطلب — إنهاء المهمة</button>`
    : `<button type="button" onclick="markRequestArrived('${o.id}')" style="padding:14px;background:var(--primary);color:#fff;border:none;border-radius:12px;font-weight:bold;font-size:15px;cursor:pointer;">وصلت إلى المطعم</button>`;

  box.innerHTML = `
  <div style="background:#FFFBEB;border:2px solid #FCD34D;border-radius:16px;padding:16px;margin-bottom:16px;">
    <div style="display:inline-flex;align-items:center;gap:6px;background:#FEF3C7;color:#92400E;padding:4px 12px;border-radius:999px;font-weight:800;font-size:12px;margin-bottom:10px;"><i data-lucide="store" style="width:14px;height:14px;"></i> طلب سائق من المطعم</div>
    <h3 style="margin:0 0 4px;font-size:17px;">${esc(o.restaurantName)}</h3>
    <p style="margin:0 0 10px;font-size:12px;color:var(--text-secondary);">${esc(o.restaurantAddress || "الموقع متاح على الخريطة")}</p>
    ${timerHtml}
    <div style="font-size:13px;line-height:2;">
      <div>المسافة: <strong class="js-dist-target" data-lat="${loc ? loc[0] : ""}" data-lng="${loc ? loc[1] : ""}">—</strong></div>
      <div>هاتف المطعم: ${link(o.restaurantPhone, "#0284C7")}</div>
      <div>هاتف الزبون: ${link(o.customerPhone, "#16A34A")}</div>
    </div>
    <p style="font-size:12px;color:#92400E;margin:8px 0;">توجّه إلى المطعم لاستلام طلب توصيل هاتفي.</p>
    <div style="display:flex;flex-direction:column;gap:8px;">
      ${loc ? `<button type="button" onclick="openNavigation(${loc[0]}, ${loc[1]})" style="padding:12px;background:#EFF6FF;color:#1D4ED8;border:1px solid #BFDBFE;border-radius:12px;font-weight:bold;cursor:pointer;">التوجه إلى المطعم (Google Maps)</button>` : ""}
      ${mainBtn}
    </div>
  </div>`;
  window.lucide?.createIcons?.();
  updateRequestTimer();
  refreshDriverDistance();
}

// عدّاد الوقت المتبقي للوصول، ثم «تأخرت N min» (نفس صيغة تطبيق الشريك)
function updateRequestTimer() {
  const el = $("reqArrivalTimer"); if (!el) return;
  const start = Number(el.dataset.start); if (!start) return;
  const left = start + REQ_GRACE_MS - Date.now();
  if (left > 0) {
    const s = Math.ceil(left / 1000);
    el.textContent = `الوقت المتبقي للوصول: ${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  } else {
    const late = Math.max(1, Math.floor(-left / 60000));
    el.textContent = `تأخرت ${late} min — اضغط «وصلت» فور وصولك`;
    el.style.color = "#DC2626"; el.style.background = "#FEF2F2"; el.style.borderColor = "#FECACA";
  }
}
setInterval(updateRequestTimer, 1000);

window.markRequestArrived = async function (offerId) {
  if (arrivingRequest || !state.driverData) return;
  const o = state.requestOffers.find(x => x.id === offerId);
  if (!o || o.status !== "accepted" || o.arrivedAt) return;
  arrivingRequest = true;
  try {
    await updateDoc(doc(db, "driver_request_offers", offerId), {
      arrivedAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    showToast("تم تسجيل وصولك إلى المطعم");
  } catch (err) {
    console.error("Arrive request error:", err);
    showToast(err.code === "permission-denied" ? "تعذر تسجيل الوصول: المهمة لم تعد نشطة." : "تعذر تسجيل الوصول", "error");
  } finally { arrivingRequest = false; }
};

window.completeRequestTask = async function (offerId) {
  if (state.isProcessing || !state.driverData) return;
  if (!confirm("هل استلمت الطلب من المطعم وانتهت مهمتك؟")) return;
  const driverId = state.driverData.id;
  state.isProcessing = true;
  try {
    const offerRef = doc(db, "driver_request_offers", offerId);
    const driverRef = doc(db, "drivers", driverId);
    await runTransaction(db, async (tx) => {
      const s = await tx.get(offerRef);
      if (!s.exists() || s.data().driverId !== driverId || s.data().status !== "accepted") throw mkErr("TASK_NOT_ACTIVE");
      const upd = { status: "completed", completedAt: serverTimestamp(), updatedAt: serverTimestamp() };
      if (!s.data().arrivedAt) upd.arrivedAt = serverTimestamp();   // احتياط: يسجل الوصول إن لم يُسجَّل
      tx.update(offerRef, upd);
      tx.update(driverRef, { currentRequestId: null, status: "online", updatedAt: serverTimestamp() });
    });
    state.driverData.currentRequestId = null;
    state.driverData.status = "online";
    showToast("تم إنهاء المهمة 🎉");
    renderActiveRequestCard();
  } catch (err) {
    console.error("Complete request error:", err);
    showToast(REQ_ERRORS[err.customCode] || "تعذر إنهاء المهمة", "error");
  } finally {
    state.isProcessing = false;
    handleRequestOffers();
  }
};
