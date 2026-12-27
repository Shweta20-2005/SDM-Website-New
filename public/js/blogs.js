/* Technical Blogs page logic for S. Diy */
(function () {
  'use strict';

  const { escapeHtml, formatDate, apiFetch, showToast } = window.MRDIY;
  let allBlogs = [];

  async function init() {
    const params = new URLSearchParams(window.location.search);
    const slug = params.get('slug');

    try {
      const data = await apiFetch('/api/blogs');
      allBlogs = data.blogs || [];
      renderBlogList();
      if (slug) {
        const match = allBlogs.find((b) => b.slug === slug);
        if (match) showArticle(match, false);
      }
    } catch (err) {
      document.getElementById('blogs-grid').innerHTML = `<div class="col-span-full py-12 text-center text-sub">${escapeHtml(err.message)}</div>`;
    }

    document.getElementById('btn-back-to-list')?.addEventListener('click', () => {
      document.getElementById('article-reader')?.classList.add('hidden');
      document.getElementById('blogs-listing-section')?.classList.remove('hidden');
      document.title = 'Technical Blogs & DIY Engineering Guides | S. Diy';
      history.pushState({}, '', '/blogs.html');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  function renderBlogList() {
    const grid = document.getElementById('blogs-grid');
    if (!grid) return;

    grid.innerHTML = allBlogs.map((b) => `
      <article class="product-card flex flex-col">
        <button type="button" data-read-slug="${escapeHtml(b.slug)}" class="block overflow-hidden w-full text-left cursor-pointer" style="aspect-ratio: 16/9;">
          <img src="${escapeHtml(b.image_url)}" alt="${escapeHtml(b.title)}" loading="lazy" class="w-full h-full object-cover transition-transform duration-300 hover:scale-105" />
        </button>
        <div class="p-6 flex flex-col flex-1">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs mb-3">
            <span class="badge-soft px-3 py-1 rounded-full font-bold">${escapeHtml(b.category)}</span>
            <span class="text-dim font-medium">${escapeHtml(b.read_time)} · ${formatDate(b.published_at)}</span>
          </div>
          <h2 class="text-xl font-extrabold text-main leading-snug mb-2">
            <button type="button" data-read-slug="${escapeHtml(b.slug)}" class="text-left hover:underline cursor-pointer">${escapeHtml(b.title)}</button>
          </h2>
          <p class="text-sm text-sub leading-relaxed mb-5 flex-1">${escapeHtml(b.excerpt)}</p>
          <div class="flex items-center justify-between gap-2 pt-4 border-t border-themed">
            <span class="text-xs font-semibold text-dim">${escapeHtml(b.author)}</span>
            <button type="button" data-read-slug="${escapeHtml(b.slug)}" class="btn-brand px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer">
              Read Article →
            </button>
          </div>
        </div>
      </article>
    `).join('');

    grid.querySelectorAll('[data-read-slug]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slug = btn.getAttribute('data-read-slug');
        const found = allBlogs.find((x) => x.slug === slug);
        if (found) showArticle(found, true);
      });
    });
  }

  function showArticle(blog, pushUrl) {
    document.getElementById('blogs-listing-section')?.classList.add('hidden');
    const reader = document.getElementById('article-reader');
    if (!reader) return;
    reader.classList.remove('hidden');

    document.getElementById('art-category').textContent = blog.category;
    document.getElementById('art-meta').textContent = `${blog.read_time} · Published ${formatDate(blog.published_at)}`;
    document.getElementById('art-title').textContent = blog.title;
    document.getElementById('art-author').textContent = `By ${blog.author}`;
    const img = document.getElementById('art-image');
    img.src = blog.image_url;
    img.alt = blog.title;
    document.getElementById('art-content').innerHTML = blog.content;

    // Keywords tags
    const tagsWrap = document.getElementById('art-keywords');
    if (tagsWrap) {
      const kws = String(blog.meta_keywords || '').split(',').map((s) => s.trim()).filter(Boolean);
      tagsWrap.innerHTML = kws.map((k) => `<span class="surface-alt text-xs font-semibold text-sub px-3 py-1 rounded-full">#${escapeHtml(k)}</span>`).join('');
    }

    // Dynamic SEO meta update
    document.title = `${blog.title} | S. Diy Tech Blog`;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', blog.excerpt);
    const metaKw = document.querySelector('meta[name="keywords"]');
    if (metaKw && blog.meta_keywords) metaKw.setAttribute('content', blog.meta_keywords);

    // Inject BlogPosting JSON-LD for active article
    let ld = document.getElementById('dynamic-blog-jsonld');
    if (!ld) {
      ld = document.createElement('script');
      ld.id = 'dynamic-blog-jsonld';
      ld.type = 'application/ld+json';
      document.head.appendChild(ld);
    }
    ld.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: blog.title,
      description: blog.excerpt,
      image: new URL(blog.image_url, window.location.origin).href,
      author: { '@type': 'Person', name: blog.author },
      publisher: { '@type': 'Organization', name: 'S. Diy' },
      datePublished: blog.published_at,
      keywords: blog.meta_keywords
    });

    if (pushUrl) {
      history.pushState({ slug: blog.slug }, '', `/blogs.html?slug=${encodeURIComponent(blog.slug)}`);
    }

    const shareBtn = document.getElementById('btn-copy-article-link');
    if (shareBtn) {
      shareBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          showToast('Article link copied!', 'success');
        } catch {
          showToast('Copy from the address bar to share.', 'info');
        }
      };
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
