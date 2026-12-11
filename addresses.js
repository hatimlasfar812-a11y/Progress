import { auth, db } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";
import {
  collection, addDoc, deleteDoc, doc, query, updateDoc, onSnapshot, serverTimestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

/* ===== ICONS ===== */
function refreshIcons() {
  if (window.lucide?.createIcons) {
    try { window.lucide.createIcons(); } catch (e) {}
  }
}

/* ===== STATE ===== */
let currentUser = null;
let addresses = [];
let unsubscribeAddresses = null;
let mapContainerInstance = null;
let mapInstance = null; // For modal
let mapMarker = null;   // For modal
let currentLat = 34.6814;
let currentLng = -1.9086;
let selectedType = "home";
let editingId = null;
let pendingDeleteCallback = null;

const OUJDA_CENTER = [34.6814, -1.9086];

/* ===== DOM ===== */
const list = document.getElementById("addressesList");
const addBtn = document.getElementById("addAddressBtn");
const modal = document.getElementById("addressModal");
const modalTitle = document.getElementById("modalTitle");
const addressInput = document.getElementById("addressInput");
const detailsInput = document.getElementById("detailsInput");
const phoneInput = document.getElementById("phoneInput");
const defaultToggle = document.getElementById("defaultToggle");
const saveBtn = document.getElementById("saveAddressBtn");
const gpsBtn = document.getElementById("gpsBtn");

/* ===== TOAST ===== */
function showToast(msg, type = "success", icon = "check") {
  let cont = document.getElementById("toastContainer");
  if (!cont) {
    cont = document.createElement("div");
    cont.id = "toastContainer";
    cont.className = "toast-container";
    document.body.appendChild(cont);
  }
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.innerHTML = `<i data-lucide="${icon}"></i><span>${msg}</span>`;
  cont.appendChild(toast);
  refreshIcons();
  setTimeout(() => { toast.style.opacity = "0"; setTimeout(() => toast.remove(), 300); }, 3000);
}

/* ===== MAP INIT ===== */
function initMainMap() {
  const container = document.getElementById("mapContainer");
  if (!container || mapContainerInstance || typeof L === "undefined") return;

  mapContainerInstance = L.map("mapContainer", {
    center: OUJDA_CENTER,
    zoom: 15,
    zoomControl: false,
    attributionControl: false
  });

  L.tileLayer("https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(mapContainerInstance);

  // Update coords when map is dragged
  mapContainerInstance.on("moveend", () => {
    const center = mapContainerInstance.getCenter();
    currentLat = center.lat;
    currentLng = center.lng;
  });
}

/* ===== AUTH ===== */
onAuthStateChanged(auth, (user) => {
  if (!user) { location.href = "login.html"; return; }
  currentUser = user;
  listenAddresses();
});

/* ===== LOAD ===== */
function listenAddresses() {
  if (unsubscribeAddresses) unsubscribeAddresses();
  const q = query(collection(db, "users", currentUser.uid, "addresses"));
  unsubscribeAddresses = onSnapshot(q, (snapshot) => {
    addresses = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    addresses.sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0));
    renderAddresses();
  });
}

/* ===== RENDER ===== */
function typeLabel(type) { return { home: "المنزل", work: "العمل", other: "آخر" }[type] || "عنوان"; }
function typeIcon(type) { return { home: "home", work: "briefcase", other: "map-pin" }[type] || "map-pin"; }
function escapeHtml(s) { return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

function renderAddresses() {
  if (!addresses.length) {
    list.innerHTML = `<p style="text-align:center;font-size:13px;color:#6B7280;margin:10px 0;">لا توجد عناوين محفوظة</p>`;
    return;
  }

  list.innerHTML = addresses.map((a) => `
    <div class="address-item-sheet" onclick="selectAddress('${a.id}')">
      <div class="item-icon"><i data-lucide="${typeIcon(a.type)}"></i></div>
      <div class="item-text">
        <strong>${escapeHtml(a.title || typeLabel(a.type))}</strong>
        <span>${escapeHtml(a.address)}</span>
      </div>
      <button class="edit-btn" onclick="event.stopPropagation(); editAddress('${a.id}')">
        <i data-lucide="pencil"></i>
      </button>
    </div>
  `).join("");
  refreshIcons();
}

/* ===== SELECT & SAVE TO LOCALSTORAGE ===== */
window.selectAddress = function(id) {
  const addr = addresses.find(a => a.id === id);
  if (!addr) return;
  localStorage.setItem("selectedAddress", addr.address);
  if (addr.lat && addr.lng) {
    localStorage.setItem("latitude", String(addr.lat));
    localStorage.setItem("longitude", String(addr.lng));
  }
  window.location.href = "index.html"; // Return to home
};

/* ===== CURRENT LOCATION (GPS) ===== */
window.useCurrentLocation = function() {
  if (!navigator.geolocation) return showToast("متصفحك لا يدعم تحديد الموقع", "error");
  
  showToast("جاري تحديد موقعك...", "info", "loader");
  document.getElementById("currentAddressText").textContent = "جاري تحديد الموقع...";

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = pos.coords.latitude, lng = pos.coords.longitude;
      if (mapContainerInstance) mapContainerInstance.setView([lat, lng], 16);
      
      fetch(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&accept-language=ar`)
        .then(res => res.json())
        .then(data => {
            const addressName = data.display_name ? data.display_name.split(",").slice(0, 3).join(",") : "موقعي الحالي";
            document.getElementById("currentAddressText").textContent = addressName;
            localStorage.setItem("selectedAddress", addressName);
            localStorage.setItem("latitude", String(lat));
            localStorage.setItem("longitude", String(lng));
            showToast("تم تحديد موقعك", "success", "check-circle");
            setTimeout(() => window.location.href = "index.html", 1000);
        })
        .catch(() => {
            localStorage.setItem("selectedAddress", "موقعي الحالي");
            document.getElementById("currentAddressText").textContent = "موقعي الحالي";
            setTimeout(() => window.location.href = "index.html", 1000);
        });
    },
    (err) => {
      document.getElementById("currentAddressText").textContent = "تعذر تحديد الموقع";
      showToast("فشل تحديد الموقع. تأكد من الصلاحيات.", "error");
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
};

/* ===== MODAL LOGIC (ADD/EDIT) ===== */
window.closeAddressModal = function () {
  document.getElementById("addressModal").classList.add("hidden");
  editingId = null;
};

addBtn?.addEventListener("click", () => {
  editingId = null;
  modalTitle.textContent = "إضافة عنوان جديد";
  addressInput.value = ""; detailsInput.value = ""; phoneInput.value = "";
  document.getElementById("addressModal").classList.remove("hidden");
  
  // Init modal map
  setTimeout(() => {
    if (!mapInstance) {
      mapInstance = L.map("mapPicker", { center: OUJDA_CENTER, zoom: 15 });
      L.tileLayer("https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png").addTo(mapInstance);
      mapMarker = L.marker(OUJDA_CENTER, { draggable: true }).addTo(mapInstance);
      mapMarker.on("dragend", () => {
        const p = mapMarker.getLatLng(); currentLat = p.lat; currentLng = p.lng;
      });
    }
    mapInstance.invalidateSize();
  }, 300);
});

window.editAddress = function(id) {
  const addr = addresses.find(a => a.id === id);
  if (!addr) return;
  editingId = id;
  modalTitle.textContent = "تعديل العنوان";
  addressInput.value = addr.address || ""; detailsInput.value = addr.details || ""; phoneInput.value = addr.phone || "";
  currentLat = addr.lat || OUJDA_CENTER[0]; currentLng = addr.lng || OUJDA_CENTER[1];
  document.getElementById("addressModal").classList.remove("hidden");

  setTimeout(() => {
    if (mapInstance) {
      mapInstance.setView([currentLat, currentLng], 15);
      mapMarker.setLatLng([currentLat, currentLng]);
      mapInstance.invalidateSize();
    }
  }, 300);
};

/* ===== SAVE ===== */
saveBtn?.addEventListener("click", async () => {
  const address = addressInput.value.trim();
  if (!address) return showToast("أدخل العنوان", "error");
  
  const data = {
    title: typeLabel(selectedType), address,
    details: detailsInput.value.trim(), phone: phoneInput.value.trim(),
    type: selectedType, lat: currentLat, lng: currentLng,
    isDefault: defaultToggle.checked, updatedAt: serverTimestamp()
  };

  try {
    if (editingId) {
      await updateDoc(doc(db, "users", currentUser.uid, "addresses", editingId), data);
    } else {
      data.createdAt = serverTimestamp();
      await addDoc(collection(db, "users", currentUser.uid, "addresses"), data);
    }
    if (data.isDefault) {
      localStorage.setItem("selectedAddress", address);
      localStorage.setItem("latitude", String(currentLat));
      localStorage.setItem("longitude", String(currentLng));
    }
    closeAddressModal();
    showToast("تم الحفظ بنجاح");
  } catch (err) {
    showToast("فشل الحفظ", "error");
  }
});

/* ===== BOOT ===== */
document.addEventListener("DOMContentLoaded", () => {
  refreshIcons();
  initMainMap();
  setTimeout(refreshIcons, 300);
});
