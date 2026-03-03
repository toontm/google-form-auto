// ==UserScript==
// @name         Google Form Auto-Fill (Thai)
// @namespace    http://tampermonkey.net/
// @version      1.1
// @description  Auto-fill Google Forms for ชื่อ-นามสกุล, เบอร์โทรศัพท์, อีเมล, ที่อยู่
// @match        https://docs.google.com/forms/d/e/*/viewform*
// @match        https://docs.google.com/forms/d/*/viewform*
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // ============================================================
  // CONFIG - ใส่ข้อมูลของคุณตรงนี้
  // ============================================================
  const MY_INFO = {
    firstName: 'Your First Name',
    lastName: 'Your Last Name',
    phone: '0800000000',
    email: 'your@email.com',
    address: '123 Your Address',
    twitter: '@your_handle',
    idCard: '1234567890123',
    dob: '01/01/2540',
  };

  // ============================================================
  // LABEL MATCHERS
  // Each entry: array of patterns to match against the question label
  // ============================================================
  const FIELD_RULES = [
    {
      // ชื่อ-นามสกุล (full name) — MUST be checked before first-name-only
      patterns: [
        /ชื่อ.*(?:นาม)?สกุล/i,
        /ชื่อจริง.*(?:นาม)?สกุล/i,
        /full\s*name/i,
        /name.*(?:last|sur)\s*name/i,
        /name.*(?:&|-)\s*(?:last|sur)/i,
      ],
      value: MY_INFO.firstName + ' ' + MY_INFO.lastName,
    },
    {
      // ชื่อ (first name only)
      patterns: [
        /^(?!.*(?:นาม)?สกุล).*ชื่อ/i,
        /^(?!.*(?:นาม)?สกุล).*ชื่อจริง/i,
        /first\s*name/i,
        /given\s*name/i,
        /^(?!.*(?:last|sur|full)).*\bname\b/i,
      ],
      value: MY_INFO.firstName,
    },
    {
      // นามสกุล (last name only)
      patterns: [
        /^(?!.*ชื่อ).*นามสกุล/i,
        /^สกุล$/i,
        /last\s*name/i,
        /surname/i,
        /family\s*name/i,
      ],
      value: MY_INFO.lastName,
    },
    {
      // เบอร์โทรศัพท์
      patterns: [/เบอร์/i, /โทรศัพท์/i, /โทร/i, /phone/i, /tel/i, /mobile/i],
      value: MY_INFO.phone,
    },
    {
      // อีเมล
      patterns: [/อีเมล/i, /email/i, /e-mail/i],
      value: MY_INFO.email,
    },
    {
      // ที่อยู่
      patterns: [/ที่อยู่/i, /address/i],
      value: MY_INFO.address,
    },
    {
      // Twitter / X account
      patterns: [/twitter/i, /\bx\s*account/i, /\b@\s*x\b/i, /x\.com/i, /ทวิตเตอร์/i],
      value: MY_INFO.twitter,
    },
    {
      // เลขบัตรประชาชน / ID card
      patterns: [
        /บัตร.*ประชาชน/i,      // บัตรประชาชน, บัตรประจำตัวประชาชน, เลขบัตรประจำตัวประชาชน
        /เลขบัตร/i,            // เลขบัตร
        /เลข.*ประจำตัว/i,      // เลขประจำตัวประชาชน
        /รหัสประจำตัว/i,       // รหัสประจำตัวประชาชน
        /หมายเลขประจำตัว/i,    // หมายเลขประจำตัว
        /เลข\s*13\s*หลัก/i,    // เลข 13 หลัก
        /id\s*card/i,          // ID Card
        /national\s*id/i,      // National ID
        /citizen\s*id/i,       // Citizen ID
        /identification/i,     // Identification Number
      ],
      value: MY_INFO.idCard,
    },
    {
      // วันเกิด / Date of Birth
      patterns: [
        /วันเกิด/i,            // วันเกิด, วัน/เดือน/ปีเกิด
        /วัน.*เดือน.*ปี.*เกิด/i, // วัน เดือน ปี เกิด
        /ว\.?ด\.?ป\.?.*เกิด/i, // ว.ด.ป.เกิด
        /date\s*of\s*birth/i,   // Date of Birth
        /birth\s*date/i,        // Birthdate, Birth Date
        /\bdob\b/i,             // DOB
        /birthday/i,            // Birthday
      ],
      value: MY_INFO.dob,
    },
  ];

  // ============================================================
  // CORE LOGIC
  // ============================================================

  function setNativeValue(el, value) {
    // Use the correct prototype setter based on element type
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }

    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findMatchingRule(label) {
    const lowerLabel = label.toLowerCase();
    for (const rule of FIELD_RULES) {
      for (const pattern of rule.patterns) {
        if (pattern.test(lowerLabel)) {
          return rule;
        }
      }
    }
    return null;
  }

  function fillForm() {
    // Find question labels directly, then walk up to the question container
    const labels = document.querySelectorAll('.M7eMe');
    let filled = 0;
    let alreadyFilled = 0;
    let skipped = 0;

    labels.forEach((labelEl) => {
      const label = labelEl.textContent.trim();
      if (!label) return;

      const rule = findMatchingRule(label);
      if (!rule) {
        skipped++;
        return;
      }

      // Walk up to the question container (look for nearest ancestor with data-params)
      const questionDiv = labelEl.closest('[data-params]');
      if (!questionDiv) return;

      // Find text input or textarea inside this question
      const input = questionDiv.querySelector('input[type="text"], input[type="email"], input:not([type]), textarea');
      if (!input) return;

      if (input.value) {
        alreadyFilled++;
        console.log(`[AutoFill] - "${label}" already filled`);
      } else {
        setNativeValue(input, rule.value);
        filled++;
        console.log(`[AutoFill] ✓ "${label}" → "${rule.value}"`);
      }
    });

    console.log(`[AutoFill] Done: ${filled} filled, ${alreadyFilled} already filled, ${skipped} skipped (manual)`);
    return { filled, alreadyFilled };
  }

  // ============================================================
  // AUTO-RUN: wait for form to fully load, then fill
  // ============================================================
  function waitAndFill() {
    let attempts = 0;
    const interval = setInterval(() => {
      attempts++;
      if (document.querySelector('.M7eMe')) {
        clearInterval(interval);
        setTimeout(() => {
          const { filled, alreadyFilled } = fillForm();
          if (filled > 0) {
            showNotification(`Auto-filled ${filled} field(s)`);
          } else if (alreadyFilled > 0) {
            showNotification(`${alreadyFilled} field(s) already filled`);
          }
        }, 500);
      }
      if (attempts > 30) {
        clearInterval(interval);
      }
    }, 500);
  }

  // ============================================================
  // RE-FILL BUTTON (for multi-page forms)
  // ============================================================
  function addRefillButton() {
    const btn = document.createElement('div');
    btn.textContent = '🔄 Auto-Fill';
    btn.style.cssText = `
      position: fixed; bottom: 20px; right: 20px; z-index: 9999;
      background: #4285f4; color: white; padding: 10px 18px;
      border-radius: 24px; cursor: pointer; font-size: 14px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.3); font-family: sans-serif;
      transition: background 0.2s;
    `;
    btn.addEventListener('mouseenter', () => (btn.style.background = '#3367d6'));
    btn.addEventListener('mouseleave', () => (btn.style.background = '#4285f4'));
    btn.addEventListener('click', () => {
      const { filled, alreadyFilled } = fillForm();
      if (filled > 0) {
        showNotification(`Filled ${filled} field(s)`);
      } else if (alreadyFilled > 0) {
        showNotification(`${alreadyFilled} field(s) already filled`);
      } else {
        showNotification('No matching fields found');
      }
    });
    document.body.appendChild(btn);
  }

  function showNotification(msg) {
    const toast = document.createElement('div');
    toast.textContent = msg;
    toast.style.cssText = `
      position: fixed; top: 20px; right: 20px; z-index: 99999;
      background: #323232; color: white; padding: 12px 20px;
      border-radius: 8px; font-size: 14px; font-family: sans-serif;
      box-shadow: 0 2px 8px rgba(0,0,0,0.3); transition: opacity 0.5s;
    `;
    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 500);
    }, 2500);
  }

  // ============================================================
  // INIT
  // ============================================================
  waitAndFill();
  addRefillButton();
})();
