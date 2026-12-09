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

export async function initFCM({ db, auth, appType, swPath = "/firebase-messaging-sw.js", autoPrompt = true }) {
  try {
    alert("1. بدأ تفعيل الإشعارات..."); // 👈 رسالة 1

    if (!(await isSupported())) {
      alert("❌ الخطأ: المتصفح لا يدعم الإشعارات");
      return null;
    }

    const uid = auth.currentUser?.uid;
    if (!uid) {
      alert("❌ الخطأ: لا يوجد مستخدم مسجل دخول");
      return null;
    }
    await storeUid(uid);

    let permission = Notification.permission;
    alert("2. حالة إذن الإشعارات: " + permission); // 👈 رسالة 2

    if (permission === "default") {
      if (!autoPrompt) return null;
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      alert("❌ الخطأ: المستخدم رفض الإشعارات أو لم يسمح بها");
      return null;
    }

    let registration = null;
    if ("serviceWorker" in navigator) {
      try {
        registration = await navigator.serviceWorker.register(swPath, { scope: "/" });
        await navigator.serviceWorker.ready;
        alert("3. تم ربط Service Worker بنجاح"); // 👈 رسالة 3
      } catch (e) {
        alert("❌ الخطأ في Service Worker: " + e.message);
      }
    }

    alert("4. جاري طلب التوكن من Google..."); // 👈 رسالة 4
    const messaging = getMessaging(auth.app);
    const token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      ...(registration ? { serviceWorkerRegistration: registration } : {})
    });

    if (!token) {
      alert("❌ الخطأ: Google لم ترجع توكن");
      return null;
    }

    alert("5. نجح جلب التوكن! جاري الحفظ..."); // 👈 رسالة 5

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
      alert("✅ 6. تم حفظ التوكن بنجاح في قاعدة البيانات!"); // 👈 رسالة النجاح
    } catch (e) {
      alert("❌ الخطأ في الحفظ بقاعدة البيانات: " + e.message); // 👈 رسالة خطأ الحفظ
    }

    onMessage(messaging, (payload) => {
      const d = payload.data || {};
      window.dispatchEvent(new CustomEvent("blink:fcm-message", { detail: { title: "إشعار", body: "وصل إشعار!", data: d } }));
    });

    return { token, permission };
  } catch (err) {
    alert("❌ خطأ غير متوقع: " + err.message);
    return null;
  }
}

export async function clearFCMAuth() {
  await storeUid(null);
}
