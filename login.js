
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

import { auth, db } from "./firebase.js";

import {
  GoogleAuthProvider,
  signInWithPopup,
  RecaptchaVerifier,
  signInWithPhoneNumber
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";

// =====================================
// BLINK LOGIN
// =====================================

const googleBtn = document.getElementById("googleLogin");
const phoneBtn = document.getElementById("phoneLogin");
const phoneForm = document.getElementById("phoneForm");
const sendCodeBtn = document.getElementById("sendCodeBtn");
const phoneInput = document.getElementById("phoneInput");

const provider = new GoogleAuthProvider();

let googleLoading = false;
let phoneLoading = false;

// =====================================
// ERROR HANDLING
// =====================================

function showError(error) {
  console.error("Authentication error:", error);

  const message =
    error?.message ||
    "An unexpected error occurred.";

  alert(message);
}

// =====================================
// ACCOUNT ROLE
// =====================================

function getAccountType(userData) {
  const role = String(userData.role || "")
    .trim()
    .toLowerCase();

  // Admin
  if (role === "admin") {
    return "admin";
  }

  // Driver
  if (role === "driver" || userData.driverDocId) {
    return "driver";
  }

  // Partner / Restaurant account
  if (
    role === "partner" ||
    userData.partnerId ||
    userData.restaurantId
  ) {
    return "partner";
  }

  // Customer
  if (!role || role === "customer") {
    return "customer";
  }

  return "unknown";
}

// =====================================
// REDIRECT BY ACCOUNT TYPE
// =====================================

function redirectByAccountType(accountType) {
  switch (accountType) {
    case "partner":
      window.location.replace("partner.html");
      break;

    case "driver":
      window.location.replace("driver.html");
      break;

    case "admin":
      window.location.replace("admin.html");
      break;

    case "customer":
      window.location.replace("index.html");
      break;

    default:
      throw new Error(
        "نوع الحساب غير معروف. يرجى التواصل مع الدعم."
      );
  }
}

// =====================================
// SAVE / CHECK USER PROFILE
// =====================================

async function saveUserProfile(user, extraData = {}) {
  const userRef = doc(db, "users", user.uid);
  const userSnap = await getDoc(userRef);

  // -----------------------------------
  // EXISTING ACCOUNT
  // -----------------------------------

  if (userSnap.exists()) {
    const userData = userSnap.data();

    const accountType = getAccountType(userData);

    // Never overwrite account role or protected data
    if (accountType !== "customer") {
      return accountType;
    }

    // Update only customer profile fields
    const profileUpdates = {
      name: user.displayName || userData.name || "",
      fullName:
        user.displayName ||
        userData.fullName ||
        userData.name ||
        "",
      phone:
        extraData.phone ||
        user.phoneNumber ||
        userData.phone ||
        "",
      updatedAt: serverTimestamp()
    };

    // Use avatar field used by the customer profile
    if (user.photoURL) {
      profileUpdates.avatar = user.photoURL;
    }

    await setDoc(
      userRef,
      profileUpdates,
      { merge: true }
    );

    return "customer";
  }

  // -----------------------------------
  // NEW ACCOUNT = CUSTOMER ONLY
  // -----------------------------------

  await setDoc(userRef, {
    uid: user.uid,

    name: user.displayName || "",
    fullName: user.displayName || "",

    email: user.email || "",
    phone:
      extraData.phone ||
      user.phoneNumber ||
      "",

    avatar: user.photoURL || "",

    role: "customer",

    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  return "customer";
}


async function verifyBlinkBackend(user) {
  const idToken = await user.getIdToken(true);

  const response = await fetch(
    "https://blink-backend.hatimlasfar812.workers.dev/api/auth/verify",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        idToken: idToken
      })
    }
  );

  const data = await response.json();

  if (!response.ok || !data.authenticated) {
    throw new Error(
      data.error || "Cloudflare authentication failed"
    );
  }

  
  const firestoreResponse = await fetch(
    "https://blink-backend.hatimlasfar812.workers.dev/api/firestore/test-user",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ idToken })
    }
  );

  const firestoreData = await firestoreResponse.json();

  if (!firestoreResponse.ok || !firestoreData.firestoreConnected) {
    throw new Error(
      firestoreData.error || "Firestore connection failed"
    );
  }

  console.log("Firebase Authentication:", data);
  console.log("Firestore test:", firestoreData);

  alert(
    firestoreData.documentExists
      ? "SUCCESS: Firebase Authentication and Firestore are connected!"
      : "Firestore connected, but user document was not found."
  );

  return data;


  return data;
}

// =====================================
// GOOGLE LOGIN
// =====================================

if (googleBtn) {
  googleBtn.addEventListener("click", async () => {
    if (googleLoading) return;

    googleLoading = true;
    googleBtn.disabled = true;

    try {
      const result = await signInWithPopup(
        auth,
        provider
      );

      const user = result.user;

      if (!user) {
        throw new Error(
          "Google authentication failed."
        );
      }
  
      const backendResult = await verifyBlinkBackend(user);

      alert(
        backendResult.authenticated
          ? "Blink Backend: Firebase authentication successful"
          : "Blink Backend authentication failed"
      );

      const accountType =
        await saveUserProfile(user);

      redirectByAccountType(accountType);

    } catch (error) {
      showError(error);
    } finally {
      googleLoading = false;

      if (googleBtn) {
        googleBtn.disabled = false;
      }
    }
  });
}

// =====================================
// PHONE LOGIN - SHOW FORM
// =====================================

if (phoneBtn && phoneForm) {
  phoneBtn.addEventListener("click", () => {
    phoneBtn.style.display = "none";
    phoneForm.style.display = "block";
  });
}

// =====================================
// PHONE LOGIN - SEND CODE
// =====================================

if (sendCodeBtn) {
  sendCodeBtn.addEventListener("click", async () => {
    if (phoneLoading) return;

    const phone = phoneInput?.value.trim();

    if (!phone) {
      alert("Enter your phone number");
      return;
    }

    phoneLoading = true;
    sendCodeBtn.disabled = true;

    try {
      if (!window.recaptchaVerifier) {
        window.recaptchaVerifier =
          new RecaptchaVerifier(
            auth,
            "recaptcha-container",
            {
              size: "invisible"
            }
          );

        await window.recaptchaVerifier.render();
      }

      const confirmationResult =
        await signInWithPhoneNumber(
          auth,
          phone,
          window.recaptchaVerifier
        );

      const code = prompt(
        "Enter verification code"
      );

      if (!code || !code.trim()) {
        return;
      }

      const result =
        await confirmationResult.confirm(
          code.trim()
        );

      const user = result.user;

      const accountType =
        await saveUserProfile(user, {
          phone: user.phoneNumber || phone
        });

      redirectByAccountType(accountType);

    } catch (error) {
      showError(error);

      if (window.recaptchaVerifier) {
        try {
          window.recaptchaVerifier.clear();
        } catch (recaptchaError) {
          console.warn(
            "Recaptcha cleanup error:",
            recaptchaError
          );
        }

        window.recaptchaVerifier = null;
      }
    } finally {
      phoneLoading = false;

      if (sendCodeBtn) {
        sendCodeBtn.disabled = false;
      }
    }
  });
}

console.log(
  "Blink Login initialized successfully."
);
alert("BLINK LOGIN FILE UPDATED");
