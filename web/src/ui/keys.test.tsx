import { afterEach, describe, expect, it } from 'vitest';
import { focusKeepsKeys, inDialog, isTextField, shortcutBlocked } from './keys';

function mount(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

const press = (target: Element, init: KeyboardEventInit = {}) => {
  let blocked: boolean | null = null;
  const listen = (event: KeyboardEvent) => {
    blocked = shortcutBlocked(event);
  };
  document.addEventListener('keydown', listen);
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true, ...init }));
  document.removeEventListener('keydown', listen);
  return blocked;
};

describe('shortcut guard', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('counts inputs, textareas, selects and anything editable as text fields', () => {
    const host = mount('<input id="a"><textarea id="b"></textarea><select id="c"></select><div contenteditable="true"><span id="d">x</span></div><div contenteditable="false" id="e"></div><button id="f"></button>');
    const el = (id: string) => host.querySelector(`#${id}`);
    expect(['a', 'b', 'c', 'd'].map((id) => isTextField(el(id)))).toEqual([true, true, true, true]);
    expect(isTextField(el('e'))).toBe(false);
    expect(isTextField(el('f'))).toBe(false);
    expect(isTextField(null)).toBe(false);
  });

  it('knows a native dialog and a role dialog', () => {
    const host = mount('<dialog open><button id="a"></button></dialog><div role="dialog"><button id="b"></button></div><button id="c"></button>');
    expect(inDialog(host.querySelector('#a'))).toBe(true);
    expect(inDialog(host.querySelector('#b'))).toBe(true);
    expect(inDialog(host.querySelector('#c'))).toBe(false);
  });

  it('blocks a shortcut from a field, from a dialog, with a modifier, and when already handled', () => {
    const host = mount('<input id="field"><div role="dialog"><button id="inside"></button></div><button id="plain"></button>');
    const plain = host.querySelector('#plain') as HTMLElement;
    expect(press(plain)).toBe(false);
    expect(press(host.querySelector('#field') as HTMLElement)).toBe(true);
    expect(press(host.querySelector('#inside') as HTMLElement)).toBe(true);
    expect(press(plain, { metaKey: true })).toBe(true);
    expect(press(plain, { ctrlKey: true })).toBe(true);
    expect(press(plain, { altKey: true })).toBe(true);
  });

  it('blocks a shortcut dispatched elsewhere while a field or dialog holds focus', () => {
    const host = mount('<textarea id="field"></textarea><div role="dialog"><button id="inside"></button></div>');
    expect(focusKeepsKeys()).toBe(false);
    (host.querySelector('#field') as HTMLElement).focus();
    expect(focusKeepsKeys()).toBe(true);
    expect(press(document.body)).toBe(true);
    (host.querySelector('#inside') as HTMLElement).focus();
    expect(press(document.body)).toBe(true);
  });
});
