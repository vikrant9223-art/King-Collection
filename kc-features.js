/* =========================================================
   King Collection — Unified Features Plugin (kc-features.js)
   - Auto-fixes: empty new groups + missing '+' Add Item + 1-tap Delete Group
   - Adds: Loyalty Points (Cashback Coins) & Social Links (Google/Insta)
   ========================================================= */
(function () {
  "use strict";
  if (window.__KC_FEATURES_LOADED__) return;
  window.__KC_FEATURES_LOADED__ = true;

  function ensureFeatureState() {
    if (typeof S === "undefined" || !S) return;
    if (!S.settings) S.settings = {};
    if (S.settings.loyaltyEnabled === undefined) S.settings.loyaltyEnabled = true;
    if (S.settings.loyaltyRate === undefined) S.settings.loyaltyRate = 2;
    if (!S.settings.googleLink) S.settings.googleLink = "";
    if (!S.settings.instagramLink) S.settings.instagramLink = "https://instagram.com/1dream_1laptop";
    if (!Array.isArray(S.loyaltyAccounts)) S.loyaltyAccounts = [];
  }

  function normPhone(p) {
    var d = String(p || "").replace(/\D/g, "");
    if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
    if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
    return d.length === 10 ? d : "";
  }

  function creditLoyalty(name, mobile, totalAmt) {
    ensureFeatureState();
    if (!S.settings.loyaltyEnabled || !totalAmt || totalAmt <= 0) return 0;
    var ph = normPhone(mobile);
    if (!ph) return 0;
    var rate = Math.max(0, Math.min(100, Number(S.settings.loyaltyRate) || 2));
    var coins = Math.floor((totalAmt * rate) / 100);
    if (coins <= 0) return 0;
    var acc = S.loyaltyAccounts.find(function (x) { return x.phone === ph; });
    if (acc) {
      acc.balance = (Number(acc.balance) || 0) + coins;
      acc.earned = (Number(acc.earned) || 0) + coins;
      acc.name = name || acc.name;
      acc.updatedAt = Date.now();
    } else {
      S.loyaltyAccounts.push({ phone: ph, name: name || "Customer", balance: coins, earned: coins, redeemed: 0, updatedAt: Date.now() });
    }
    return coins;
  }

  function patchGroupUI() {
    var grid = document.getElementById("grid");
    if (!grid || typeof S === "undefined" || !Array.isArray(S.groups)) return;
    var locked = (typeof isLocked === "function") ? isLocked() : false;
    var owner = (typeof isOwner === "function") ? isOwner() : true;

    S.groups.forEach(function (g) {
      if (!g || !g.id) return;
      var q = (S.search || "").trim().toLowerCase();
      if (q) return;
      if (S.filter !== "ALL" && S.filter !== g.id) return;

      var addBtn = grid.querySelector('[data-act="additem"][data-g="' + g.id + '"]');
      if (addBtn) {
        var ca = addBtn.parentElement;
        if (ca && !ca.querySelector('[data-act="delgroup-fix"]') && !locked && owner) {
          var del = document.createElement("button");
          del.className = "btn danger";
          del.setAttribute("data-act", "delgroup-fix");
          del.setAttribute("data-g", g.id);
          del.style.cssText = "padding:6px 9px;font-size:12px";
          del.title = "Delete Group";
          del.textContent = "🗑️";
          ca.appendChild(del);
        }
        return;
      }

      var sec = document.createElement("section");
      sec.className = "cat";
      sec.innerHTML =
        '<div class="cat-h">' +
          '<div><h2 data-act="group" data-g="' + g.id + '" style="cursor:pointer">' + g.name + '</h2>' +
          '<div class="sum">0 पीस · ₹0</div></div>' +
          '<div class="ca">' +
            '<button class="btn" data-act="additem" data-g="' + g.id + '" style="padding:6px 10px;font-size:12px"' + ((locked || !owner) ? ' disabled' : '') + '>+ आइटम</button>' +
            ((!locked && owner) ? '<button class="btn danger" data-act="delgroup-fix" data-g="' + g.id + '" style="padding:6px 9px;font-size:12px" title="Delete Group">🗑️</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="empty-note">नया ग्रुप — "+ आइटम" दबाकर आइटम जोड़ें।</div>';
      grid.appendChild(sec);
    });
  }

  document.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-act="delgroup-fix"]') : null;
    if (!btn) return;
    if (typeof S === "undefined" || !Array.isArray(S.groups)) return;
    var gid = btn.dataset.g;
    var g = S.groups.find(function (x) { return x.id === gid; });
    if (!g) return;
    if (confirm('"' + g.name + '" ग्रुप हटाएँ? (' + (g.items ? g.items.length : 0) + ' आइटम)')) {
      if (typeof pushUndo === "function") pushUndo();
      S.groups = S.groups.filter(function (x) { return x.id !== gid; });
      if (S.filter === gid) S.filter = "ALL";
      if (typeof addLog === "function") addLog("🗑️ Group deleted: " + g.name);
      if (typeof commit === "function") commit();
      if (typeof toast === "function") toast("✅ ग्रुप हट गया");
    }
  });

  function injectSocialBar() {
    ensureFeatureState();
    if (document.getElementById("kcSocialBar")) return;
    var wrap = document.getElementById("wrap");
    if (!wrap) return;
    var bar = document.createElement("div");
    bar.id = "kcSocialBar";
    bar.style.cssText = "display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:16px;padding:10px;border-top:1px solid rgba(255,255,255,.09);";
    var gLink = (S && S.settings && S.settings.googleLink) || "";
    var iLink = (S && S.settings && S.settings.instagramLink) || "https://instagram.com/1dream_1laptop";
    bar.innerHTML =
      (gLink ? '<a class="btn" href="' + gLink + '" target="_blank" rel="noopener">📍 Google Maps</a>' : '') +
      (iLink ? '<a class="btn gold" href="' + iLink + '" target="_blank" rel="noopener">📸 Instagram</a>' : '');
    wrap.appendChild(bar);
  }

  function initHooks() {
    ensureFeatureState();
    if (typeof window.render === "function" && !window.__kcRenderPatched) {
      var origRender = window.render;
      window.render = function () {
        var r = origRender.apply(this, arguments);
        try { patchGroupUI(); injectSocialBar(); } catch (e) {}
        return r;
      };
      window.__kcRenderPatched = true;
    }
    if (typeof window.cbSave === "function" && !window.__kcCbSavePatched) {
      var origCbSave = window.cbSave;
      window.cbSave = async function () {
        var name = (document.getElementById("cbName") || {}).value || "";
        var mob = (document.getElementById("cbMob") || {}).value || "";
        var totText = (document.getElementById("cbTotalAmt") || {}).textContent || "0";
        var amt = parseFloat(String(totText).replace(/[^\d.]/g, "")) || 0;
        var res = await origCbSave.apply(this, arguments);
        try {
          var coins = creditLoyalty(name.trim(), mob.trim(), amt);
          if (coins > 0 && typeof toast === "function") {
            setTimeout(function () { toast("🪙 +" + coins + " लॉयल्टी कॉइन्स जुड़े!"); }, 1200);
          }
        } catch (e) {}
        return res;
      };
      window.__kcCbSavePatched = true;
    }
    try { patchGroupUI(); injectSocialBar(); } catch (e) {}
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { setTimeout(initHooks, 200); });
  } else {
    setTimeout(initHooks, 200);
  }
})();