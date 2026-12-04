import { IAAdapter } from '../../../core/domain/IAAdapter';
import { Message, Role } from '../../../core/domain/entities';
import { hasMeaningfulContent, sanitizeMessageHtml } from '../../../core/infrastructure/sanitizeHtml';
import { cloneWithShadowDom } from '../../../core/infrastructure/cloneWithShadowDom';

export class ChatGPTAdapter implements IAAdapter {
  private readonly CHECKBOX_CLASS = 'ai-exporter-checkbox';

  private getMessageElements(): HTMLElement[] {
    // DOM actual (2026): cada mensaje lleva data-conversation-role en su
    // encabezado accesible, dentro de un bloque de turno.
    const current = Array.from(
      document.querySelectorAll('[data-conversation-role="user"], [data-conversation-role="assistant"]')
    ) as HTMLElement[];
    if (current.length > 0) return current;

    // Selector de la extensión de referencia (versiones anteriores).
    const reference = Array.from(
      document.querySelectorAll('main article > div.text-base > div')
    ) as HTMLElement[];
    if (reference.length > 0) return reference;

    return Array.from(
      document.querySelectorAll('article[data-turn], [data-message-id]')
    ) as HTMLElement[];
  }

  private getRole(el: HTMLElement): Role {
    const attr = el.getAttribute('data-conversation-role');
    if (attr === 'user' || attr === 'assistant') return attr;

    const article = el.closest('article');
    if (article) {
      for (const label of Array.from(article.querySelectorAll('.sr-only'))) {
        const text = (label.textContent || '').toLowerCase();
        if (text.includes('chatgpt') || text.includes('assistant')) return 'assistant';
        if (text.includes('you said') || text.includes('you wrote')) return 'user';
      }
    }

    const directRole = el.getAttribute('data-message-author-role') ||
      el.closest('[data-message-author-role]')?.getAttribute('data-message-author-role');
    if (directRole === 'user' || directRole === 'assistant') return directRole;

    const turn = el.getAttribute('data-turn') ||
      el.closest('[data-turn]')?.getAttribute('data-turn');
    if (turn === 'user' || turn === 'assistant') return turn;

    return el.querySelector('.markdown, .prose') ? 'assistant' : 'user';
  }

  /**
   * Devuelve la unidad de contenido del mensaje, no el <article> completo:
   * el artículo incluye la barra de acciones (copiar, editar, regenerar...),
   * que no debe acabar en la exportación. El bloque
   * [data-content-search-unit-key] contiene el texto y los adjuntos del
   * mensaje; si no existe, se usan los contenedores de rol clásicos.
   */
  private getContentElement(el: HTMLElement): HTMLElement {
    const turn = el.closest(
      '[data-testid^="conversation-turn"], [data-testid*="conversation-turn"], ' +
      'article, [data-turn], [data-turn-key]'
    ) as HTMLElement | null;
    if (!turn) return (el.parentElement as HTMLElement) || el;

    const role = this.getRole(el);
    const candidates = [
      `[data-content-search-unit-key$=":${role}"]`,
      '[data-content-search-unit-key]',
      `[data-message-author-role="${role}"]`,
      '[data-message-author-role]',
      role === 'assistant' ? '.markdown, .prose' : '',
    ].filter(Boolean);

    for (const selector of candidates) {
      const content = turn.querySelector(selector) as HTMLElement | null;
      if (content) return content;
    }

    return turn;
  }

  /**
   * En el turno clonado quedan restos de la UI de ChatGPT (copiar, editar,
   * iconos, tooltips y wrappers ocultos por hover). Se eliminan antes de
   * pasar por el saneador para que no aparezcan como texto o botones.
   */
  private pruneUi(root: HTMLElement, role: Role): void {
    const uiSelector = [
      'button',
      '[role="button"]',
      '[role="toolbar"]',
      '[role="menu"]',
      '[role="menubar"]',
      '[role="tablist"]',
      '[role="tab"]',
      '[role="tooltip"]',
      '[data-testid*="copy"]',
      '[data-testid*="turn-action"]',
      '[data-testid*="action-button"]',
      '[data-testid*="feedback"]',
      '[data-testid*="share"]',
      '[data-testid*="read-aloud"]',
      '[data-testid*="speech"]',
      '[data-testid*="voice"]',
      '[aria-label*="copy" i]',
      '[aria-label*="copiar" i]',
      '[aria-label*="edit" i]',
      '[aria-label*="editar" i]',
      '[aria-label*="regenerate" i]',
      '[aria-label*="regenerar" i]',
      '[aria-label*="read aloud" i]',
      '[aria-label*="leer en voz alta" i]',
      '[aria-label*="share" i]',
      '[aria-label*="compartir" i]',
      '[aria-label*="good response" i]',
      '[aria-label*="bad response" i]',
      '[aria-label*="more" i]',
      '[aria-label*="options" i]',
      '[aria-label*="opciones" i]',
      '.sr-only',
      'h4[data-conversation-role]',
      'svg',
      'img[src*="favicon"], img[src*="avatar"], img[src*="profile"]',
    ].join(',');

    root.querySelectorAll(uiSelector).forEach((node) => node.remove());

    // Etiquetas de acciones que a veces quedan como span/div sueltos.
    const actionLabelRe = /^(copy|copiar|edit|editar|regenerate|regenerar|read aloud|leer en voz alta|share|compartir|good response|bad response|more|más|options|opciones)$/i;
    root.querySelectorAll('span, div').forEach((node) => {
      if (node.children.length > 0) return;
      if (!actionLabelRe.test((node.textContent || '').trim())) return;
      // Nunca borrar texto que esté dentro del mensaje real.
      if (node.closest('.markdown, [data-user-message-bubble="true"]')) return;
      if (!node.closest('[class*="toolbar"], [class*="action"], [class*="hover"], [class*="text-xs"], [class*="text-token"]')) return;
      node.remove();
    });

    // Wrappers que quedan vacíos después de quitar botones/iconos (y que en
    // el preview se veían como huecos enormes).
    const wrappers = Array.from(root.querySelectorAll('div, span, section')).reverse();
    for (const wrapper of wrappers) {
      if (wrapper === root) continue;
      if (wrapper.querySelector('img, pre, code, table, figure, video, audio, math, .katex, mjx-container')) continue;
      if ((wrapper.textContent || '').trim()) continue;
      wrapper.remove();
    }

    // No eliminar los adjuntos del usuario: sólo se descartan iconos/avatares.
    if (role === 'user') {
      root.querySelectorAll('img').forEach((img) => {
        const src = img.getAttribute('src') || '';
        const alt = img.getAttribute('alt') || '';
        if (/avatar|profile|favicon|icon/i.test(`${src} ${alt}`)) img.remove();
      });
    }
  }

  private getMessageId(el: HTMLElement, index: number): string {
    const content = this.getContentElement(el);
    const selectionId = content.querySelector('[data-chatgpt-selection-message-id]')
      ?.getAttribute('data-chatgpt-selection-message-id');
    if (selectionId) return selectionId;

    const searchIds = content.getAttribute('data-chatgpt-search-message-ids') ||
      el.parentElement?.querySelector('[data-chatgpt-search-message-ids]')
        ?.getAttribute('data-chatgpt-search-message-ids') ||
      el.getAttribute('data-chatgpt-search-message-ids');
    if (searchIds) {
      const first = searchIds.trim().split(/\s+/)[0];
      if (first) return first;
    }

    const unitKey = content.getAttribute('data-content-search-unit-key');
    if (unitKey) return unitKey;

    const turnKey = el.closest('[data-turn-key]')?.getAttribute('data-turn-key') ||
      content.getAttribute('data-turn-key') ||
      el.getAttribute('data-turn-key') ||
      el.closest('[data-turn-id]')?.getAttribute('data-turn-id');
    if (turnKey) return `${turnKey}-${this.getRole(el)}`;

    return `chatgpt-msg-${index}`;
  }

  isCurrentPage(): boolean {
    const host = window.location.hostname;
    return host.includes('chatgpt.com') || host.includes('chat.openai.com');
  }

  /**
   * ChatGPT inserta las imágenes generadas/adjuntas un poco después del
   * texto, y la URL blob: tarda un instante en estar disponible. Si se clona
   * el turno demasiado pronto, la imagen se pierde.
   */
  private async waitForImages(elements: HTMLElement[]): Promise<void> {
    const started = Date.now();
    const maxWait = 5000;
    const noImageGrace = 1800;

    while (Date.now() - started < maxWait) {
      const images = elements.flatMap((el) =>
        Array.from(el.querySelectorAll('img'))
      ).filter((img) => {
        const src = img.currentSrc || img.src || '';
        return (src.startsWith('blob:') || /^https?:/i.test(src)) &&
          !/favicon/i.test(src);
      });

      if (images.length > 0) {
        const pending = images.some((img) => !img.complete || img.naturalWidth === 0);
        if (!pending) {
          // Pequeña espera extra por si se añade otra imagen del mismo turno.
          await new Promise((resolve) => setTimeout(resolve, 150));
          return;
        }
      } else if (Date.now() - started >= noImageGrace) {
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  async getMessages(): Promise<Message[]> {
    const elements = this.getMessageElements();
    const turnRoots = elements.map((el) =>
      (el.closest('article, [data-testid^="conversation-turn"], [data-turn], [data-turn-key]') as HTMLElement | null) ||
      this.getContentElement(el)
    );
    await this.waitForImages(turnRoots);
    const messages: Message[] = [];

    elements.forEach((el, index) => {
      const role = this.getRole(el);
      const contentEl = this.getContentElement(el);
      const clone = cloneWithShadowDom(contentEl);

      // Preservar URLs reales de imágenes generadas o responsive (currentSrc) que el clone pierde
      const originalImages = Array.from(contentEl.querySelectorAll('img'));
      const clonedImages = Array.from(clone.querySelectorAll('img'));
      clonedImages.forEach((img, imageIndex) => {
        const original = originalImages[imageIndex];
        if (!original) return;
        const realSrc = original.currentSrc ||
          original.getAttribute('data-src') ||
          original.getAttribute('data-lazy-src') ||
          original.getAttribute('src');
        if (realSrc) img.setAttribute('src', realSrc);
      });

      // Capturar gráficos canvas interactivos generados en la web
      const originalCanvases = Array.from(contentEl.querySelectorAll('canvas'));
      const clonedCanvases = Array.from(clone.querySelectorAll('canvas'));
      clonedCanvases.forEach((canvas, canvasIndex) => {
        const original = originalCanvases[canvasIndex];
        if (!original) return;
        try {
          const dataUrl = original.toDataURL('image/png');
          if (dataUrl && dataUrl.length > 50) {
            const img = document.createElement('img');
            img.setAttribute('src', dataUrl);
            img.setAttribute('alt', original.getAttribute('aria-label') || 'Canvas Visualization');
            img.className = 'rendered-canvas';
            canvas.replaceWith(img);
          }
        } catch {
          // ignore
        }
      });

      clone.querySelectorAll(
        `h4[data-conversation-role], .sr-only, .${this.CHECKBOX_CLASS}, ` +
        'img[src*="faviconV2"], img[src*="favicon"]'
      ).forEach(node => node.remove());

      // En ChatGPT el bloque de código suele tener una cabecera con botones.
      clone.querySelectorAll('pre').forEach(pre => {
        const code = pre.querySelector('code');
        if (!code) return;
        pre.innerHTML = '';
        pre.appendChild(code.cloneNode(true));
      });

      this.pruneUi(clone, role);

      const content = sanitizeMessageHtml(clone.innerHTML, role);
      if (!hasMeaningfulContent(content)) return;

      messages.push({
        id: this.getMessageId(el, index),
        role,
        content,
      });
    });

    return messages;
  }

  injectCheckboxes(onSelectionChange: (selectedIds: string[]) => void): void {
    this.getMessageElements().forEach((el, index) => {
      const container = (el.parentElement as HTMLElement) || el;
      if (container.querySelector(`.${this.CHECKBOX_CLASS}`)) return;

      if (window.getComputedStyle(container).position === 'static') {
        container.style.position = 'relative';
      }

      const isUser = this.getRole(el) === 'user';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = this.CHECKBOX_CLASS;
      checkbox.dataset.id = this.getMessageId(el, index);

      Object.assign(checkbox.style, {
        position: 'absolute',
        // El contenedor de ChatGPT ocupa todo el ancho. Colocar el checkbox
        // fuera del contenedor lo deja invisible; se ancla al borde interior
        // del lado correspondiente al rol.
        left: isUser ? 'auto' : '6px',
        right: isUser ? '6px' : 'auto',
        top: '6px',
        zIndex: '1000',
        width: '22px',
        height: '22px',
        cursor: 'pointer',
        border: '2px solid #2563eb',
        borderRadius: '4px',
      });

      checkbox.addEventListener('change', () => {
        onSelectionChange(this.getSelectedMessageIds());
      });

      container.appendChild(checkbox);
    });
  }

  removeCheckboxes(): void {
    document.querySelectorAll(`.${this.CHECKBOX_CLASS}`).forEach(el => el.remove());
  }

  selectAll(select: boolean): void {
    document.querySelectorAll(`input.${this.CHECKBOX_CLASS}`).forEach(cb => {
      (cb as HTMLInputElement).checked = select;
    });
  }

  getSelectedMessageIds(): string[] {
    return Array.from(document.querySelectorAll(`input.${this.CHECKBOX_CLASS}:checked`))
      .map(cb => (cb as HTMLInputElement).dataset.id || '')
      .filter(Boolean);
  }

  getConversationTitle(): string {
    const titleEl = document.querySelector('[data-active="true"]') ||
      document.querySelector('nav li a.bg-token-sidebar-surface-tertiary') ||
      document.querySelector('h1') ||
      document.querySelector('title');
    return titleEl?.textContent?.trim() || 'ChatGPT Conversation';
  }
}
