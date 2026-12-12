'use strict';
/** Presentation only: exact local art or original thumbnails, with type icons as fallback. */
const Visuals = (() => {
  const art = typeof ITEM_IMAGES !== 'undefined' ? ITEM_IMAGES : {};
  const urls = typeof ITEM_URLS !== 'undefined' ? ITEM_URLS : {};
  const mirrors = typeof ITEM_MIRRORS !== 'undefined' ? ITEM_MIRRORS : {};
  const dictionary =
    typeof Dictionary !== 'undefined' ? Dictionary : require('./catalog.js');
  const thumbnails =
    typeof ItemThumbnails !== 'undefined' ? ItemThumbnails : require('./item-thumbnails.js');
  // Original 24px outline pictograms, one weight and one coordinate grid.
  const paths = {
    person:
      '<circle cx="12" cy="7" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3M8 21h8"/>',
    equipment:
      '<path d="m5 3 6 6-2 2-6-6V3h2Zm4 8 8 8M14 17l3-3M16 20l4-4M14 4l7 3v5c0 4-4 7-7 8M17 8v4"/>',
    armor:
      '<path d="M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6l-8-3Zm-4 9 3 3 5-6"/>',
    battle:
      '<path d="m3 3 6 1 12 16-2 2L4 9 3 3Zm18 0-6 1-4 6M8 14l-5 6 2 2 5-6M3 16l5 5M16 21l5-5"/>',
    bowl: '<path d="M3 12h18a9 9 0 0 1-18 0ZM6 22h12M8 3c-3 3 3 3 0 6M15 3c-3 3 3 3 0 6"/>',
    potion:
      '<path d="M9 3h6M10 3v5L5 17a3 3 0 0 0 3 4h8a3 3 0 0 0 3-4l-5-9V3M7 15h10"/><circle cx="11" cy="18" r=".5"/>',
    chair: '<path d="M6 12V4h12v8M4 12h16v5H4zM6 17v4M18 17v4M10 4v8M14 4v8"/>',
    sofa: '<path d="M5 10V5h14v5M3 10h4v5h10v-5h4v9H3V10ZM5 19v2M19 19v2"/>',
    flower:
      '<path d="M12 14v8M12 19c-4 0-5-3-5-3M12 20c4 0 5-3 5-3M12 4c-5-5-9 2-4 4-5 3 0 9 4 4 4 5 9-1 4-4 5-2 1-9-4-4Z"/>',
    music:
      '<path d="M9 17V5l11-2v12M9 9l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/>',
    paw: '<ellipse cx="6" cy="8" rx="2" ry="3"/><ellipse cx="18" cy="8" rx="2" ry="3"/><ellipse cx="10" cy="4" rx="1.6" ry="2"/><ellipse cx="14" cy="4" rx="1.6" ry="2"/><path d="M7 14c2-6 8-6 10 0 5 7-2 8-5 5-3 3-10 2-5-5Z"/>',
    gem: '<path d="m3 8 4-5h10l4 5-9 13L3 8Zm0 0h18M7 3l5 18 5-18"/>',
    book: '<path d="M3 4c4-1 6 0 9 2 3-2 5-3 9-2v16c-4-1-6 0-9 2-3-2-5-3-9-2V4Zm9 2v16M6 8l3 1M15 9l3-1"/>',
    drop: '<path d="M12 2S4 11 4 15a8 8 0 0 0 16 0c0-4-8-13-8-13Z M8 15a4 4 0 0 0 4 4"/>',
    skip: '<path d="m5 5 10 7L5 19V5ZM19 5v14"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    scan: '<path d="M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5M6 12h12M8 8h8M8 16h6"/>',
    coins:
      '<ellipse cx="9" cy="6" rx="6" ry="3"/><path d="M3 6v8c0 4 12 4 12 0V6M3 10c0 4 12 4 12 0M18 9c4 0 4 4 0 5M18 14c4 0 4 4 0 5M18 19v-9"/>',
    tag: '<path d="M3 3h8l10 10-8 8L3 11V3Z"/><circle cx="7" cy="7" r="1"/>',
    gift: '<path d="M3 8h18v5H3zM5 13v8h14v-8M12 8v13M12 8c-10 0-8-9-3-5l3 5Zm0 0c10 0 8-9 3-5l-3 5Z"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
    screen:
      '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 22h8M12 17v5M7 9h10m-3-3 3 3-3 3"/>',
    archive: '<path d="M3 3h18v5H3zM5 8v13h14V8M9 12h6"/>',
  };
  const styles = {
    find_npc: ['person', 'jade'],
    battle: ['battle', 'rose'],
    capture: ['paw', 'ochre'],
    equip60: ['equipment', 'slate', '60'],
    equip70: ['equipment', 'slate', '70'],
    equip80: ['equipment', 'slate', '80'],
    food_drug: ['bowl', 'ochre'],
    food_3: ['bowl', 'ochre'],
    drug_3: ['potion', 'jade'],
    furniture1: ['chair', 'wood'],
    furniture2: ['sofa', 'wood'],
    flower: ['flower', 'rose'],
    instrument: ['music', 'indigo'],
    variant_nonspecific: ['paw', 'indigo'],
    variant_specific: ['paw', 'rose'],
    variant_substitute: ['paw', 'slate'],
    beast_book: ['book', 'ochre'],
    gem: ['gem', 'indigo'],
    c66: ['drop', 'jade'],
    skip: ['skip', 'slate'],
    武器: ['equipment', 'slate'],
    防具: ['armor', 'jade'],
    烹饪: ['bowl', 'ochre'],
    一级药: ['potion', 'jade'],
    二级药: ['potion', 'jade'],
    三级药: ['potion', 'jade'],
    一级家具: ['chair', 'wood'],
    二级家具: ['sofa', 'wood'],
    家具: ['sofa', 'wood'],
    花卉: ['flower', 'rose'],
    乐器: ['music', 'indigo'],
    召唤兽: ['paw', 'ochre'],
    变异召唤兽: ['paw', 'indigo'],
    宝石: ['gem', 'indigo'],
    兽诀: ['book', 'ochre'],
    金柳露: ['drop', 'jade'],
    NPC: ['person', 'jade'],
    符石: ['gem', 'indigo'],
    灵石: ['gem', 'indigo'],
    暗器: ['equipment', 'slate'],
    打造原料: ['archive', 'wood'],
    装备图鉴: ['book', 'slate'],
    剧情道具: ['archive', 'ochre'],
    儿童用品: ['gift', 'rose'],
    帮派商品: ['archive', 'wood'],
    渔类道具: ['drop', 'slate'],
    杂物: ['archive', 'slate'],
    其他: ['archive', 'slate'],
  };
  function style(type) {
    const split = /^(weapon|armor)(60|70|80)(?:_3)?$/.exec(type);
    if (split)
      return split[1] === 'armor'
        ? ['armor', 'jade', split[2]]
        : ['equipment', 'slate', split[2]];
    return (
      styles[type] || styles[type?.replace(/_3$/, '')] || ['archive', 'slate']
    );
  }
  function icon(name, className = '') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.65',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      focusable: 'false',
      class: 'ui-icon ' + className,
    }))
      svg.setAttribute(key, value);
    svg.innerHTML = paths[name] || paths.archive;
    return svg;
  }
  function typeIcon(type) {
    const [shape, tone, level] = style(type),
      host = document.createElement('span');
    host.className = 'type-icon tone-' + tone;
    host.dataset.type = type || 'other';
    host.setAttribute('aria-hidden', 'true');
    host.append(icon(shape));
    if (level) {
      const badge = document.createElement('small');
      badge.dataset.level = level;
      host.append(badge);
    }
    return host;
  }
  function typeLabel(type, label) {
    const host = document.createElement('span');
    host.className = 'type-label';
    host.append(typeIcon(type), document.createTextNode(label));
    return host;
  }
  function imageFor(name) {
    // Do not fuzzy-match illustration identity, even if recognition offers a candidate.
    const key = String(name || '').trim();
    const url = urls[key];
    if (typeof url === 'string' && /^https:\/\/(?:xyq\.163\.com|(?:nie|xyq)\.res\.netease\.com)\//.test(url)) {
      const mirror = mirrors[key];
      if (typeof mirror === 'string' && /^https:\/\/pub-[a-f0-9]{32}\.r2\.dev\/items\/v1\/[a-f0-9]{32}\.(jpg|gif|png)$/.test(mirror))
        return { path: mirror, backup: url };
      return { path: url };
    }
    const value = art[key];
    return value &&
      /^assets\/items-v15\/[a-f0-9]{20}\.(png|jpg|gif|webp)$/.test(value.path)
      ? value
      : null;
  }
  function media(name, type, { size = 'normal', lazy = true, entry } = {}) {
    const host = document.createElement('span');
    host.className = 'item-media media-' + size;
    host.dataset.name = name || '';
    const row = type === 'NPC' || !name ? null : (entry === undefined ? dictionary.lookup(name) : entry);
    const thumbnail = row?.name === name ? thumbnails.render(row) : null;
    const fallback = thumbnail ? 'illustrated' : 'fallback';
    host.dataset.imageState = fallback;
    host.title = thumbnail ? '自绘缩略图 · ' + name : '类型图标';
    host.append(thumbnail || typeIcon(type));
    const image = type === 'NPC' ? null : imageFor(name);
    if (image) {
      const img = document.createElement('img');
      img.width = 48;
      img.height = 48;
      img.alt = name + '（官网物品图）';
      img.referrerPolicy = 'no-referrer';
      img.loading = lazy ? 'lazy' : 'eager';
      img.decoding = 'async';
      img.onload = () => {
        host.dataset.imageState = 'loaded';
        host.title = name;
      };
      let backup = image.backup;
      img.onerror = () => {
        if (backup) {
          img.src = backup;
          backup = null;
          return;
        }
        img.remove();
        host.dataset.imageState = fallback;
        host.title = thumbnail ? '自绘缩略图 · ' + name : '类型图标';
      };
      img.src = image.path;
      host.append(img);
      if (image.sourcePage) host.dataset.sourcePage = image.sourcePage;
    }
    return host;
  }
  function item(name, detail = '', type = '') {
    const row = dictionary.lookup(name),
      resolved = type || row?.type || '其他';
    const host = document.createElement('div');
    host.className = 'item-identity';
    const text = document.createElement('div');
    text.className = 'item-copy';
    const title = document.createElement('span');
    title.className = 'item-name';
    title.textContent = name || '—';
    text.append(title);
    if (detail) {
      const sub = document.createElement('span');
      sub.className = 'cell-sub';
      sub.append(typeLabel(resolved, detail));
      text.append(sub);
    }
    host.append(media(name, resolved, { entry: row ?? null }), text);
    return host;
  }
  return { icon, typeIcon, typeLabel, media, item, imageFor, style };
})();
if (typeof module !== 'undefined') module.exports = Visuals;
