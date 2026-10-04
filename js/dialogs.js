/* ==========================================================================
   dialogs.js — 弹窗 / 确认框 / 输入框 / Toast / 图片灯箱
   ========================================================================== */

import { el } from './utils.js';
import { icon } from './icons.js';

/* ========================= 基础弹窗 ========================= */

const stack = [];

export function openModal({ title = '', body = '', footer = null, wide = false, onClose = null } = {}) {
  const bodyNode = typeof body === 'string'
    ? el('div', { class: 'modal__body', html: body })
    : el('div', { class: 'modal__body' }, [body]);

  const closeBtn = el('button', {
    class: 'iconbtn modal__close', type: 'button', 'aria-label': '关闭',
    html: icon('x', 17), onclick: () => close(),
  });

  const modal = el('div', { class: 'modal' + (wide ? ' modal--wide' : '') }, [
    el('div', { class: 'modal__head' }, [
      el('h2', { class: 'modal__title', text: title }),
      closeBtn,
    ]),
    bodyNode,
    footer ? el('div', { class: 'modal__foot' }, footer) : null,
  ]);

  const mask = el('div', {
    class: 'modal-mask',
    onclick: (e) => { if (e.target === mask) close(); },
  }, [modal]);

  document.body.appendChild(mask);
  stack.push(mask);

  const onKey = (e) => {
    if (e.key === 'Escape' && stack[stack.length - 1] === mask) {
      e.stopPropagation();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);

  const first = modal.querySelector('input, textarea, button.btn--primary');
  setTimeout(() => first && first.focus(), 30);

  function close() {
    document.removeEventListener('keydown', onKey, true);
    const i = stack.indexOf(mask);
    if (i >= 0) stack.splice(i, 1);
    mask.style.opacity = '0';
    setTimeout(() => mask.remove(), 150);
    if (onClose) onClose();
  }

  return { root: modal, body: bodyNode, close };
}

/* ========================= 确认框 ========================= */

export function confirmDialog({
  title = '确认操作',
  message = '',
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };

    const ok = el('button', {
      class: 'btn ' + (danger ? 'btn--danger-solid' : 'btn--primary'),
      type: 'button', text: confirmText,
      onclick: () => { finish(true); dlg.close(); },
    });
    const cancel = el('button', {
      class: 'btn', type: 'button', text: cancelText,
      onclick: () => { finish(false); dlg.close(); },
    });

    const dlg = openModal({
      title,
      body: el('div', { class: 'stack' }, [
        el('p', { style: 'color:var(--text-2);line-height:1.65;margin:0', text: message }),
      ]),
      footer: [cancel, ok],
      onClose: () => finish(false),
    });

    if (danger) ok.focus();
  });
}

/* ========================= 输入框 ========================= */

export function promptDialog({
  title = '请输入',
  label = '',
  value = '',
  placeholder = '',
  confirmText = '确定',
  multiline = false,
} = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };

    const input = multiline
      ? el('textarea', { class: 'textarea', placeholder, rows: 5 })
      : el('input', { class: 'input', type: 'text', placeholder });
    input.value = value;

    const submit = () => { finish(input.value.trim()); dlg.close(); };

    const ok = el('button', { class: 'btn btn--primary', type: 'button', text: confirmText, onclick: submit });
    const cancel = el('button', { class: 'btn', type: 'button', text: '取消', onclick: () => { finish(null); dlg.close(); } });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (!multiline || (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        submit();
      }
    });

    const dlg = openModal({
      title,
      body: el('div', { class: 'stack' }, [
        label ? el('label', { class: 'field__label', text: label }) : null,
        input,
      ]),
      footer: [cancel, ok],
      onClose: () => finish(null),
    });
  });
}

/* ========================= Toast ========================= */

export function toast(message, type = 'info', ms = 2400) {
  const host = document.getElementById('toasts');
  if (!host) return;

  const ic = type === 'ok' ? 'check' : type === 'err' ? 'alert' : 'info';
  const node = el('div', { class: `toast toast--${type}` }, [
    el('span', { html: icon(ic, 16) }),
    el('span', { text: message }),
  ]);
  host.appendChild(node);

  setTimeout(() => {
    node.classList.add('is-out');
    setTimeout(() => node.remove(), 220);
  }, ms);
}

/* ========================= 气泡面板 ========================= */

let activePopover = null;

export function closePopover() { activePopover?.cleanup(); }

export function popover(anchor, content, { align = 'left', gap = 6 } = {}) {
  closePopover();
  const panel = el('div', { class: 'popover' }, [content]);
  document.body.appendChild(panel);

  const r = anchor.getBoundingClientRect();
  const pr = panel.getBoundingClientRect();
  let left = align === 'right' ? r.right - pr.width : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - pr.width - 8));
  let top = r.bottom + gap;
  if (top + pr.height > window.innerHeight - 8) top = Math.max(8, r.top - pr.height - gap);

  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  requestAnimationFrame(() => { panel.style.opacity = '1'; });

  const onDoc = (e) => {
    if (panel.contains(e.target) || anchor.contains(e.target)) return;
    closePopover();
  };
  const onKey = (e) => { if (e.key === 'Escape') closePopover(); };

  setTimeout(() => {
    document.addEventListener('mousedown', onDoc, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);

  activePopover = {
    panel,
    cleanup() {
      document.removeEventListener('mousedown', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
      panel.remove();
      activePopover = null;
    },
  };
  return activePopover;
}

/* ========================= 图片灯箱 ========================= */

export function openLightbox(src) {
  const box = el('div', {
    class: 'lightbox',
    onclick: () => { box.remove(); document.removeEventListener('keydown', onKey, true); },
  }, [el('img', { src, alt: '' })]);

  const onKey = (e) => {
    if (e.key === 'Escape') { box.remove(); document.removeEventListener('keydown', onKey, true); }
  };
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(box);
}
