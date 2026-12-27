/* Admin Dashboard logic for S. Diy */
(function () {
  'use strict';

  const {
    escapeHtml, formatINR, formatDate, apiFetch, getCurrentUser,
    setToken, logoutUser, showToast, statusBadgeClass
  } = window.MRDIY;

  const state = {
    user: null,
    categories: [],
    products: [],
    discounts: [],
    orders: [],
    users: [],
    activeTab: 'dashboard',
    adminOrderDraft: []
  };

  function el(id) { return document.getElementById(id); }

  async function init() {
    bindStaticEvents();
    const user = await getCurrentUser();
    if (user && user.role === 'admin') {
      state.user = user;
      showAdminApp();
      await loadAllData();
    } else {
      showLoginGate();
    }
  }

  function showLoginGate() {
    el('admin-login-gate')?.classList.remove('hidden');
    el('admin-app')?.classList.add('hidden');
  }

  function showAdminApp() {
    el('admin-login-gate')?.classList.add('hidden');
    el('admin-app')?.classList.remove('hidden');
    const who = el('admin-user-label');
    if (who && state.user) who.textContent = state.user.email;
  }

  async function loadAllData() {
    try {
      const [statsRes, catRes, prodRes, discRes, ordRes, usrRes] = await Promise.all([
        apiFetch('/api/admin/stats'),
        apiFetch('/api/categories'),
        apiFetch('/api/products'),
        apiFetch('/api/admin/discounts'),
        apiFetch('/api/admin/orders'),
        apiFetch('/api/admin/users')
      ]);

      state.categories = catRes.categories || [];
      state.products = prodRes.products || [];
      state.discounts = discRes.discounts || [];
      state.orders = ordRes.orders || [];
      state.users = usrRes.users || [];

      renderStats(statsRes.stats || {});
      renderCategorySelects();
      renderCategoriesTable();
      renderProductsTable();
      renderDiscountsTable();
      renderOrdersTable();
      renderPlaceOrderSelectors();
      renderAdminDraftOrder();
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        showLoginGate();
      }
      showToast(err.message, 'error');
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-admin-tab') === tabName);
    });
    document.querySelectorAll('[data-admin-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.getAttribute('data-admin-panel') !== tabName);
    });
  }

  function renderStats(stats) {
    el('stat-revenue').textContent = formatINR(stats.revenue || 0);
    el('stat-orders').textContent = String(stats.orders || 0);
    el('stat-pending').textContent = `${stats.pendingOrders || 0} pending`;
    el('stat-products').textContent = String(stats.products || 0);
    el('stat-categories').textContent = String(stats.categories || 0);
    el('stat-discounts').textContent = String(stats.activeDiscounts || 0);

    const recentWrap = el('dashboard-recent-orders');
    if (recentWrap) {
      const recent = state.orders.slice(0, 5);
      if (!recent.length) {
        recentWrap.innerHTML = '<p class="text-sm text-dim py-6 text-center">No orders yet.</p>';
      } else {
        recentWrap.innerHTML = `
          <table class="table-themed">
            <thead>
              <tr><th>Order #</th><th>Customer</th><th>Total</th><th>Status</th><th>Date</th></tr>
            </thead>
            <tbody>
              ${recent.map((o) => `
                <tr>
                  <td class="font-bold">${escapeHtml(o.order_number)}</td>
                  <td>${escapeHtml(o.customer_name)}</td>
                  <td class="font-bold">${formatINR(o.total_amount)}</td>
                  <td><span class="${statusBadgeClass(o.status)} text-xs font-bold px-2.5 py-1 rounded-full">${escapeHtml(o.status)}</span></td>
                  <td class="text-dim text-xs">${formatDate(o.created_at)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
    }
  }

  function renderCategorySelects() {
    const prodCat = el('prod-category');
    if (prodCat) {
      prodCat.innerHTML = state.categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    }
    const discCat = el('disc-category');
    if (discCat) {
      discCat.innerHTML = `<option value="">All Categories (Sitewide)</option>` +
        state.categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
    }
  }

  /* ================= 1. CATEGORIES ================= */
  function renderCategoriesTable() {
    const tbody = el('categories-tbody');
    if (!tbody) return;
    tbody.innerHTML = state.categories.map((c) => `
      <tr>
        <td class="font-bold">
          <div class="flex items-center gap-3">
            <img src="${escapeHtml(c.image_url || '/images/cat-hardware.svg')}" alt="" class="w-10 h-10 rounded-lg object-cover border border-themed" />
            <span>${escapeHtml(c.name)}</span>
          </div>
        </td>
        <td class="text-dim text-xs font-mono">${escapeHtml(c.slug)}</td>
        <td class="text-sub text-xs max-w-xs">${escapeHtml(c.description || '-')}</td>
        <td class="font-semibold">${c.product_count || 0}</td>
        <td>
          <button type="button" data-del-cat="${c.id}" class="text-xs font-bold hover:underline cursor-pointer" style="color: var(--accent);">Delete</button>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-del-cat]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.getAttribute('data-del-cat'));
        if (!confirm('Delete this category?')) return;
        try {
          await apiFetch(`/api/admin/categories/${id}`, { method: 'DELETE' });
          showToast('Category deleted', 'success');
          await loadAllData();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  async function handleAddCategory(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/categories', {
        method: 'POST',
        body: {
          name: el('cat-name').value.trim(),
          description: el('cat-desc').value.trim(),
          image_url: el('cat-image').value
        }
      });
      e.target.reset();
      showToast('Category added!', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  /* ================= 2. ITEMS & PRICES ================= */
  function renderProductsTable() {
    const tbody = el('products-tbody');
    if (!tbody) return;
    tbody.innerHTML = state.products.map((p) => `
      <tr>
        <td>
          <div class="flex items-center gap-3">
            <img src="${escapeHtml(p.image_url || '/images/cat-hardware.svg')}" alt="" class="w-11 h-11 rounded-lg object-cover border border-themed shrink-0" />
            <div>
              <div class="font-bold text-main text-sm">${escapeHtml(p.name)}</div>
              <div class="text-xs text-dim">${escapeHtml(p.sku || '')} · ${escapeHtml(p.category_name)}</div>
            </div>
          </div>
        </td>
        <td class="font-semibold">${formatINR(p.price)}</td>
        <td>${p.discount_percent > 0 ? `<span class="badge-discount text-xs font-bold px-2 py-0.5 rounded-full">-${p.discount_percent}%</span>` : '<span class="text-dim text-xs">0%</span>'}</td>
        <td class="font-black">${formatINR(p.final_price)}</td>
        <td class="font-semibold ${p.stock <= 5 ? 'text-amber-600' : ''}">${p.stock}</td>
        <td>
          <div class="flex items-center gap-3">
            <button type="button" data-edit-prod="${p.id}" class="text-xs font-bold text-main hover:underline cursor-pointer">Edit Price/Disc</button>
            <button type="button" data-del-prod="${p.id}" class="text-xs font-bold hover:underline cursor-pointer" style="color: var(--accent);">Delete</button>
          </div>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-edit-prod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = state.products.find((x) => x.id === Number(btn.getAttribute('data-edit-prod')));
        if (!p) return;
        el('edit-prod-id').value = String(p.id);
        el('edit-prod-name').value = p.name;
        el('edit-prod-price').value = String(p.price);
        el('edit-prod-disc').value = String(p.discount_percent);
        el('edit-prod-stock').value = String(p.stock);
        el('edit-product-modal')?.classList.remove('hidden');
      });
    });

    tbody.querySelectorAll('[data-del-prod]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.getAttribute('data-del-prod'));
        if (!confirm('Delete this item permanently?')) return;
        try {
          await apiFetch(`/api/admin/products/${id}`, { method: 'DELETE' });
          showToast('Product deleted', 'success');
          await loadAllData();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  async function handleAddProduct(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/products', {
        method: 'POST',
        body: {
          name: el('prod-name').value.trim(),
          category_id: Number(el('prod-category').value),
          sku: el('prod-sku').value.trim(),
          price: Number(el('prod-price').value),
          discount_percent: Number(el('prod-disc').value || 0),
          stock: Number(el('prod-stock').value || 0),
          image_url: el('prod-image').value.trim(),
          description: el('prod-desc').value.trim(),
          is_featured: el('prod-featured').checked
        }
      });
      e.target.reset();
      showToast('Item & price added to store!', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleUpdateProduct(e) {
    e.preventDefault();
    const id = Number(el('edit-prod-id').value);
    try {
      await apiFetch(`/api/admin/products/${id}`, {
        method: 'PUT',
        body: {
          name: el('edit-prod-name').value.trim(),
          price: Number(el('edit-prod-price').value),
          discount_percent: Number(el('edit-prod-disc').value || 0),
          stock: Number(el('edit-prod-stock').value || 0)
        }
      });
      el('edit-product-modal')?.classList.add('hidden');
      showToast('Item updated successfully!', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  /* ================= 3. DISCOUNTS ================= */
  function renderDiscountsTable() {
    const tbody = el('discounts-tbody');
    if (!tbody) return;
    tbody.innerHTML = state.discounts.map((d) => {
      const valueText = d.discount_type === 'percent' ? `${d.discount_value}%` : formatINR(d.discount_value);
      return `
        <tr>
          <td><span class="btn-brand text-xs px-2.5 py-1 rounded-lg font-black tracking-wide">${escapeHtml(d.code)}</span></td>
          <td>
            <div class="font-bold text-sm">${escapeHtml(d.title)}</div>
            <div class="text-xs text-dim">${escapeHtml(d.category_name || 'All Categories')}</div>
          </td>
          <td class="font-black">${escapeHtml(valueText)}</td>
          <td class="text-sub">${formatINR(d.min_order_amount)}</td>
          <td class="text-xs text-dim">${escapeHtml(d.valid_until || 'No expiry')}</td>
          <td>
            <button type="button" data-toggle-disc="${d.id}" data-active="${d.is_active ? 1 : 0}" class="${d.is_active ? 'badge-success' : 'surface-alt text-dim'} text-xs font-bold px-2.5 py-1 rounded-full cursor-pointer">
              ${d.is_active ? 'Active' : 'Paused'}
            </button>
          </td>
          <td>
            <button type="button" data-del-disc="${d.id}" class="text-xs font-bold hover:underline cursor-pointer" style="color: var(--accent);">Delete</button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-toggle-disc]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.getAttribute('data-toggle-disc'));
        const nextActive = btn.getAttribute('data-active') !== '1';
        try {
          await apiFetch(`/api/admin/discounts/${id}`, { method: 'PUT', body: { is_active: nextActive } });
          showToast(`Discount ${nextActive ? 'activated' : 'paused'}`, 'info');
          await loadAllData();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    tbody.querySelectorAll('[data-del-disc]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.getAttribute('data-del-disc'));
        if (!confirm('Delete this discount code?')) return;
        try {
          await apiFetch(`/api/admin/discounts/${id}`, { method: 'DELETE' });
          showToast('Discount deleted', 'success');
          await loadAllData();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  async function handleAddDiscount(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/discounts', {
        method: 'POST',
        body: {
          code: el('disc-code').value.trim().toUpperCase(),
          title: el('disc-title').value.trim(),
          description: el('disc-desc').value.trim(),
          discount_type: el('disc-type').value,
          discount_value: Number(el('disc-value').value),
          min_order_amount: Number(el('disc-min').value || 0),
          category_id: el('disc-category').value ? Number(el('disc-category').value) : null,
          valid_until: el('disc-valid').value || null
        }
      });
      e.target.reset();
      showToast('Discount coupon created!', 'success');
      await loadAllData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  /* ================= 4. VIEW & PLACE ORDERS ================= */
  function renderOrdersTable() {
    const tbody = el('orders-tbody');
    if (!tbody) return;
    if (!state.orders.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="text-center text-dim py-8">No orders placed yet.</td></tr>';
      return;
    }

    const statuses = ['Pending', 'Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'];
    tbody.innerHTML = state.orders.map((o) => `
      <tr>
        <td>
          <div class="font-black text-sm">${escapeHtml(o.order_number)}</div>
          <div class="text-[11px] text-dim">${formatDate(o.created_at)} · by ${escapeHtml(o.placed_by_role)}</div>
        </td>
        <td>
          <div class="font-bold text-sm">${escapeHtml(o.customer_name)}</div>
          <div class="text-xs text-dim">${escapeHtml(o.customer_email)} · ${escapeHtml(o.contact_no)}</div>
          <div class="text-[11px] text-dim truncate max-w-[200px]">${escapeHtml(o.shipping_address)}</div>
        </td>
        <td>
          <ul class="text-xs text-sub space-y-0.5 max-w-[220px]">
            ${(o.items || []).map((i) => `<li class="truncate">• ${escapeHtml(i.product_name)} ×${i.quantity}</li>`).join('')}
          </ul>
        </td>
        <td class="text-xs">
          ${o.coupon_code ? `<span class="badge-soft px-2 py-0.5 rounded-full font-bold">${escapeHtml(o.coupon_code)}</span><div class="text-dim mt-0.5">−${formatINR(o.coupon_discount)}</div>` : '<span class="text-dim">—</span>'}
        </td>
        <td class="font-black text-sm">${formatINR(o.total_amount)}</td>
        <td>
          <select data-order-status="${o.id}" class="input-themed py-1.5 px-2 text-xs font-semibold w-auto">
            ${statuses.map((s) => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </td>
        <td class="text-xs text-sub">${escapeHtml(o.payment_method)}</td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-order-status]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const orderId = Number(sel.getAttribute('data-order-status'));
        const nextStatus = sel.value;
        try {
          await apiFetch(`/api/admin/orders/${orderId}/status`, {
            method: 'PUT',
            body: { status: nextStatus }
          });
          showToast(`Order status updated to ${nextStatus}`, 'success');
          await loadAllData();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function renderPlaceOrderSelectors() {
    const userSel = el('ao-user-select');
    if (userSel) {
      userSel.innerHTML = `<option value="">-- Walk-in / Manual Customer --</option>` +
        state.users.map((u) => `<option value="${u.id}">${escapeHtml(u.name)} (${escapeHtml(u.email)})</option>`).join('');
    }
    const prodSel = el('ao-product-select');
    if (prodSel) {
      prodSel.innerHTML = state.products.map((p) => `
        <option value="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
          ${escapeHtml(p.name)} — ${formatINR(p.final_price)} (${p.stock} left)
        </option>
      `).join('');
    }
  }

  function renderAdminDraftOrder() {
    const list = el('ao-draft-items');
    const totalEl = el('ao-draft-total');
    if (!list || !totalEl) return;

    if (!state.adminOrderDraft.length) {
      list.innerHTML = '<p class="text-xs text-dim py-3 text-center">No items added to this order yet.</p>';
      totalEl.textContent = formatINR(0);
      return;
    }

    let total = 0;
    list.innerHTML = state.adminOrderDraft.map((item) => {
      const sub = item.final_price * item.quantity;
      total += sub;
      return `
        <div class="flex items-center justify-between gap-2 text-xs py-2 border-b border-themed">
          <div class="min-w-0 flex-1">
            <div class="font-bold text-main truncate">${escapeHtml(item.name)}</div>
            <div class="text-dim">${formatINR(item.final_price)} × ${item.quantity} = <strong>${formatINR(sub)}</strong></div>
          </div>
          <button type="button" data-rm-draft="${item.product_id}" class="font-bold hover:underline cursor-pointer" style="color: var(--accent);">Remove</button>
        </div>
      `;
    }).join('');
    totalEl.textContent = formatINR(total);

    list.querySelectorAll('[data-rm-draft]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-rm-draft'));
        state.adminOrderDraft = state.adminOrderDraft.filter((i) => i.product_id !== id);
        renderAdminDraftOrder();
      });
    });
  }

  async function handleAdminPlaceOrder(e) {
    e.preventDefault();
    if (!state.adminOrderDraft.length) {
      showToast('Add at least one product to the order.', 'error');
      return;
    }
    const contact = el('ao-contact').value.trim();
    if (!/^\d{1,10}$/.test(contact)) {
      showToast('Contact number must be digits only (max 10 digits).', 'error');
      return;
    }
    try {
      const data = await apiFetch('/api/admin/orders', {
        method: 'POST',
        body: {
          user_id: el('ao-user-select').value ? Number(el('ao-user-select').value) : null,
          customer_name: el('ao-name').value.trim(),
          customer_email: el('ao-email').value.trim(),
          contact_no: contact,
          shipping_address: el('ao-address').value.trim(),
          coupon_code: el('ao-coupon').value.trim(),
          payment_method: el('ao-payment').value,
          status: el('ao-status').value,
          notes: el('ao-notes').value.trim(),
          items: state.adminOrderDraft.map((i) => ({ product_id: i.product_id, quantity: i.quantity }))
        }
      });
      state.adminOrderDraft = [];
      e.target.reset();
      showToast(`Admin order ${data.order.order_number} placed (${formatINR(data.order.total_amount)})!`, 'success');
      await loadAllData();
      switchTab('orders');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function bindStaticEvents() {
    // Admin login form
    el('admin-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const data = await apiFetch('/api/auth/login', {
          method: 'POST',
          body: {
            email: el('admin-login-email').value.trim(),
            password: el('admin-login-password').value
          }
        });
        if (data.user.role !== 'admin') {
          showToast('This account does not have admin access.', 'error');
          return;
        }
        setToken(data.token);
        state.user = data.user;
        showAdminApp();
        await loadAllData();
        showToast('Signed in to S. Diy Admin Panel', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el('btn-admin-logout')?.addEventListener('click', async () => {
      await logoutUser();
      state.user = null;
      showLoginGate();
      showToast('Logged out of Admin Panel', 'info');
    });

    // Tab navigation
    document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-admin-tab')));
    });

    // Forms
    el('add-category-form')?.addEventListener('submit', handleAddCategory);
    el('add-product-form')?.addEventListener('submit', handleAddProduct);
    el('edit-product-form')?.addEventListener('submit', handleUpdateProduct);
    el('btn-close-edit-prod')?.addEventListener('click', () => el('edit-product-modal')?.classList.add('hidden'));
    el('add-discount-form')?.addEventListener('submit', handleAddDiscount);
    el('admin-place-order-form')?.addEventListener('submit', handleAdminPlaceOrder);

    el('ao-contact')?.addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 10);
    });

    el('ao-user-select')?.addEventListener('change', (e) => {
      const uid = Number(e.target.value);
      const u = state.users.find((x) => x.id === uid);
      if (u) {
        el('ao-name').value = u.name;
        el('ao-email').value = u.email;
        el('ao-contact').value = u.contact_no;
        el('ao-address').value = u.address;
      }
    });

    el('btn-ao-add-item')?.addEventListener('click', () => {
      const pid = Number(el('ao-product-select').value);
      const qty = Math.max(1, Number(el('ao-qty').value || 1));
      const prod = state.products.find((p) => p.id === pid);
      if (!prod) return;
      if (qty > prod.stock) {
        showToast(`Only ${prod.stock} unit(s) available`, 'error');
        return;
      }
      const existing = state.adminOrderDraft.find((i) => i.product_id === pid);
      if (existing) existing.quantity = Math.min(prod.stock, existing.quantity + qty);
      else state.adminOrderDraft.push({ product_id: prod.id, name: prod.name, final_price: prod.final_price, quantity: qty });
      renderAdminDraftOrder();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
