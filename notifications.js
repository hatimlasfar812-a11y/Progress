import {
  getMessaging, getToken, onMessage, isSupported
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-messaging.js";
import { doc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

const VAPID_KEY = "BINV_6c6Id37w0QqG3HNaXo-YKnjnSXId1M9_L3xEExd9rxKZfTntaHTNvhjHBRHVKeyjWBx9i_mK4Toyel5vpU";
const DEVICE_ID_KEY = "blink_device_id";
const CACHE_NAME = "blink-auth-state";
const CACHE_KEY = "/__current_uid";

function getDeviceId() {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = (crypto.randomUUID && crypto.randomUUID()) || "test_device_id_123456789";
    try { localStorage.setItem(DEVICE_ID_KEY, id); } catch (_) {}
  }
  return id;
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
}

async function storeUid(uid) {
  try {
    const cache = await caches.open(CACHE_NAME);
    if (uid) await cache.put(CACHE_KEY, new Response(uid));
    else await cache.delete(CACHE_KEY);
  } catch (e) {}
}

export async function initFCM({ db, auth, appType, autoPrompt = true }) {
  try {
    if (!(await isSupported())) {
      alert("❌ المتصفح لا يدعم الإشعارات");
      return { error: "المتصفح لا يدعم الإشعارات" };
    }

    const uid = auth.currentUser?.uid;
    if (!uid) {
      alert("❌ لا يوجد مستخدم مسجل الدخول");
      return { error: "لا يوجد مستخدم مسجل" };
    }
    await storeUid(uid);

    let permission = Notification.permission;
    if (permission === "default" && autoPrompt) {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      alert("❌ لم يتم السماح بالإشعارات (الإذن: " + permission + ")");
      return { error: "لم يتم السماح بالإشعارات" };
    }

    let registration = null;
    if ("serviceWorker" in navigator) {
      try {
        // استخدام الرابط المطلق لملف الـ SW لضمان عمله على الآيفون
        const swUrl = new URL('firebase-messaging-sw.js', window.location.href).href;
        registration = await navigator.serviceWorker.register(swUrl, { scope: './' });
        await navigator.serviceWorker.ready;
      } catch (e) {
        alert("❌ خطأ في Service Worker: " + e.message);
        return { error: "فشل Service Worker: " + e.message };
      }
    }

    const messaging = getMessaging(auth.app);
    const token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      ...(registration ? { serviceWorkerRegistration: registration } : {})
    });

    if (!token) {
      alert("❌ Google لم ترجع توكن (تحقق من VAPID)");
      return { error: "Google لم ترجع توكن" };
    }

    const tokenHash = (await sha256Hex(token)).substring(0, 32);
    const deviceId = getDeviceId();
    const tokenRef = doc(db, "users", uid, "fcm_tokens", tokenHash);

    try {
      await setDoc(tokenRef, {
        token, platform: "web", appType, deviceId,
        userAgent: navigator.userAgent.substring(0, 200),
        status: "active", createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(), lastSeenAt: serverTimestamp()
      }, { merge: true });
      alert("✅ تم حفظ التوكن بنجاح!");
      return { token }; // نجاح
    } catch (e) {
      alert("❌ فشل الحفظ بقاعدة البيانات: " + e.message);
      return { error: "فشل الحفظ: " + e.message };
    }

  } catch (err) {
    alert("❌ خطأ غير متوقع: " + err.message);
    return { error: "خطأ غير متوقع: " + err.message };
  }
}

export async function clearFCMAuth() {
  await storeUid(null);
}
