/* Shared utilities for S. Diy frontend (Theme, API, Auth, Cart, Toast) */
(function () {
  'use strict';

  const LOGO_PRIMARY_URL = '/images/s-diy-logo.png';
  const LOGO_FALLBACK_URL = '/images/s-diy-logo.png';
  const THEME_KEY = 'mrdiy_theme';
  const TOKEN_KEY = 'mrdiy_token';
  const CART_KEY = 'mrdiy_cart';
  const VALID_THEMES = ['light', 'dark', 'pink'];

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(value) {
    const num = Number(value || 0);
    return '₹' + num.toLocaleString('en-IN', {
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
  }

  function formatDate(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr.replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return isoStr;
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  /* ================= THEME MANAGER (Light / Dark / Pink) ================= */
  function getTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    return VALID_THEMES.includes(saved) ? saved : 'light';
  }

  function applyTheme(theme) {
    const safeTheme = VALID_THEMES.includes(theme) ? theme : 'light';
    document.documentElement.setAttribute('data-theme', safeTheme);
    localStorage.setItem(THEME_KEY, safeTheme);
    document.querySelectorAll('[data-set-theme]').forEach((btn) => {
      const isMatch = btn.getAttribute('data-set-theme') === safeTheme;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });
  }

  function initThemeSwitcher() {
    applyTheme(getTheme());
    document.querySelectorAll('[data-set-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-set-theme');
        applyTheme(next);
        showToast(`Theme switched to ${next.charAt(0).toUpperCase() + next.slice(1)}`, 'info');
      });
    });
  }

  /* ================= AUTH & API ================= */
  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  function setToken(token) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = getToken();
    if (token && !headers.Authorization) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }

    const res = await fetch(url, {
      ...options,
      headers,
      credentials: 'same-origin'
    });

    let data = null;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await res.json();
    } else {
      data = { text: await res.text() };
    }

    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function getCurrentUser() {
    try {
      const res = await apiFetch('/api/auth/me');
      return res.user || null;
    } catch {
      return null;
    }
  }

  async function logoutUser() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setToken('');
  }

  /* ================= CART HELPERS ================= */
  function getCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveCart(items) {
    localStorage.setItem(CART_KEY, JSON.stringify(items));
    updateCartBadges();
  }

  function getCartCount() {
    return getCart().reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  }

  function addToCart(product, qty = 1) {
    const cart = getCart();
    const existing = cart.find((i) => i.product_id === product.id);
    if (existing) {
      existing.quantity = Math.min(product.stock || 99, existing.quantity + qty);
      existing.name = product.name;
      existing.price = product.price;
      existing.discount_percent = product.discount_percent;
      existing.final_price = product.final_price;
      existing.image_url = product.image_url;
      existing.stock = product.stock;
    } else {
      cart.push({
        product_id: product.id,
        name: product.name,
        price: product.price,
        discount_percent: product.discount_percent,
        final_price: product.final_price,
        image_url: product.image_url,
        stock: product.stock,
        quantity: qty
      });
    }
    saveCart(cart);
    showToast(`Added "${product.name}" to cart`, 'success');
  }

  function updateCartBadges() {
    const count = getCartCount();
    document.querySelectorAll('[data-cart-badge]').forEach((el) => {
      el.textContent = String(count);
      el.classList.toggle('hidden', count === 0);
    });
  }

  /* ================= TOAST ================= */
  function showToast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      document.body.appendChild(container);
    }
    const icons = {
      success: '✓',
      error: '!',
      info: '✦'
    };
    const toast = document.createElement('div');
    toast.className = `toast-item toast-${type}`;
    toast.setAttribute('role', 'status');
    toast.innerHTML = `<span class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-black" style="background: var(--bg-surface-alt);">${icons[type] || '•'}</span><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(6px)';
      toast.style.transition = 'all 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 3200);
  }

  /* ================= LOGO SETUP ================= */
  function initBrandLogos() {
    document.querySelectorAll('img[data-brand-logo]').forEach((img) => {
      img.addEventListener('error', () => {
        if (img.dataset.fallbackApplied === '1') return;
        img.dataset.fallbackApplied = '1';
        img.src = LOGO_FALLBACK_URL;
      });
      if (!img.getAttribute('src')) {
        img.src = LOGO_PRIMARY_URL;
      }
    });
  }

  /* ================= STATUS BADGE ================= */
  function statusBadgeClass(status) {
    switch (status) {
      case 'Delivered': return 'badge-success';
      case 'Confirmed':
      case 'Packed':
      case 'Shipped': return 'badge-warning';
      case 'Cancelled': return 'badge-soft';
      default: return 'surface-alt text-sub';
    }
  }

  window.MRDIY = {
    LOGO_PRIMARY_URL,
    LOGO_FALLBACK_URL,
    escapeHtml,
    formatINR,
    formatDate,
    getTheme,
    applyTheme,
    initThemeSwitcher,
    getToken,
    setToken,
    apiFetch,
    getCurrentUser,
    logoutUser,
    getCart,
    saveCart,
    getCartCount,
    addToCart,
    updateCartBadges,
    showToast,
    initBrandLogos,
    statusBadgeClass
  };

  document.addEventListener('DOMContentLoaded', () => {
    initThemeSwitcher();
    initBrandLogos();
    updateCartBadges();
  });
})();
