
rules_version = '2';

service cloud.firestore {
  match /databases/{database}/documents {

    // =========================================
    // AUTH & USER HELPERS
    // =========================================

    function signedIn() {
      return request.auth != null;
    }

    function userPath(uid) {
      return /databases/$(database)/documents/users/$(uid);
    }

    function userExists(uid) {
      return exists(userPath(uid));
    }

    function userData(uid) {
      return get(userPath(uid)).data;
    }

    function isAdmin() {
      return signedIn()
        && userExists(request.auth.uid)
        && userData(request.auth.uid).role == "admin";
    }

    function isStaff() {
      return signedIn()
        && userExists(request.auth.uid)
        && userData(request.auth.uid).role == "staff";
    }

    function isDriver() {
      return signedIn()
        && userExists(request.auth.uid)
        && userData(request.auth.uid).role == "driver"
        && userData(request.auth.uid).driverDocId is string;
    }

    // =========================================
    // PARTNER HELPERS
    // =========================================

    function isPartner() {
      return signedIn()
        && userExists(request.auth.uid)
        && userData(request.auth.uid).role == "partner"
        && userData(request.auth.uid).restaurantId is string;
    }

    function myRestaurantId() {
      return userData(request.auth.uid).restaurantId;
    }

    function partnerRestaurantUpdate(restaurantId) {
      return isPartner()
        && myRestaurantId() == restaurantId
        && request.resource.data.diff(resource.data)
          .affectedKeys()
          .hasOnly([
            "isOpen",
            "tempClosedUntil",
            "emergencyClosed",
            "workingHours",
            "defaultPrepTime",
            "updatedAt"
          ]);
    }

    function partnerProductToggle(restaurantId) {
      return isPartner()
        && myRestaurantId() == restaurantId
        && request.resource.data.diff(resource.data)
          .affectedKeys()
          .hasOnly([
            "available",
            "updatedAt"
          ])
        && request.resource.data.available is bool;
    }

   function partnerOrderAction() {
  let resData = resource.data;
  let reqData = request.resource.data;
  let changed = reqData.diff(resData).affectedKeys();
  
  let isAuth = isPartner() &&
    ("restaurantId" in resData) &&
    resData.restaurantId == myRestaurantId();
  
  // 1. Accept order
  let isAccept =
    resData.confirmationStatus == "pending" &&
    reqData.confirmationStatus == "confirmed" &&
    reqData.status == "confirmed" &&
    reqData.confirmedByUid == request.auth.uid &&
    reqData.preparationTime is number &&
    reqData.preparationTime >= 1 &&
    reqData.preparationTime <= 240 &&
    changed.hasOnly([
      "confirmationStatus", "status", "confirmedAt", "confirmedByUid",
      "confirmedByName", "preparationTime", "estimatedReadyAt", "updatedAt"
    ]);
  
  // 2. Reject order
  let isReject =
    resData.confirmationStatus == "pending" &&
    reqData.confirmationStatus == "rejected" &&
    reqData.status == "cancelled" &&
    changed.hasOnly([
      "confirmationStatus", "status", "rejectedAt",
      "rejectionReason", "rejectionNotes", "updatedAt"
    ]);
  
  // 3. Mark order ready
  let isReady =
    resData.confirmationStatus == "confirmed" &&
    (resData.status == "confirmed" || resData.status == "preparing") &&
    reqData.status == "ready" &&
    changed.hasOnly(["status", "readyAt", "updatedAt"]);
  
  // 4. Notify admin about late driver
  let isAlert =
    ("driverId" in resData) && resData.driverId is string &&
    reqData.restaurantAlert == "driver_late" &&
    changed.hasOnly([
      "restaurantAlert", "restaurantAlertAt", "restaurantAlertBy", "updatedAt"
    ]);
  
  // 5. 🆕 Dispatch offer (البحث عن سائق)
  let isDispatch =
    (resData.status == "confirmed" || resData.status == "ready" || resData.status == "searching_driver") &&
    reqData.status == "searching_driver" &&
    changed.hasOnly(["status", "offeredTo", "offerExpiresAt", "lastOfferResult", "updatedAt"]);
  
  // 6. 🆕 Clear offer (إذا رفض السائق أو انتهى الوقت)
  let isClearOffer =
    resData.status == "searching_driver" &&
    reqData.status == "searching_driver" &&
    reqData.offeredTo == null &&
    changed.hasOnly(["offeredTo", "offerExpiresAt", "lastOfferResult", "updatedAt"]);
  
  return isAuth && (isAccept || isReject || isReady || isAlert || isDispatch || isClearOffer);
}

    // =========================================
    // DRIVER HELPERS
    // =========================================

    function myDriverId() {
      return userData(request.auth.uid).driverDocId;
    }

    function driverPath(driverId) {
      return /databases/$(database)/documents/drivers/$(driverId);
    }

    function driverData(driverId) {
      return get(driverPath(driverId)).data;
    }

    function driverNotBlocked(driverId) {
      let data = driverData(driverId);

      let status = "adminStatus" in data
        ? data.adminStatus
        : "active";

      let until = "suspendedUntil" in data
        ? data.suspendedUntil
        : null;

      return status == "active"
        || status == "warned"
        || status == "pending_verification"
        || (
          status == "suspended_temp"
          && until is timestamp
          && until < request.time
        );
    }

    function myActiveDriver() {
      return isDriver()
        && exists(driverPath(myDriverId()))
        && driverNotBlocked(myDriverId());
    }

    function orderPath(orderId) {
      return /databases/$(database)/documents/orders/$(orderId);
    }

    function validLiveOffer() {
      return resource.data.offerExpiresAt is timestamp
        && request.time <= resource.data.offerExpiresAt;
    }

    function offerExpiredOrMissing() {
      return !("offerExpiresAt" in resource.data)
        || resource.data.offerExpiresAt == null
        || (
          resource.data.offerExpiresAt is timestamp
          && request.time > resource.data.offerExpiresAt
        );
    }

    // =========================================
    // ORDER PRICING
    // =========================================

    function validOrderPricing() {
      let data = request.resource.data;

      let orderType = "orderType" in data
        ? data.orderType
        : "food";

      let isExt = orderType == "external";

      let subtotal = "subtotal" in data
        ? data.subtotal
        : 0;

      let deliveryFee = "deliveryFee" in data
        ? data.deliveryFee
        : 0;

      let serviceFee = "serviceFee" in data
        ? data.serviceFee
        : 0;

      let discount = "discount" in data
        ? data.discount
        : 0;

      let expectedTotal =
        subtotal + deliveryFee + serviceFee - discount;

      let extValid = isExt
        && data.total is number
        && data.total >= 0
        && (
          !("driverFee" in data)
          || (
            data.driverFee is number
            && data.driverFee >= 0
          )
        );

      let normalValid = !isExt
        && data.total is number
        && data.total >= 0
        && subtotal is number
        && subtotal >= 0
        && deliveryFee is number
        && deliveryFee >= 0
        && serviceFee is number
        && serviceFee >= 0
        && discount is number
        && discount >= 0
        && discount <= subtotal + deliveryFee + serviceFee
        && expectedTotal >= 0
        && data.total >= expectedTotal - 0.01
        && data.total <= expectedTotal + 0.01;

      return extValid || normalValid;
    }

    // =========================================
    // ORDER TYPE
    // =========================================

    function validOrderType() {
      let t = "orderType" in request.resource.data
        ? request.resource.data.orderType
        : "food";

      return t == "restaurant"
        || t == "food"
        || t == "store"
        || t == "grocery"
        || t == "pharmacy"
        || t == "package"
        || t == "external";
    }

    // =========================================
    // STAFF RESTAURANT CONFIRMATION
    // =========================================

    function staffRestaurantConfirmation() {
      let data = request.resource.data;
      let resData = resource.data;

      let currentConf = "restaurantConfirmation" in resData
        ? resData.restaurantConfirmation
        : "";

      let newConf = "restaurantConfirmation" in data
        ? data.restaurantConfirmation
        : "";

      let confBy = "confirmedByUid" in data
        ? data.confirmedByUid
        : "";

      let orderType = "orderType" in resData
        ? resData.orderType
        : "food";

      return isStaff()
        && orderType != "external"
        && currentConf == "pending"
        && (
          newConf == "confirmed"
          || newConf == "rejected"
        )
        && confBy == request.auth.uid
        && data.diff(resData).affectedKeys().hasOnly([
          "restaurantConfirmation",
          "confirmedByUid",
          "confirmedByName",
          "confirmedAt",
          "rejectionReason",
          "updatedAt"
        ]);
    }

    // =========================================
    // USERS
    // =========================================

    match /users/{uid} {

      allow read: if signedIn()
        && (
          request.auth.uid == uid
          || isAdmin()
          || isStaff()
      );

      // Customer creates their own account.
      // Privileged and financial fields are not accepted.
      allow create: if signedIn()
        && request.auth.uid == uid
        && (
          !("role" in request.resource.data)
          || request.resource.data.role == "customer"
        )
        && !request.resource.data.keys().hasAny([
          "adminStatus",
          "driverDocId",
          "restaurantId",
          "points",
          "balance",
          "wallet",
          "totalSpent",
          "ordersCount"
        ]);

      // Customer can only update profile-related fields.
      allow update: if isAdmin()
        || (
          signedIn()
          && request.auth.uid == uid
          && request.resource.data.diff(resource.data)
            .affectedKeys()
            .hasOnly([
              "name",
              "fullName",
              "phone",
              "avatar",
              "addresses",
              "defaultAddress",
              "selectedAddress",
              "latitude",
              "longitude",
              "fcmToken",
              "lastSeen",
              "language",
              "updatedAt"
            ])
        );

      allow delete: if isAdmin();
    }

    // =========================================
    // ORDERS
    // =========================================

    match /orders/{orderId} {

      allow read: if isAdmin()
        || isStaff()
        || (
          signedIn()
          && (
            resource.data.uid == request.auth.uid
            || resource.data.userId == request.auth.uid
          )
        )
        || (
          isPartner()
          && ("restaurantId" in resource.data)
          && resource.data.restaurantId == myRestaurantId()
        )
        || (
          isDriver()
          && (
            resource.data.offeredTo == myDriverId()
            || resource.data.driverId == myDriverId()
            || (
              exists(driverPath(myDriverId()))
              && driverData(myDriverId()).currentOrderId == orderId
            )
          )
        );

      allow create: if signedIn()
        && validOrderType()
        && validOrderPricing()
        && (
          isAdmin()
          || (
            (
              request.resource.data.uid == request.auth.uid
              || request.resource.data.userId == request.auth.uid
            )
            && (
              !("orderType" in request.resource.data)
              || request.resource.data.orderType != "external"
            )
            && !request.resource.data.keys().hasAny([
              "driverId",
              "offeredTo",
              "assignedAt",
              "offerExpiresAt",
              "deliveredAt",
              "driverLocation"
            ])
            && (
              !("status" in request.resource.data)
              || request.resource.data.status == "pending"
              || request.resource.data.status == "searching_driver"
            )
          )
        );

      allow update: if isAdmin()
        || (
          signedIn()
          && (
            resource.data.uid == request.auth.uid
            || resource.data.userId == request.auth.uid
          )
          && request.resource.data.diff(resource.data)
            .affectedKeys()
            .hasOnly([
              "review",
              "rating",
              "reviewedAt",
              "updatedAt"
            ])
          && resource.data.status in [
            "delivered",
            "completed"
          ]
        )
        || acceptedOffer(orderId)
        || rejectedOffer()
        || releasedExpiredOffer()
        || driverDeliveryProgress()
        || driverOrderLocationUpdate()
        || staffRestaurantConfirmation()
        || partnerOrderAction();

      allow delete: if isAdmin();

      // =========================================
      // DRIVER ACCEPT OFFER
      // =========================================

      function acceptedOffer(orderId) {
        return myActiveDriver()
          && resource.data.status == "searching_driver"
          && resource.data.offeredTo == myDriverId()
          && validLiveOffer()
          && request.resource.data.status == "assigned"
          && request.resource.data.driverId == myDriverId()
          && request.resource.data.offeredTo == null
          && request.resource.data.diff(resource.data)
            .affectedKeys()
            .hasOnly([
              "status",
              "driverId",
              "driverName",
              "offeredTo",
              "assignedAt",
              "offerExpiresAt",
              "updatedAt"
            ])
          && getAfter(driverPath(myDriverId())).data.currentOrderId == orderId;
      }

      // =========================================
      // DRIVER REJECT OFFER
      // =========================================

      function rejectedOffer() {
        return myActiveDriver()
          && resource.data.status == "searching_driver"
          && resource.data.offeredTo == myDriverId()
          && validLiveOffer()
          && request.resource.data.diff(resource.data)
            .affectedKeys()
            .hasOnly([
              "rejectedBy",
              "lastRejectReason",
              "lastRejectNotes",
              "updatedAt"
            ])
          && request.resource.data.rejectedBy is list;
      }

      // =========================================
      // RELEASE EXPIRED OFFER
      // =========================================

      function releasedExpiredOffer() {
        return myActiveDriver()
          && resource.data.status == "searching_driver"
          && resource.data.offeredTo == myDriverId()
          && offerExpiredOrMissing()
          && request.resource.data.lastOfferResult == "expired"
          && request.resource.data.diff(resource.data)
            .affectedKeys()
            .hasOnly([
              "offeredTo",
              "offerExpiresAt",
              "lastOfferResult",
              "updatedAt"
            ])
          && request.resource.data.offeredTo == null;
      }

      // =========================================
      // DRIVER DELIVERY PROGRESS
      // =========================================

      function driverDeliveryProgress() {
        return myActiveDriver()
          && resource.data.driverId == myDriverId()
          && (
            (
              resource.data.status == "assigned"
              && request.resource.data.status == "picked_up"
            )
            || (
              resource.data.status == "picked_up"
              && request.resource.data.status == "on_the_way"
            )
            || (
              resource.data.status == "on_the_way"
              && request.resource.data.status == "delivered"
            )
          )
          && request.resource.data.diff(resource.data)
            .affectedKeys()
            .hasOnly([
              "status",
              "pickedUpAt",
              "onTheWayAt",
              "deliveredAt",
              "updatedAt"
            ]);
      }

      // =========================================
      // DRIVER LOCATION IN ORDER
      // =========================================

      function driverOrderLocationUpdate() {
        return myActiveDriver()
          && resource.data.driverId == myDriverId()
          && request.resource.data.diff(resource.data)
            .affectedKeys()
            .hasOnly([
              "driverLocation",
              "driverLocationUpdatedAt",
              "updatedAt"
            ]);
      }
    }

    // =========================================
    // DRIVERS
    // =========================================

    match /drivers/{driverId} {

      // Driver private data is not readable by all customers.
      allow read: if isAdmin()
        || isStaff()
        || (
          isDriver()
          && myDriverId() == driverId
        );

      allow create: if isAdmin();

      allow update: if isAdmin()
        || (
          isDriver()
          && myDriverId() == driverId
          && driverNotBlocked(driverId)
          && request.resource.data.diff(resource.data)
            .affectedKeys()
            .hasOnly([
              "status",
              "lastHeartbeat",
              "location",
              "locationUpdatedAt",
              "currentOrderId",
              "updatedAt",
              "name",
              "phone",
              "image",
              "onBreak"
            ])
          && request.resource.data.status in [
            "online",
            "offline",
            "online_busy"
          ]
          && (
            request.resource.data.currentOrderId == null
            || (
              request.resource.data.currentOrderId is string
              && (
                request.resource.data.currentOrderId
                  == resource.data.currentOrderId
                || (
                  exists(orderPath(
                    request.resource.data.currentOrderId
                  ))
                  && getAfter(orderPath(
                    request.resource.data.currentOrderId
                  )).data.driverId == driverId
                )
              )
            )
          )
        );

      allow delete: if isAdmin();
    }

    // =========================================
    // POINT TRANSACTIONS
    // =========================================

    match /pointTransactions/{transactionId} {

      allow read: if isAdmin()
        || (
          signedIn()
          && resource.data.userId == request.auth.uid
        );

      // Client cannot create points transactions.
      allow create: if isAdmin();

      allow update, delete: if isAdmin();
    }

    // =========================================
    // DRIVER EARNINGS
    // =========================================

    match /driver_earnings/{earningId} {

      allow read: if isAdmin()
        || (
          isDriver()
          && resource.data.driverId == myDriverId()
        );

      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // DRIVER REVIEWS
    // =========================================

    match /driver_reviews/{reviewId} {

      allow read: if isAdmin()
        || (
          isDriver()
          && resource.data.driverId == myDriverId()
        )
        || (
          signedIn()
          && resource.data.userId == request.auth.uid
        );

      allow create: if signedIn()
        && request.resource.data.userId == request.auth.uid
        && request.resource.data.rating is number
        && request.resource.data.rating >= 1
        && request.resource.data.rating <= 5;

      allow update, delete: if isAdmin();
    }

    // =========================================
    // DISPATCH LOGS
    // =========================================

    match /dispatch_logs/{logId} {
      allow read: if isAdmin() || isStaff();
      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // RESTAURANTS
    // =========================================

    match /restaurants/{restaurantId} {

      allow read: if true;
      allow create, delete: if isAdmin();

      allow update: if isAdmin()
        || partnerRestaurantUpdate(restaurantId);

      match /menu/{productId} {

        allow read: if true;
        allow create, delete: if isAdmin();

        allow update: if isAdmin()
          || partnerProductToggle(restaurantId);
      }

      match /categories/{categoryId} {

        allow read: if true;
        allow create, update, delete: if isAdmin();
      }
    }

    // =========================================
    // FOOD CATEGORIES
    // =========================================

    match /foodCategories/{categoryId} {
      allow read: if true;
      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // STORES
    // =========================================

    match /stores/{storeId} {

      allow read: if true;
      allow create, update, delete: if isAdmin();

      match /products/{productId} {
        allow read: if true;
        allow create, update, delete: if isAdmin();
      }
    }

    // =========================================
    // HYPERMARKETS
    // =========================================

    match /hypermarkets/{hypermarketId} {
      allow read: if true;
      allow create, update, delete: if isAdmin();
    }

    match /hypermarket_products/{productId} {
      allow read: if true;
      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // SHOPS
    // =========================================

    match /shops/{shopId} {

      allow read: if true;
      allow create, update, delete: if isAdmin();

      match /products/{productId} {
        allow read: if true;
        allow create, update, delete: if isAdmin();
      }
    }

    // =========================================
    // GROCERIES
    // =========================================

    match /groceries/{groceryId} {

      allow read: if true;
      allow create, update, delete: if isAdmin();

      match /products/{productId} {
        allow read: if true;
        allow create, update, delete: if isAdmin();
      }
    }

    // =========================================
    // PARA & BEAUTY
    // =========================================

    match /paraBeauty/{storeId} {

      allow read: if true;
      allow create, update, delete: if isAdmin();

      match /products/{productId} {
        allow read: if true;
        allow create, update, delete: if isAdmin();
      }
    }

    // =========================================
    // BANNERS
    // =========================================

    match /banners/{bannerId} {
      allow read: if true;
      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // OFFERS
    // =========================================

    match /offers/{offerId} {
      allow read: if true;
      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // COUPONS
    // =========================================

    match /coupons/{couponId} {
      allow read: if true;
      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // SETTINGS
    // =========================================

    match /settings/{settingId} {
      allow read: if true;
      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // ZONES
    // =========================================

    match /zones/{zoneId} {
      allow read: if true;
      allow create, update, delete: if isAdmin();
    }

    // =========================================
    // SYNC LOGS
    // =========================================

    match /sync_logs/{logId} {
      allow read, write: if isAdmin();
    }

    // =========================================
    // ADMIN AUDIT
    // =========================================

    match /admin_audit/{logId} {
      allow read, create: if isAdmin();
      allow update, delete: if false;
    }

    // =========================================
    // DEFAULT DENY
    // =========================================

    match /{document=**} {
      allow read, write: if false;
    }
  }
}
