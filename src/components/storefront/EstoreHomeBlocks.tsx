/**
 * Config-driven homepage blocks for store-mode accounts.
 *
 * A store can opt in by saving `storeHome` on its restaurant record. When the
 * config is absent the storefront keeps its default homepage, so other stores
 * are unaffected. Products are linked to "collections" through `item.cols`
 * ({ handle: position }) and collection metadata lives in `storeCollections`.
 */
import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, Headphones, RefreshCw, Truck } from 'lucide-react';
import type { MenuItem } from '../../types';

export interface StoreCollectionDef {
  h: string;
  n: string;
  img?: string;
}

export interface StoreNavLink {
  t: string;
  col?: string;
  page?: 'home' | 'recent' | 'trending' | 'all';
  sub?: Array<{ t: string; col: string }>;
  mega?: Array<{ t: string; items: Array<{ t: string; col: string }> }>;
}

export interface StoreCatTile {
  n: string;
  col: string;
  img?: string;
  bg?: string;
}

export type StoreHomeBlock =
  | { type: 'cats'; title: string }
  | { type: 'row'; title: string; col: string; logo?: string; limit?: number }
  | { type: 'trust'; items: Array<{ icon: 'truck' | 'refresh' | 'headset'; t: string; s: string }> }
  | {
      type: 'tiles';
      title: string;
      items: Array<{ t: string; col: string; count?: string; img?: string; bg?: string }>;
    }
  | {
      type: 'brandTabs';
      title: string;
      brands: Array<{ n: string; col: string; img?: string }>;
      limit?: number;
      /** index of the tab selected on load */
      active?: number;
    }
  | {
      type: 'promos';
      items: Array<{
        t: string;
        s?: string;
        col: string;
        img?: string;
        logo?: string;
        bg?: string;
        cta?: string;
      }>;
    }
  | { type: 'stats'; title: string; items: Array<{ v: string; l: string }> };

export interface StoreHomeConfig {
  nav?: StoreNavLink[];
  allCats?: StoreCatTile[];
  blocks?: StoreHomeBlock[];
  footer?: {
    popular?: Array<{ t: string; col: string }>;
    email?: string;
    address?: string;
  };
  /** Announcement bar messages (marquee), each optionally linking to a collection. */
  announce?: Array<{ t: string; col?: string }>;
  /** Home hero banners: desktop + mobile image, linking to a collection. */
  hero?: Array<{ dk: string; mb?: string; col?: string; alt?: string }>;
  /** Header wordmark (Arabic store name next to the round mark). */
  brand?: { ar?: string; logo?: string };
  /** Drawer «هل تحتاج مساعدة؟» contacts. */
  help?: { phone?: string; wa?: string };
}

export function readStoreHomeConfig(rest: any): StoreHomeConfig | null {
  const cfg = rest && typeof rest === 'object' ? rest.storeHome : null;
  if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.blocks) || cfg.blocks.length === 0) {
    return null;
  }
  return cfg as StoreHomeConfig;
}

/** Build handle -> items (sorted by the collection's own position). */
export function buildCollectionItemsMap(items: MenuItem[]): Map<string, MenuItem[]> {
  const buckets = new Map<string, Array<{ it: MenuItem; pos: number }>>();
  for (const it of items) {
    const cols = (it as any).cols;
    if (!cols || typeof cols !== 'object') continue;
    for (const h of Object.keys(cols)) {
      const pos = Number(cols[h]);
      let list = buckets.get(h);
      if (!list) {
        list = [];
        buckets.set(h, list);
      }
      list.push({ it, pos: Number.isFinite(pos) ? pos : 1e9 });
    }
  }
  const out = new Map<string, MenuItem[]>();
  buckets.forEach((list, h) => {
    list.sort((a, b) => a.pos - b.pos);
    out.set(
      h,
      list.map((x) => x.it)
    );
  });
  return out;
}

interface BlocksProps {
  config: StoreHomeConfig;
  colItems: Map<string, MenuItem[]>;
  openCollection: (handle: string) => void;
  renderProductCard: (it: MenuItem, keyPrefix?: string) => React.ReactNode;
}

const ViewAll: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className="mp-sh-viewall" onClick={onClick}>
    <span>عرض الكل</span>
    <ChevronLeft size={14} />
  </button>
);

export const ProductRow: React.FC<{
  items: MenuItem[];
  keyPrefix: string;
  renderProductCard: BlocksProps['renderProductCard'];
}> = ({ items, keyPrefix, renderProductCard }) => {
  const ref = useRef<HTMLDivElement>(null);
  const scrollBy = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: 'smooth' });
  };
  return (
    <div className="mp-sh-row-wrap">
      <div className="mp-sh-row" ref={ref}>
        {items.map((it) => (
          <div className="mp-sh-row-cell" key={`${keyPrefix}_${it.id}`}>
            {renderProductCard(it, keyPrefix)}
          </div>
        ))}
      </div>
      {items.length > 5 && (
        <>
          <button type="button" className="mp-sh-row-arrow is-next" onClick={() => scrollBy(-1)} aria-label="التالي">
            <ChevronLeft size={18} />
          </button>
          <button type="button" className="mp-sh-row-arrow is-prev" onClick={() => scrollBy(1)} aria-label="السابق">
            <ChevronLeft size={18} style={{ transform: 'scaleX(-1)' }} />
          </button>
        </>
      )}
    </div>
  );
};

const BrandTabs: React.FC<{
  block: Extract<StoreHomeBlock, { type: 'brandTabs' }>;
  colItems: Map<string, MenuItem[]>;
  openCollection: (h: string) => void;
  renderProductCard: BlocksProps['renderProductCard'];
  idx: number;
}> = ({ block, colItems, openCollection, renderProductCard, idx }) => {
  const brands = block.brands;
  const [active, setActive] = useState(() => Math.min(Math.max(0, block.active || 0), Math.max(0, brands.length - 1)));
  const current = brands[active];
  if (!current) return null;
  const list = (colItems.get(current.col) || []).slice(0, block.limit || 10);
  return (
    <section className="mp-sh-section mp-bg-container">
      <div className="mp-sh-head">
        <h2>{block.title}</h2>
        <ViewAll onClick={() => openCollection(current.col)} />
      </div>
      <div className="mp-sh-brands" role="tablist">
        {brands.map((b, i) => (
          <button
            key={b.col}
            type="button"
            role="tab"
            aria-selected={i === active}
            className={`mp-sh-brand ${i === active ? 'is-active' : ''}`}
            onClick={() => setActive(i)}
            title={b.n}
          >
            {b.img ? (
              <img src={b.img} alt={b.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
            ) : (
              <b>{b.n}</b>
            )}
          </button>
        ))}
      </div>
      <ProductRow items={list} keyPrefix={`bt${idx}_${current.col}`} renderProductCard={renderProductCard} />
    </section>
  );
};

export const EstoreCatTiles: React.FC<{
  title: string;
  tiles: StoreCatTile[];
  openCollection: (h: string) => void;
}> = ({ title, tiles, openCollection }) => (
  <section className="mp-sh-section mp-bg-container">
    <div className="mp-sh-head">
      <h2>{title}</h2>
    </div>
    <div className="mp-bg-cat-strip">
      {tiles.map((cat) => (
        <button key={cat.col} type="button" className="mp-bg-cat-pill" onClick={() => openCollection(cat.col)}>
          <span className="mp-bg-cat-pill-media" style={{ background: cat.bg || '#eef2f7' }}>
            {cat.img && <img src={cat.img} alt={cat.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />}
          </span>
          <b className="mp-bg-cat-pill-label">{cat.n}</b>
        </button>
      ))}
    </div>
  </section>
);

export const EstoreHomeBlocks: React.FC<BlocksProps> = ({ config, colItems, openCollection, renderProductCard }) => {
  const blocks = useMemo(() => config.blocks || [], [config.blocks]);
  return (
    <>
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'cats':
            return config.allCats && config.allCats.length > 0 ? (
              <EstoreCatTiles key={idx} title={block.title} tiles={config.allCats} openCollection={openCollection} />
            ) : null;

          case 'row': {
            const list = (colItems.get(block.col) || []).slice(0, block.limit || 12);
            if (list.length === 0) return null;
            return (
              <section key={idx} className="mp-sh-section mp-bg-container">
                <div className="mp-sh-head">
                  <h2>
                    {block.title}
                    {block.logo && (
                      <img className="mp-sh-head-logo" src={block.logo} alt="" loading="lazy" referrerPolicy="no-referrer" />
                    )}
                  </h2>
                  <ViewAll onClick={() => openCollection(block.col)} />
                </div>
                <ProductRow items={list} keyPrefix={`row${idx}`} renderProductCard={renderProductCard} />
              </section>
            );
          }

          case 'trust':
            return (
              <section key={idx} className="mp-sh-section mp-bg-container">
                <div className="mp-sh-trust">
                  {block.items.map((t, i) => (
                    <div className="mp-sh-trust-item" key={i}>
                      <span className="mp-sh-trust-ico" aria-hidden>
                        {t.icon === 'truck' ? (
                          <Truck size={24} strokeWidth={1.6} />
                        ) : t.icon === 'refresh' ? (
                          <RefreshCw size={22} strokeWidth={1.6} />
                        ) : (
                          <Headphones size={22} strokeWidth={1.6} />
                        )}
                      </span>
                      <div>
                        <b>{t.t}</b>
                        <span>{t.s}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );

          case 'tiles':
            return (
              <section key={idx} className="mp-sh-section mp-bg-container">
                <div className="mp-sh-head">
                  <h2>{block.title}</h2>
                </div>
                <div className="mp-sh-tiles">
                  {block.items.map((t) => (
                    <button
                      key={t.col + t.t}
                      type="button"
                      className="mp-sh-tile"
                      style={{ background: t.bg || '#eef2f7' }}
                      onClick={() => openCollection(t.col)}
                    >
                      <span className="mp-sh-tile-text">
                        <b>{t.t}</b>
                        <small>{t.count || `${(colItems.get(t.col) || []).length} منتج`}</small>
                      </span>
                      {t.img && (
                        <img src={t.img} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                      )}
                    </button>
                  ))}
                </div>
              </section>
            );

          case 'brandTabs':
            return (
              <BrandTabs
                key={idx}
                idx={idx}
                block={block}
                colItems={colItems}
                openCollection={openCollection}
                renderProductCard={renderProductCard}
              />
            );

          case 'promos':
            return (
              <section key={idx} className="mp-sh-section mp-bg-container">
                <div className="mp-sh-promos">
                  {block.items.map((p, i) => (
                    <div key={i} className="mp-sh-promo" style={{ background: p.bg || '#eef2f7' }}>
                      <div className="mp-sh-promo-text">
                        {p.logo && (
                          <img className="mp-sh-promo-logo" src={p.logo} alt="" loading="lazy" referrerPolicy="no-referrer" />
                        )}
                        <h3>{p.t}</h3>
                        {p.s && <p>{p.s}</p>}
                        <button type="button" className="mp-sh-promo-cta" onClick={() => openCollection(p.col)}>
                          <span>{p.cta || 'تسوّق الآن'}</span>
                          <ArrowLeft size={13} />
                        </button>
                      </div>
                      {p.img && (
                        <span className="mp-sh-promo-media">
                          <img src={p.img} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );

          case 'stats':
            return (
              <section key={idx} className="mp-sh-section mp-bg-container">
                <div className="mp-sh-stats">
                  <h2>{block.title}</h2>
                  <div className="mp-sh-stats-list">
                    {block.items.map((s, i) => (
                      <div key={i} className="mp-sh-stat">
                        <b dir="ltr">{s.v}</b>
                        <span>{s.l}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            );

          default:
            return null;
        }
      })}
    </>
  );
};

/* ------------------------------------------------------------------ */
/* Header / drawer / footer pieces used when a store has storeHome.    */
/* ------------------------------------------------------------------ */

type PageTarget = NonNullable<StoreNavLink['page']>;

export const EstoreAllCatsButton: React.FC<{
  tiles: StoreCatTile[];
  openCollection: (h: string) => void;
  icon: React.ReactNode;
  chevron: React.ReactNode;
}> = ({ tiles, openCollection, icon, chevron }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const onDoc = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  return (
    <div className="mp-sh-allcats" ref={wrapRef}>
      <button
        type="button"
        className={`mp-bg-allcats-btn ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        {icon}
        <span>كل الفئات</span>
        <span className={`mp-sh-chev ${open ? 'is-up' : ''}`}>{chevron}</span>
      </button>
      {open && (
        <div className="mp-sh-allcats-panel">
          {tiles.map((t) => (
            <button
              key={t.col}
              type="button"
              className="mp-sh-allcats-row"
              onClick={() => {
                setOpen(false);
                openCollection(t.col);
              }}
            >
              <span className="mp-sh-mini-ico" style={{ background: t.bg || '#eef2f7' }}>
                {t.img && <img src={t.img} alt="" loading="lazy" referrerPolicy="no-referrer" />}
              </span>
              <span>{t.n}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const EstoreConfigNav: React.FC<{
  nav: StoreNavLink[];
  activeCol: string;
  storePage: string;
  openCollection: (h: string) => void;
  openPage: (p: PageTarget) => void;
  chevron: React.ReactNode;
}> = ({ nav, activeCol, storePage, openCollection, openPage, chevron }) => (
  <nav className="mp-bg-desktop-nav mp-sh-nav" aria-label="التنقل الرئيسي">
    {nav.map((link, i) => {
      const go = () => (link.col ? openCollection(link.col) : openPage(link.page || 'home'));
      const isActive = link.col
        ? activeCol === link.col || Boolean(link.sub?.some((s) => s.col === activeCol))
        : link.page === 'home'
          ? storePage === 'home'
          : storePage === link.page;
      const hasMenu = Boolean(link.sub?.length || link.mega?.length);
      return (
        <div key={i} className={`mp-sh-nav-item ${link.mega?.length ? 'has-mega' : ''}`}>
          <button type="button" className={`mp-bg-nav-link ${isActive ? 'is-active' : ''}`} onClick={go}>
            <span>{link.t}</span>
            {hasMenu && <span className="mp-sh-chev">{chevron}</span>}
          </button>
          {link.sub && link.sub.length > 0 && (
            <div className="mp-sh-dd">
              {link.sub.map((s) => (
                <button key={s.col + s.t} type="button" onClick={() => openCollection(s.col)}>
                  {s.t}
                </button>
              ))}
            </div>
          )}
          {link.mega && link.mega.length > 0 && (
            <div className="mp-sh-mega">
              <div className="mp-bg-container mp-sh-mega-grid">
                {link.mega.map((g) => (
                  <div key={g.t} className="mp-sh-mega-col">
                    <b>{g.t}</b>
                    {g.items.map((s) => (
                      <button key={s.col} type="button" onClick={() => openCollection(s.col)}>
                        {s.t}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    })}
  </nav>
);

export const EstoreConfigDrawerBody: React.FC<{
  config: StoreHomeConfig;
  openCollection: (h: string) => void;
  openPage: (p: PageTarget) => void;
  openFavorites: () => void;
  favCount: number;
  phone?: string;
  phoneHref?: string;
  waHref?: string;
  icons: { chevronDown: React.ReactNode; chevronLeft: React.ReactNode; heart: React.ReactNode; phone: React.ReactNode; wa: React.ReactNode };
}> = ({ config, openCollection, openPage, openFavorites, favCount, phone, phoneHref, waHref, icons }) => {
  const [tab, setTab] = useState<'menu' | 'cats'>('menu');
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  const toggle = (k: string) => setOpenKeys((m) => ({ ...m, [k]: !m[k] }));
  return (
    <div className="mp-sh-drawer">
      <div className="mp-sh-drawer-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'menu'} className={tab === 'menu' ? 'is-active' : ''} onClick={() => setTab('menu')}>
          القائمة
        </button>
        <button type="button" role="tab" aria-selected={tab === 'cats'} className={tab === 'cats' ? 'is-active' : ''} onClick={() => setTab('cats')}>
          الفئات
        </button>
      </div>

      {tab === 'menu' ? (
        <div className="mp-sh-drawer-list">
          {(config.nav || []).map((link, i) => {
            const k = `n${i}`;
            const hasSub = Boolean(link.sub?.length || link.mega?.length);
            if (!hasSub) {
              return (
                <button
                  key={k}
                  type="button"
                  className="mp-sh-drawer-row"
                  onClick={() => (link.col ? openCollection(link.col) : openPage(link.page || 'home'))}
                >
                  <span>{link.t}</span>
                </button>
              );
            }
            return (
              <div key={k} className={`mp-sh-acc ${openKeys[k] ? 'is-open' : ''}`}>
                <button type="button" className="mp-sh-drawer-row" onClick={() => toggle(k)} aria-expanded={Boolean(openKeys[k])}>
                  <span>{link.t}</span>
                  <span className="mp-sh-chev">{icons.chevronDown}</span>
                </button>
                {openKeys[k] && (
                  <div className="mp-sh-acc-body">
                    {(link.sub || []).map((s) => (
                      <button key={s.col + s.t} type="button" className="mp-sh-drawer-sub" onClick={() => openCollection(s.col)}>
                        {s.t}
                      </button>
                    ))}
                    {(link.mega || []).map((g, gi) => {
                      const gk = `${k}g${gi}`;
                      return (
                        <div key={gk} className={`mp-sh-acc is-nested ${openKeys[gk] ? 'is-open' : ''}`}>
                          <button type="button" className="mp-sh-drawer-sub" onClick={() => toggle(gk)} aria-expanded={Boolean(openKeys[gk])}>
                            <span>{g.t}</span>
                            <span className="mp-sh-chev">{icons.chevronDown}</span>
                          </button>
                          {openKeys[gk] && (
                            <div className="mp-sh-acc-body">
                              {g.items.map((s) => (
                                <button key={s.col} type="button" className="mp-sh-drawer-sub is-leaf" onClick={() => openCollection(s.col)}>
                                  {s.t}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          <div className="mp-sh-drawer-actions">
            <button type="button" className="mp-sh-pill" onClick={openFavorites}>
              {icons.heart}
              <span>المفضلة{favCount > 0 ? ` (${favCount})` : ''}</span>
            </button>
          </div>

          {(phoneHref || waHref) && (
            <div className="mp-sh-drawer-help">
              <b>هل تحتاج مساعدة؟</b>
              <div className="mp-sh-help-btns">
                {phoneHref && (
                  <a className="mp-sh-pill" href={phoneHref}>
                    {icons.phone}
                    <span dir="ltr">{phone}</span>
                  </a>
                )}
                {waHref && (
                  <a className="mp-sh-pill is-wa" href={waHref} target="_blank" rel="noopener noreferrer">
                    {icons.wa}
                    <span>واتساب</span>
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="mp-sh-drawer-list">
          {(config.allCats || []).map((t) => (
            <button key={t.col} type="button" className="mp-sh-drawer-row is-cat" onClick={() => openCollection(t.col)}>
              <span className="mp-sh-drawer-cat">
                <span className="mp-sh-mini-ico" style={{ background: t.bg || '#eef2f7' }}>
                  {t.img && <img src={t.img} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                </span>
                <span>{t.n}</span>
              </span>
              <span className="mp-sh-chev">{icons.chevronLeft}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const EstoreConfigFooter: React.FC<{
  config: StoreHomeConfig;
  storeName: string;
  logo?: React.ReactNode;
  phone?: string;
  phoneHref?: string;
  waHref?: string;
  socials: Array<{ key: string; href: string; label: string; icon: React.ReactNode }>;
  openCollection: (h: string) => void;
  openAbout: () => void;
  openPolicies: () => void;
  openAll: () => void;
  openFavorites: () => void;
  icons: { phone: React.ReactNode; wa: React.ReactNode; mail: React.ReactNode; cash: React.ReactNode; chevronDown: React.ReactNode };
}> = ({ config, storeName, logo, phone, phoneHref, waHref, socials, openCollection, openAbout, openPolicies, openAll, openFavorites, icons }) => {
  const [openCol, setOpenCol] = useState<string | null>(null);
  const f = config.footer || {};
  const cols: Array<{ k: string; title: string; body: React.ReactNode }> = [];
  if (f.popular && f.popular.length > 0) {
    cols.push({
      k: 'pop',
      title: 'أشهر التصنيفات',
      body: f.popular.map((p) => (
        <button key={p.col} type="button" onClick={() => openCollection(p.col)}>
          {p.t}
        </button>
      )),
    });
  }
  cols.push({
    k: 'store',
    title: storeName,
    body: (
      <>
        <button type="button" onClick={openAbout}>من نحن ؟</button>
        <button type="button" onClick={openPolicies}>الشحن والتوصيل</button>
        <button type="button" onClick={openPolicies}>سياسة الخصوصية</button>
        <button type="button" onClick={openPolicies}>سياسة الاسترجاع والاستبدال</button>
      </>
    ),
  });
  cols.push({
    k: 'acc',
    title: 'حسابي',
    body: (
      <>
        <button type="button" onClick={openAll}>المتجر</button>
        <button type="button" onClick={openFavorites}>المفضلة</button>
      </>
    ),
  });
  return (
    <footer className="mp-sh-footer">
      <div className="mp-bg-container">
        <div className="mp-sh-footer-grid">
          <div className="mp-sh-footer-brand">
            <div className="mp-sh-footer-logo">
              {logo}
              <b>{storeName}</b>
            </div>
            {(phoneHref || waHref) && <h4>هل تحتاج مساعدة؟</h4>}
            <div className="mp-sh-help-btns">
              {phoneHref && (
                <a className="mp-sh-pill" href={phoneHref}>
                  {icons.phone}
                  <span dir="ltr">{phone}</span>
                </a>
              )}
              {waHref && (
                <a className="mp-sh-pill is-wa" href={waHref} target="_blank" rel="noopener noreferrer">
                  {icons.wa}
                  <span>واتساب</span>
                </a>
              )}
            </div>
            {f.email && (
              <a className="mp-sh-footer-mail" href={`mailto:${f.email}`}>
                {icons.mail}
                <span dir="ltr">{f.email}</span>
              </a>
            )}
          </div>

          {cols.map((c) => (
            <div key={c.k} className={`mp-sh-footer-col ${openCol === c.k ? 'is-open' : ''}`}>
              <button type="button" className="mp-sh-footer-h" onClick={() => setOpenCol((o) => (o === c.k ? null : c.k))}>
                <span>{c.title}</span>
                <span className="mp-sh-chev">{icons.chevronDown}</span>
              </button>
              <div className="mp-sh-footer-links">{c.body}</div>
            </div>
          ))}

          {socials.length > 0 && (
            <div className={`mp-sh-footer-col ${openCol === 'soc' ? 'is-open' : ''}`}>
              <button type="button" className="mp-sh-footer-h" onClick={() => setOpenCol((o) => (o === 'soc' ? null : 'soc'))}>
                <span>تواصل معنا</span>
                <span className="mp-sh-chev">{icons.chevronDown}</span>
              </button>
              <div className="mp-sh-footer-links">
                <div className="mp-sh-socials">
                  {socials.map((s) => (
                    <a key={s.key} href={s.href} target="_blank" rel="noopener noreferrer" aria-label={s.label} title={s.label}>
                      {s.icon}
                    </a>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="mp-sh-footer-bottom">
          <span className="mp-sh-cod">
            {icons.cash}
            <span>الدفع عند الاستلام</span>
          </span>
          <p>
            {storeName}
            {f.address ? ` — ${f.address}` : ''} — جميع الحقوق محفوظة
          </p>
        </div>
      </div>
    </footer>
  );
};
