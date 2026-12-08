/* ============================================================
   notifications.js — Blink FCM Shared Module
   
   الاستخدام (سطران فقط في كل تطبيق — سنضيفهما لاحقاً):
     import { initFCM, clearFCMAuth } from "./notifications.js";
     await initFCM({ db, auth, appType: "driver", appName: "blink-driver" });
     await clearFCMAuth(); // عند الخروج
   ============================================================ */

import { getApp } from "https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js";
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
    id = (crypto.randomUUID && crypto.randomUUID()) ||
      "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
        const r = (Math.random() * 16) | 0;
        return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
      });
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
    if (uid) {
      await cache.put(CACHE_KEY, new Response(uid));
    } else {
      await cache.delete(CACHE_KEY);
    }
  } catch (e) {
    console.warn("[FCM] Cache API unavailable:", e);
  }
}

export async function initFCM({
  db, auth, appType, appName = "[DEFAULT]",
  swPath = "/firebase-messaging-sw.js", autoPrompt = true
}) {
  try {
    if (!(await isSupported())) {
      console.warn("[FCM] Browser not supported");
      return null;
    }
    if (!("Notification" in window)) {
      console.warn("[FCM] Notification API unavailable");
      return null;
    }

    const uid = auth.currentUser?.uid;
    if (!uid) {
      console.warn("[FCM] No authenticated user");
      return null;
    }

    await storeUid(uid);

    let permission = Notification.permission;
    if (permission === "default") {
      if (!autoPrompt) {
        console.log("[FCM] autoPrompt=false — not requesting");
        return null;
      }
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      console.log("[FCM] Permission:", permission);
      return null;
    }

    let registration = null;
    if ("serviceWorker" in navigator) {
      try {
        registration = await navigator.serviceWorker.register(swPath, { scope: "/" });
        await navigator.serviceWorker.ready;
      } catch (e) {
        console.warn("[FCM] SW registration failed:", e);
      }
    }

    const app = getApp(appName);
    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey: VAPID_KEY,
      ...(registration ? { serviceWorkerRegistration: registration } : {})
    });

    if (!token) {
      console.warn("[FCM] No token returned");
      return null;
    }

    const tokenHash = (await sha256Hex(token)).substring(0, 32);
    const deviceId = getDeviceId();
    const tokenRef = doc(db, "users", uid, "fcm_tokens", tokenHash);

    try {
      await setDoc(tokenRef, {
        token,
        platform: "web",
        appType,
        deviceId,
        userAgent: navigator.userAgent.substring(0, 200),
        status: "active",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastSeenAt: serverTimestamp()
      }, { merge: true });
      console.log("[FCM] Token saved:", tokenHash);
    } catch (e) {
      console.warn("[FCM] Token save failed (rules pending):", e.code || e.message);
    }

    onMessage(messaging, (payload) => {
      const n = payload.notification || {};
      const d = payload.data || {};
      const targetUid = d.targetUid || "";
      if (targetUid && targetUid !== uid) return;

      window.dispatchEvent(new CustomEvent("blink:fcm-message", {
        detail: {
          title: n.title || d.title || "Blink",
          body: n.body || d.body || "",
          data: d
        }
      }));
    });

    return { token, permission };
  } catch (err) {
    console.error("[FCM] init error:", err);
    return null;
  }
}

export async function clearFCMAuth() {
  await storeUid(null);
}

export function getFCMStatus() {
  if (!("Notification" in window)) return "unavailable";
  return Notification.permission;
}