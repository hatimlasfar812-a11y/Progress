
import { auth, db } from "./firebase.js";

import {
  collection,
  getDocs,
  doc,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";

/* =====================================================
   BLINK SHOPS — MAIN LOGIC
===================================================== */

function showFatalError(msg) {
  const grid = document.getElementById("shopsGridContainer");

  if (!grid) return;

  grid.innerHTML = `
    <div class="state-box error">
      <i class="fa-solid fa-triangle-exclamation"></i>
      <p class="state-title">حدث خطأ أثناء التحميل</p>
      <p dir="ltr">${esc(msg)}</p>
      <button class="retry-btn" onclick="location.reload()">
        إعادة المحاولة
      </button>
    </div>
  `;
}

const state = {
  allStores: [],
  currentStoreProducts: [],
  category: "all",
  search: "",
  sort: "default",
  onlyFeatured: false,
  onlyRated: false,
  storesUnsubscribe: null
};

/* =====================================================
   CATEGORY ALIASES
===================================================== */

const CATEGORY_ALIASES = {
  fashion: ["fashion", "أزياء", "ملابس"],
  electronics: ["electronics", "إلكترونيات", "تقنية"],
  perfume: ["perfume", "عطور", "عطر"],
  accessories: ["accessories", "إكسسوارات"],
  home: ["home", "منزل", "ديكور"],
  sports: ["sports", "رياضة"],
  gifts: ["gifts", "هدايا"],
  other: ["other", "أخرى"]
};

/* =====================================================
   START
===================================================== */

async function boot() {
  initDrawerAndNav();
  renderLocationBar();

  try {
    initUserProfileListener();
  } catch (e) {
    console.error("Profile initialization:", e);
  }

  injectToastContainer();

  const urlParams = new URLSearchParams(window.location.search);
  const storeId = urlParams.get("id");

  if (storeId) {
    showDetailsView();
    await loadSingleStoreDetails(storeId);
  } else {
    showListView();

    initStoresRealtimeListener();
    setupCategoryFilters();
    setupSearchInput();
    setupFilterButton();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

/* =====================================================
   DRAWER & NAVIGATION
===================================================== */

function initDrawerAndNav() {
  const menuToggleBtn = document.getElementById("menuToggleBtn");
  const sideDrawer = document.getElementById("sideDrawer");
  const drawerOverlay = document.getElementById("drawerOverlay");
  const closeDrawerBtn = document.getElementById("closeDrawerBtn");

  if (menuToggleBtn && sideDrawer && drawerOverlay) {

    menuToggleBtn.addEventListener("click", () => {
      sideDrawer.classList.add("open");
      drawerOverlay.classList.remove("hidden");
      document.body.style.overflow = "hidden";
    });

    const close = () => {
      sideDrawer.classList.remove("open");
      drawerOverlay.classList.add("hidden");
      document.body.style.overflow = "";
    };

    closeDrawerBtn?.addEventListener("click", close);
    drawerOverlay.addEventListener("click", close);

    document.addEventListener("keydown", e => {
      if (e.key === "Escape") close();
    });
  }

  /* Cart badge */

  const updateCart = () => {
    const badge = document.getElementById("cartBadgeCount");

    if (!badge) return;

    try {
      const cart = JSON.parse(localStorage.getItem("cart")) || [];

      const count = cart.reduce(
        (sum, item) => sum + (Number(item.quantity) || 1),
        0
      );

      badge.textContent = count > 99 ? "99+" : String(count);
      badge.style.display = count > 0 ? "flex" : "none";

    } catch (e) {
      console.error("Cart badge error:", e);
    }
  };

  updateCart();

  window.addEventListener("cart:changed", updateCart);
  window.addEventListener("storage", updateCart);
}

/* =====================================================
   LOCATION
===================================================== */

function renderLocationBar() {
  const el = document.getElementById("locationText");

  if (!el) return;

  el.textContent =
    localStorage.getItem("selectedAddress") || "اختر عنوانك...";
}

/* =====================================================
   USER PROFILE
===================================================== */

function initUserProfileListener() {
  const profileImgEl = document.getElementById("userProfileImg");

  if (!profileImgEl || !auth) return;

  onAuthStateChanged(auth, user => {

    if (user) {
      profileImgEl.src = user.photoURL ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(user.email || "U")}&background=059669&color=fff`;
    } else {
      profileImgEl.src =
        "https://cdn-icons-png.flaticon.com/512/1144/1144760.png";
    }

  });
}

/* =====================================================
   TOAST
===================================================== */

function injectToastContainer() {
  if (!document.getElementById("toast-container")) {
    const c = document.createElement("div");
    c.id = "toast-container";
    document.body.appendChild(c);
  }
}

/* =====================================================
   VIEW MANAGEMENT
===================================================== */

function showListView() {
  document.getElementById("shopsListView")
    ?.classList.remove("hidden-view");

  document.getElementById("storeDetailsView")
    ?.classList.add("hidden-view");
}

function showDetailsView() {
  document.getElementById("shopsListView")
    ?.classList.add("hidden-view");

  document.getElementById("storeDetailsView")
    ?.classList.remove("hidden-view");
}

/* =====================================================
   REALTIME STORES
===================================================== */

function initStoresRealtimeListener() {
  const gridContainer =
    document.getElementById("shopsGridContainer");

  if (!gridContainer) return;

  if (state.storesUnsubscribe) {
    state.storesUnsubscribe();
  }

  renderSkeletonGrid(gridContainer);

  state.storesUnsubscribe = onSnapshot(
    collection(db, "stores"),

    snapshot => {

      state.allStores = snapshot.docs.map(docSnap => ({
        id: docSnap.id,
        ...docSnap.data()
      }));

      renderShops();
    },

    error => {
      console.error("Blink Firebase error:", error);

      showFatalError(
        `فشل الاتصال بقاعدة البيانات: ${error.message}`
      );
    }
  );
}

/* =====================================================
   CATEGORY FILTERING
===================================================== */

function normalizeCategory(raw) {
  return String(raw || "").toLowerCase().trim();
}

function matchesCategory(val, filter) {
  if (filter === "all") return true;

  const aliases = CATEGORY_ALIASES[filter] || [filter];

  return aliases.some(
    a => normalizeCategory(a) === normalizeCategory(val)
  );
}

/* =====================================================
   APPLY FILTERS
===================================================== */

function applyFilters() {

  let list = [...state.allStores];

  // Only shops section, not parapharmacy
  list = list.filter(
    s => s.section === "shops" || !s.section
  );

  // Category
  if (state.category !== "all") {
    list = list.filter(s =>
      matchesCategory(
        s.categoryType || s.category,
        state.category
      )
    );
  }

  // Search
  const q = state.search.toLowerCase().trim();

  if (q) {
    list = list.filter(s =>
      String(s.name || "").toLowerCase().includes(q) ||
      String(s.categoryType || s.category || "")
        .toLowerCase().includes(q)
    );
  }

  // Featured stores
  if (state.onlyFeatured) {
    list = list.filter(
      s => s.isFeatured === true || s.todayOffer === true
    );
  }

  return list;
}

/* =====================================================
   ESCAPE HTML
===================================================== */

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/* =====================================================
   RENDER SHOPS
===================================================== */

function renderShops() {

  const grid = document.getElementById("shopsGridContainer");

  if (!grid) return;

  const list = applyFilters();

  grid.setAttribute("aria-busy", "false");

  if (!list.length) {

    grid.innerHTML = `
      <div class="state-box">

        <i class="fa-solid fa-store-slash"></i>

        <p class="state-title">
          لا توجد نتائج مطابقة
        </p>

        <p>
          جرّب البحث عن متجر آخر أو تغيير التصنيف.
        </p>

      </div>
    `;

    return;
  }

  grid.innerHTML = list.map(store => {

    const name =
      String(store.name || "").trim() || "متجر بدون اسم";

    const catName =
      String(store.categoryType || store.category || "").trim();

    const img =
      String(store.image || "").trim();

    return `

      <a
        href="shops.html?id=${encodeURIComponent(store.id)}"
        class="shop-card"
      >

        <div class="shop-img-box">

          ${
            img
              ? `
                <img
                  src="${esc(img)}"
                  alt="${esc(name)}"
                  loading="lazy"
                  onerror="this.style.display='none'"
                >
              `
              : ""
          }

          ${
            catName
              ? `
                <span class="category-tag">
                  <i class="fa-solid fa-tag"></i>
                  ${esc(catName)}
                </span>
              `
              : ""
          }

          ${
            store.isFeatured === true
              ? `
                <span class="featured-badge">
                  <i class="fa-solid fa-star"></i>
                  مميز
                </span>
              `
              : ""
          }

        </div>

        <div class="shop-info">

          <div class="shop-title-row">
            <h4>${esc(name)}</h4>
          </div>

        </div>

      </a>

    `;

  }).join("");
}

/* =====================================================
   SKELETON LOADING
===================================================== */

function renderSkeletonGrid(container) {

  container.innerHTML = Array.from({ length: 4 }).map(() => `

    <div class="skeleton-card">

      <div class="skeleton-img"></div>

      <div class="skeleton-info">

        <div class="skeleton-line w-70"></div>

        <div class="skeleton-line w-40"></div>

      </div>

    </div>

  `).join("");
}

/* =====================================================
   CATEGORY BUTTONS
===================================================== */

function setupCategoryFilters() {

  document.querySelectorAll(".cat-pill").forEach(btn => {

    btn.addEventListener("click", () => {

      document.querySelectorAll(".cat-pill").forEach(b => {
        b.classList.remove("active");
      });

      btn.classList.add("active");

      state.category = btn.dataset.category || "all";

      renderShops();

    });

  });
}

/* =====================================================
   SEARCH
===================================================== */

function setupSearchInput() {

  const input =
    document.getElementById("shopSearchInput");

  const clearBtn =
    document.getElementById("clearSearchBtn");

  if (!input) return;

  let timer;

  input.addEventListener("input", e => {

    state.search = e.target.value;

    if (clearBtn) {
      clearBtn.classList.toggle(
        "hidden",
        !e.target.value
      );
    }

    clearTimeout(timer);

    timer = setTimeout(renderShops, 180);

  });

  if (clearBtn) {

    clearBtn.addEventListener("click", () => {

      input.value = "";
      state.search = "";

      clearBtn.classList.add("hidden");

      renderShops();

      input.focus();

    });

  }
}

/* =====================================================
   FILTER MODAL
===================================================== */

function setupFilterButton() {

  const openBtn =
    document.getElementById("openFilterBtn");

  const modal =
    document.getElementById("filterModal");

  if (!openBtn || !modal) return;

  openBtn.addEventListener("click", () => {

    modal.classList.remove("hidden");

    const body =
      document.getElementById("filterModalBody");

    if (!body) return;

    body.innerHTML = `

      <div
        class="filter-option-row ${state.onlyFeatured ? "selected" : ""}"
        id="toggleFeatured"
        role="button"
        tabindex="0"
      >

        <span>المتاجر المميزة فقط</span>

        <i class="fa-solid fa-check check"></i>

      </div>

      <button
        class="retry-btn"
        id="applyBtn"
      >
        تطبيق الفلاتر
      </button>

    `;

    const toggle =
      document.getElementById("toggleFeatured");

    const changeFeatured = () => {

      state.onlyFeatured = !state.onlyFeatured;

      toggle.classList.toggle(
        "selected",
        state.onlyFeatured
      );

    };

    toggle.addEventListener("click", changeFeatured);

    toggle.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        changeFeatured();
      }
    });

    document.getElementById("applyBtn")
      .addEventListener("click", () => {

        renderShops();

        modal.classList.add("hidden");

      });

  });

  document.getElementById("closeFilterModal")
    ?.addEventListener("click", () => {
      modal.classList.add("hidden");
    });

  modal.addEventListener("click", e => {
    if (e.target === modal) {
      modal.classList.add("hidden");
    }
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      modal.classList.add("hidden");
    }
  });
}

/* =====================================================
   STORE DETAILS
===================================================== */

async function loadSingleStoreDetails(storeId) {

  const hero =
    document.getElementById("storeHeroContainer");

  const grid =
    document.getElementById("storeProductsGrid");

  if (!hero || !grid) return;

  try {

    const {
      getDoc
    } = await import(
      "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js"
    );

    const storeSnap = await getDoc(
      doc(db, "stores", storeId)
    );

    if (!storeSnap.exists()) {

      hero.innerHTML = `
        <div class="state-box error">
          <i class="fa-solid fa-store-slash"></i>
          <p class="state-title">المتجر غير موجود</p>
        </div>
      `;

      grid.innerHTML = "";

      return;
    }

    const store = storeSnap.data();

    const storeImage = String(store.image || "").trim();

    hero.innerHTML = `

      ${
        storeImage
          ? `
            <img
              src="${esc(storeImage)}"
              alt="${esc(store.name || "متجر")}"
            >
          `
          : ""
      }

      <div class="store-hero-body">

        <h2>${esc(store.name || "متجر")}</h2>

      </div>

    `;

    grid.innerHTML = `
      <div class="loading-box">
        <i class="fa-solid fa-circle-notch spinner-icon"></i>
        <p>جاري جلب المنتجات...</p>
      </div>
    `;

    const productsSnap = await getDocs(
      collection(db, "stores", storeId, "products")
    );

    if (productsSnap.empty) {

      grid.innerHTML = `
        <div class="state-box">
          <i class="fa-solid fa-box-open"></i>
          <p class="state-title">لا توجد منتجات حالياً</p>
        </div>
      `;

      return;
    }

    grid.innerHTML = productsSnap.docs.map(d => {

      const p = d.data();

      return `

        <div class="shop-card">

          ${
            p.image
              ? `
                <img
                  src="${esc(p.image)}"
                  alt="${esc(p.name || "منتج")}"
                  loading="lazy"
                >
              `
              : ""
          }

          <h4>${esc(p.name || "منتج")}</h4>

          <p>
            ${Number(p.price || 0).toFixed(2)} د.م
          </p>

        </div>

      `;

    }).join("");

  } catch (err) {

    console.error("Store details error:", err);

    hero.innerHTML = `
      <div class="state-box error">
        <i class="fa-solid fa-triangle-exclamation"></i>
        <p class="state-title">تعذر تحميل المتجر</p>
        <p>${esc(err.message)}</p>
      </div>
    `;

    grid.innerHTML = "";

  }
}
