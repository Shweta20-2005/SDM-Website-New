/* Storefront logic for S. Diy index.html */
(function () {
  'use strict';

  const {
    escapeHtml, formatINR, formatDate, apiFetch, getCurrentUser,
    setToken, logoutUser, getCart, saveCart, addToCart, showToast, statusBadgeClass
  } = window.MRDIY;

  const state = {
    user: null,
    categories: [],
    products: [],
    discounts: [],
    selectedCategory: 'all',
    searchQuery: '',
    sortBy: 'featured',
    appliedCoupon: null
  };

  function el(id) {
    return document.getElementById(id);
  }

  async function init() {
    bindEvents();
    await Promise.all([
      refreshUser(),
      loadCategories(),
      loadDiscounts(),
      loadBlogsPreview()
    ]);
    await loadProducts();
    renderCart();
  }

  async function refreshUser() {
    state.user = await getCurrentUser();
    const authSlot = el('header-auth-slot');
    if (!authSlot) return;

    if (state.user) {
      const adminBtn = state.user.role === 'admin'
        ? `<a href="/admin.html" class="btn-brand px-3 py-1.5 rounded-lg text-xs inline-flex items-center gap-1">Admin Panel</a>`
        : '';
      authSlot.innerHTML = `
        <div class="flex items-center gap-2">
          ${adminBtn}
          <button id="btn-my-orders" type="button" class="btn-outline px-3 py-1.5 rounded-lg text-xs">Orders</button>
          <span class="hidden lg:inline text-xs font-semibold text-sub max-w-[120px] truncate">${escapeHtml(state.user.name)}</span>
          <button id="btn-logout" type="button" class="btn-outline px-3 py-1.5 rounded-lg text-xs">Logout</button>
        </div>
      `;
      el('btn-my-orders').addEventListener('click', openOrdersModal);
      el('btn-logout').addEventListener('click', async () => {
        await logoutUser();
        state.user = null;
        showToast('Logged out successfully', 'info');
        refreshUser();
      });
    } else {
      authSlot.innerHTML = `
        <div class="flex items-center gap-2">
          <button id="btn-open-login" type="button" class="btn-outline px-3 py-1.5 rounded-lg text-xs">Login</button>
          <button id="btn-open-register" type="button" class="btn-accent px-3 py-1.5 rounded-lg text-xs">Sign Up</button>
        </div>
      `;
      el('btn-open-login').addEventListener('click', () => openAuthModal('login'));
      el('btn-open-register').addEventListener('click', () => openAuthModal('register'));
    }
  }

  async function loadCategories() {
    try {
      const data = await apiFetch('/api/categories');
      state.categories = data.categories || [];
      renderCategoryPills();
      renderCategoryGrid();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadProducts() {
    const grid = el('products-grid');
    if (grid) {
      grid.innerHTML = '<div class="col-span-full py-12 text-center text-dim">Loading S. Diy catalog...</div>';
    }
    try {
      const params = new URLSearchParams();
      if (state.selectedCategory && state.selectedCategory !== 'all') params.set('category', state.selectedCategory);
      if (state.searchQuery.trim()) params.set('search', state.searchQuery.trim());
      if (state.sortBy) params.set('sort', state.sortBy);

      const data = await apiFetch(`/api/products?${params.toString()}`);
      state.products = data.products || [];
      renderProducts();
    } catch (err) {
      if (grid) grid.innerHTML = `<div class="col-span-full py-12 text-center text-sub">${escapeHtml(err.message)}</div>`;
    }
  }

  async function loadDiscounts() {
    try {
      const data = await apiFetch('/api/discounts/active');
      state.discounts = data.discounts || [];
      renderDiscountsBanner();
    } catch {
      // silent
    }
  }

  async function loadBlogsPreview() {
    const wrap = el('home-blogs-grid');
    if (!wrap) return;
    try {
      const data = await apiFetch('/api/blogs');
      const blogs = (data.blogs || []).slice(0, 3);
      wrap.innerHTML = blogs.map((b) => `
        <article class="product-card flex flex-col">
          <a href="/blogs.html?slug=${encodeURIComponent(b.slug)}" class="block overflow-hidden bg-slate-900" style="aspect-ratio: 16/9;">
            <img src="${escapeHtml(b.image_url)}" alt="${escapeHtml(b.title)}" loading="lazy" class="w-full h-full object-cover transition-transform duration-300 hover:scale-105" />
          </a>
          <div class="p-5 flex flex-col flex-1">
            <div class="flex items-center justify-between gap-2 text-xs mb-2">
              <span class="badge-soft px-2.5 py-1 rounded-full font-bold">${escapeHtml(b.category)}</span>
              <span class="text-dim font-medium">${escapeHtml(b.read_time)}</span>
            </div>
            <h3 class="text-lg font-extrabold text-main leading-snug mb-2 line-clamp-2">
              <a href="/blogs.html?slug=${encodeURIComponent(b.slug)}" class="hover:underline">${escapeHtml(b.title)}</a>
            </h3>
            <p class="text-sm text-sub line-clamp-3 mb-4 flex-1">${escapeHtml(b.excerpt)}</p>
            <a href="/blogs.html?slug=${encodeURIComponent(b.slug)}" class="text-sm font-bold inline-flex items-center gap-1" style="color: var(--accent);">
              Read Technical Guide <span aria-hidden="true">→</span>
            </a>
          </div>
        </article>
      `).join('');
    } catch {
      wrap.innerHTML = '';
    }
  }

  function renderDiscountsBanner() {
    const strip = el('discounts-strip');
    if (!strip) return;
    if (!state.discounts.length) {
      strip.innerHTML = '';
      return;
    }
    strip.innerHTML = state.discounts.map((d) => {
      const label = d.discount_type === 'percent' ? `${d.discount_value}% OFF` : `FLAT ${formatINR(d.discount_value)} OFF`;
      return `
        <div class="surface rounded-2xl p-4 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2 mb-1">
              <span class="badge-discount text-[11px] font-black px-2 py-0.5 rounded-full">${escapeHtml(label)}</span>
              <span class="text-xs font-bold text-main truncate">${escapeHtml(d.title)}</span>
            </div>
            <p class="text-xs text-dim truncate">${escapeHtml(d.description || `Min order ${formatINR(d.min_order_amount)}`)}</p>
          </div>
          <button type="button" data-copy-code="${escapeHtml(d.code)}" class="btn-brand px-3 py-1.5 rounded-lg text-xs font-black tracking-wide shrink-0 cursor-pointer">
            ${escapeHtml(d.code)}
          </button>
        </div>
      `;
    }).join('');

    strip.querySelectorAll('[data-copy-code]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = btn.getAttribute('data-copy-code');
        try {
          await navigator.clipboard.writeText(code);
        } catch {
          // ignore
        }
        const couponInput = el('coupon-input');
        if (couponInput) couponInput.value = code;
        showToast(`Coupon ${code} copied & ready at checkout!`, 'success');
      });
    });
  }

  function renderCategoryPills() {
    const container = el('category-pills');
    if (!container) return;
    const allBtn = `<button type="button" data-cat="all" class="category-pill ${state.selectedCategory === 'all' ? 'active' : ''} px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap cursor-pointer">All Products</button>`;
    const catBtns = state.categories.map((c) => `
      <button type="button" data-cat="${escapeHtml(c.slug)}" class="category-pill ${state.selectedCategory === c.slug ? 'active' : ''} px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap cursor-pointer">
        ${escapeHtml(c.name)} <span class="opacity-70 text-xs">(${c.product_count || 0})</span>
      </button>
    `).join('');
    container.innerHTML = allBtn + catBtns;

    container.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.getAttribute('data-cat');
        renderCategoryPills();
        loadProducts();
      });
    });
  }

  function renderCategoryGrid() {
    const grid = el('categories-showcase');
    if (!grid) return;
    grid.innerHTML = state.categories.map((c) => `
      <button type="button" data-jump-cat="${escapeHtml(c.slug)}" class="product-card text-left p-0 flex flex-col cursor-pointer group">
        <div class="overflow-hidden w-full" style="aspect-ratio: 3/2;">
          <img src="${escapeHtml(c.image_url || '/images/cat-hardware.svg')}" alt="${escapeHtml(c.name)}" loading="lazy" class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" />
        </div>
        <div class="p-4">
          <h3 class="font-bold text-main text-sm mb-0.5">${escapeHtml(c.name)}</h3>
          <p class="text-xs text-dim">${c.product_count || 0} item(s)</p>
        </div>
      </button>
    `).join('');

    grid.querySelectorAll('[data-jump-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.getAttribute('data-jump-cat');
        renderCategoryPills();
        loadProducts();
        el('shop-section')?.scrollIntoView({ behavior: 'smooth' });
      });
    });
  }

  function renderProducts() {
    const grid = el('products-grid');
    const countLabel = el('products-count');
    if (countLabel) countLabel.textContent = `${state.products.length} item${state.products.length === 1 ? '' : 's'}`;
    if (!grid) return;

    if (!state.products.length) {
      grid.innerHTML = `
        <div class="col-span-full surface rounded-2xl p-12 text-center">
          <p class="text-lg font-bold text-main mb-2">No products found</p>
          <p class="text-sm text-dim mb-4">Try clearing your search filter or picking another category.</p>
          <button type="button" id="btn-reset-filters" class="btn-brand px-5 py-2.5 rounded-xl text-sm cursor-pointer">Show All Products</button>
        </div>
      `;
      el('btn-reset-filters')?.addEventListener('click', () => {
        state.selectedCategory = 'all';
        state.searchQuery = '';
        if (el('search-input')) el('search-input').value = '';
        renderCategoryPills();
        loadProducts();
      });
      return;
    }

    grid.innerHTML = state.products.map((p) => {
      const hasDisc = p.discount_percent > 0;
      const outOfStock = p.stock <= 0;
      return `
        <article class="product-card flex flex-col">
          <div class="relative overflow-hidden" style="aspect-ratio: 3/2;">
            <img src="${escapeHtml(p.image_url || '/images/cat-hardware.svg')}" alt="${escapeHtml(p.name)}" loading="lazy" class="w-full h-full object-cover" />
            <div class="absolute top-3 left-3 flex flex-wrap gap-1.5">
              ${hasDisc ? `<span class="badge-discount text-xs font-black px-2.5 py-1 rounded-full shadow">-${Math.round(p.discount_percent)}%</span>` : ''}
              ${p.is_featured ? `<span class="btn-brand text-[11px] px-2.5 py-1 rounded-full shadow">Featured</span>` : ''}
            </div>
            ${outOfStock ? `<div class="absolute inset-0 bg-slate-900/60 flex items-center justify-center"><span class="bg-white text-slate-900 font-black text-xs px-3 py-1.5 rounded-full">Out of Stock</span></div>` : ''}
          </div>
          <div class="p-4 flex flex-col flex-1">
            <div class="flex items-center justify-between gap-2 text-xs mb-1">
              <span class="font-semibold text-dim">${escapeHtml(p.category_name)}</span>
              <span class="text-dim">${outOfStock ? '0 left' : `${p.stock} in stock`}</span>
            </div>
            <h3 class="font-bold text-main text-base leading-snug mb-1.5 line-clamp-2">${escapeHtml(p.name)}</h3>
            <p class="text-xs text-sub line-clamp-2 mb-4 flex-1">${escapeHtml(p.description)}</p>
            <div class="flex items-end justify-between gap-3 pt-3 border-t border-themed">
              <div>
                <div class="text-lg font-black text-main">${formatINR(p.final_price)}</div>
                ${hasDisc ? `<div class="text-xs text-dim line-through">${formatINR(p.price)}</div>` : `<div class="text-xs text-dim">&nbsp;</div>`}
              </div>
              <button
                type="button"
                data-add-id="${p.id}"
                ${outOfStock ? 'disabled' : ''}
                class="${outOfStock ? 'opacity-40 cursor-not-allowed btn-outline' : 'btn-brand cursor-pointer'} px-4 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap"
              >
                ${outOfStock ? 'Sold Out' : '+ Add to Cart'}
              </button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-add-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-add-id'));
        const product = state.products.find((x) => x.id === id);
        if (!product) return;
        addToCart(product, 1);
        renderCart();
      });
    });
  }

  /* ================= CART DRAWER ================= */
  function openCart() {
    renderCart();
    el('cart-drawer-backdrop')?.classList.remove('hidden');
  }
  function closeCart() {
    el('cart-drawer-backdrop')?.classList.add('hidden');
  }

  function renderCart() {
    const list = el('cart-items-list');
    const summaryEl = el('cart-summary');
    if (!list || !summaryEl) return;

    const cart = getCart();
    if (!cart.length) {
      state.appliedCoupon = null;
      list.innerHTML = `
        <div class="py-14 text-center">
          <p class="text-base font-bold text-main mb-1">Your cart is empty</p>
          <p class="text-xs text-dim">Explore S. Diy tools, smart lighting, and essentials to start shopping.</p>
        </div>
      `;
      summaryEl.innerHTML = '';
      el('btn-open-checkout')?.setAttribute('disabled', 'disabled');
      el('btn-open-checkout')?.classList.add('opacity-50', 'cursor-not-allowed');
      return;
    }

    el('btn-open-checkout')?.removeAttribute('disabled');
    el('btn-open-checkout')?.classList.remove('opacity-50', 'cursor-not-allowed');

    let subtotal = 0;
    let afterItemDisc = 0;

    list.innerHTML = cart.map((item) => {
      const lineOrig = Number(item.price) * item.quantity;
      const lineFinal = Number(item.final_price) * item.quantity;
      subtotal += lineOrig;
      afterItemDisc += lineFinal;
      return `
        <div class="surface-alt rounded-xl p-3 flex gap-3 items-center">
          <img src="${escapeHtml(item.image_url || '/images/cat-hardware.svg')}" alt="${escapeHtml(item.name)}" class="w-16 h-16 rounded-lg object-cover shrink-0" />
          <div class="min-w-0 flex-1">
            <h4 class="text-sm font-bold text-main truncate">${escapeHtml(item.name)}</h4>
            <div class="text-xs text-sub mt-0.5">
              ${formatINR(item.final_price)} ${item.discount_percent > 0 ? `<span class="line-through text-dim ml-1">${formatINR(item.price)}</span>` : ''}
            </div>
            <div class="flex items-center justify-between mt-2">
              <div class="inline-flex items-center rounded-lg border border-themed overflow-hidden">
                <button type="button" data-qty-dec="${item.product_id}" class="px-2.5 py-0.5 text-sm font-bold text-main hover:bg-slate-200/40 cursor-pointer">−</button>
                <span class="px-2.5 py-0.5 text-xs font-bold text-main">${item.quantity}</span>
                <button type="button" data-qty-inc="${item.product_id}" class="px-2.5 py-0.5 text-sm font-bold text-main hover:bg-slate-200/40 cursor-pointer">+</button>
              </div>
              <button type="button" data-qty-del="${item.product_id}" class="text-xs font-semibold hover:underline cursor-pointer" style="color: var(--accent);">Remove</button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    const itemSavings = Math.max(0, subtotal - afterItemDisc);
    const couponSavings = state.appliedCoupon ? Number(state.appliedCoupon.discount_amount || 0) : 0;
    const grandTotal = Math.max(0, afterItemDisc - couponSavings);

    summaryEl.innerHTML = `
      <div class="space-y-1.5 text-sm">
        <div class="flex justify-between text-sub"><span>MRP Subtotal</span><span>${formatINR(subtotal)}</span></div>
        ${itemSavings > 0 ? `<div class="flex justify-between font-semibold" style="color: var(--success);"><span>Item Discounts</span><span>−${formatINR(itemSavings)}</span></div>` : ''}
        ${state.appliedCoupon ? `<div class="flex justify-between font-semibold" style="color: var(--accent);"><span>Coupon (${escapeHtml(state.appliedCoupon.code)})</span><span>−${formatINR(couponSavings)}</span></div>` : ''}
        <div class="flex justify-between text-base font-black text-main pt-2 border-t border-themed"><span>Total Payable</span><span>${formatINR(grandTotal)}</span></div>
      </div>
    `;

    list.querySelectorAll('[data-qty-dec]').forEach((btn) => {
      btn.addEventListener('click', () => changeCartQty(Number(btn.getAttribute('data-qty-dec')), -1));
    });
    list.querySelectorAll('[data-qty-inc]').forEach((btn) => {
      btn.addEventListener('click', () => changeCartQty(Number(btn.getAttribute('data-qty-inc')), 1));
    });
    list.querySelectorAll('[data-qty-del]').forEach((btn) => {
      btn.addEventListener('click', () => changeCartQty(Number(btn.getAttribute('data-qty-del')), 0));
    });
  }

  function changeCartQty(productId, delta) {
    let cart = getCart();
    const item = cart.find((i) => i.product_id === productId);
    if (!item) return;
    if (delta === 0) {
      cart = cart.filter((i) => i.product_id !== productId);
    } else {
      const next = item.quantity + delta;
      if (next <= 0) cart = cart.filter((i) => i.product_id !== productId);
      else item.quantity = Math.min(item.stock || 99, next);
    }
    state.appliedCoupon = null;
    saveCart(cart);
    renderCart();
  }

  async function applyCoupon() {
    const code = (el('coupon-input')?.value || '').trim();
    const cart = getCart();
    if (!code) {
      showToast('Enter a discount code first', 'info');
      return;
    }
    if (!cart.length) {
      showToast('Add items to cart before applying a coupon', 'info');
      return;
    }
    try {
      const data = await apiFetch('/api/discounts/validate', {
        method: 'POST',
        body: {
          code,
          items: cart.map((i) => ({ product_id: i.product_id, quantity: i.quantity }))
        }
      });
      state.appliedCoupon = data;
      showToast(`Coupon ${data.code} applied! Saved ${formatINR(data.discount_amount)}`, 'success');
      renderCart();
    } catch (err) {
      state.appliedCoupon = null;
      showToast(err.message, 'error');
      renderCart();
    }
  }

  /* ================= CHECKOUT MODAL ================= */
  function openCheckoutModal() {
    closeCart();
    if (state.user) {
      el('co-name').value = state.user.name || '';
      el('co-email').value = state.user.email || '';
      el('co-contact').value = state.user.contact_no || '';
      el('co-address').value = state.user.address || '';
    }
    el('checkout-modal')?.classList.remove('hidden');
  }
  function closeCheckoutModal() {
    el('checkout-modal')?.classList.add('hidden');
  }

  async function handleCheckoutSubmit(e) {
    e.preventDefault();
    const cart = getCart();
    if (!cart.length) {
      showToast('Your cart is empty', 'error');
      return;
    }
    const contactVal = el('co-contact').value.trim();
    if (!/^\d{1,10}$/.test(contactVal)) {
      showToast('Contact number must be digits only (max 10 digits)', 'error');
      return;
    }

    const submitBtn = el('co-submit-btn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Placing Order...';

    try {
      const data = await apiFetch('/api/orders', {
        method: 'POST',
        body: {
          customer_name: el('co-name').value.trim(),
          customer_email: el('co-email').value.trim(),
          contact_no: contactVal,
          shipping_address: el('co-address').value.trim(),
          payment_method: el('co-payment').value,
          notes: el('co-notes').value.trim(),
          coupon_code: state.appliedCoupon ? state.appliedCoupon.code : '',
          items: cart.map((i) => ({ product_id: i.product_id, quantity: i.quantity }))
        }
      });
      saveCart([]);
      state.appliedCoupon = null;
      if (el('coupon-input')) el('coupon-input').value = '';
      closeCheckoutModal();
      e.target.reset();
      await loadProducts();
      showToast(`Order ${data.order.order_number} placed successfully! Total: ${formatINR(data.order.total_amount)}`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Confirm Order';
    }
  }

  /* ================= AUTH MODAL ================= */
  function openAuthModal(tab = 'login') {
    switchAuthTab(tab);
    el('auth-modal')?.classList.remove('hidden');
  }
  function closeAuthModal() {
    el('auth-modal')?.classList.add('hidden');
  }
  function switchAuthTab(tab) {
    const isLogin = tab === 'login';
    el('auth-login-form')?.classList.toggle('hidden', !isLogin);
    el('auth-register-form')?.classList.toggle('hidden', isLogin);
    el('tab-login')?.classList.toggle('active', isLogin);
    el('tab-register')?.classList.toggle('active', !isLogin);
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: {
          email: el('login-email').value.trim(),
          password: el('login-password').value
        }
      });
      setToken(data.token);
      state.user = data.user;
      closeAuthModal();
      await refreshUser();
      showToast(`Welcome back, ${data.user.name}!`, 'success');
      if (data.user.role === 'admin') {
        showToast('Tip: Click "Admin Panel" in the top bar to manage the store.', 'info');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleRegisterSubmit(e) {
    e.preventDefault();
    const contact = el('reg-contact').value.trim();
    if (!/^\d{1,10}$/.test(contact)) {
      showToast('Contact number must be numeric and max 10 digits.', 'error');
      return;
    }
    try {
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: {
          name: el('reg-name').value.trim(),
          email: el('reg-email').value.trim(),
          contact_no: contact,
          address: el('reg-address').value.trim(),
          password: el('reg-password').value
        }
      });
      setToken(data.token);
      state.user = data.user;
      closeAuthModal();
      e.target.reset();
      await refreshUser();
      showToast(`Account created! Welcome to S. Diy, ${data.user.name}.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  /* ================= MY ORDERS MODAL ================= */
  async function openOrdersModal() {
    el('orders-modal')?.classList.remove('hidden');
    const body = el('my-orders-body');
    body.innerHTML = '<p class="text-sm text-dim py-6 text-center">Loading your orders...</p>';
    try {
      const data = await apiFetch('/api/orders');
      const orders = data.orders || [];
      if (!orders.length) {
        body.innerHTML = '<p class="text-sm text-dim py-8 text-center">You have not placed any orders yet.</p>';
        return;
      }
      body.innerHTML = orders.map((o) => `
        <div class="surface-alt rounded-xl p-4 space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="font-black text-main text-sm">${escapeHtml(o.order_number)}</span>
              <span class="text-xs text-dim ml-2">${formatDate(o.created_at)}</span>
            </div>
            <span class="${statusBadgeClass(o.status)} text-xs font-bold px-2.5 py-1 rounded-full">${escapeHtml(o.status)}</span>
          </div>
          <ul class="text-xs text-sub space-y-1">
            ${(o.items || []).map((it) => `<li>• ${escapeHtml(it.product_name)} × ${it.quantity} — <strong>${formatINR(it.line_total)}</strong></li>`).join('')}
          </ul>
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-themed text-xs">
            <span class="text-dim">${escapeHtml(o.payment_method)} ${o.coupon_code ? `• Coupon: <strong>${escapeHtml(o.coupon_code)}</strong>` : ''}</span>
            <span class="text-sm font-black text-main">Total: ${formatINR(o.total_amount)}</span>
          </div>
        </div>
      `).join('');
    } catch (err) {
      body.innerHTML = `<p class="text-sm text-center py-6" style="color: var(--accent);">${escapeHtml(err.message)}</p>`;
    }
  }

  function bindEvents() {
    // Search & sort
    let searchTimer = null;
    el('search-input')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.searchQuery = e.target.value;
        loadProducts();
      }, 250);
    });
    el('sort-select')?.addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      loadProducts();
    });

    // Cart
    el('btn-open-cart')?.addEventListener('click', openCart);
    el('btn-close-cart')?.addEventListener('click', closeCart);
    el('cart-drawer-backdrop')?.addEventListener('click', (e) => {
      if (e.target === el('cart-drawer-backdrop')) closeCart();
    });
    el('btn-apply-coupon')?.addEventListener('click', applyCoupon);
    el('btn-open-checkout')?.addEventListener('click', openCheckoutModal);

    // Checkout
    el('btn-close-checkout')?.addEventListener('click', closeCheckoutModal);
    el('checkout-modal')?.addEventListener('click', (e) => {
      if (e.target === el('checkout-modal')) closeCheckoutModal();
    });
    el('checkout-form')?.addEventListener('submit', handleCheckoutSubmit);

    // Enforce max 10 digits on contact inputs
    ['reg-contact', 'co-contact'].forEach((id) => {
      el(id)?.addEventListener('input', (e) => {
        e.target.value = e.target.value.replace(/\D/g, '').slice(0, 10);
      });
    });

    // Auth modal
    el('btn-close-auth')?.addEventListener('click', closeAuthModal);
    el('auth-modal')?.addEventListener('click', (e) => {
      if (e.target === el('auth-modal')) closeAuthModal();
    });
    el('tab-login')?.addEventListener('click', () => switchAuthTab('login'));
    el('tab-register')?.addEventListener('click', () => switchAuthTab('register'));
    el('auth-login-form')?.addEventListener('submit', handleLoginSubmit);
    el('auth-register-form')?.addEventListener('submit', handleRegisterSubmit);

    // Orders modal
    el('btn-close-orders')?.addEventListener('click', () => el('orders-modal')?.classList.add('hidden'));
    el('orders-modal')?.addEventListener('click', (e) => {
      if (e.target === el('orders-modal')) el('orders-modal').classList.add('hidden');
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
