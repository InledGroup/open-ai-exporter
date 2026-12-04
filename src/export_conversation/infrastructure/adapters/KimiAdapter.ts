import { IAAdapter } from "../../../core/domain/IAAdapter";
import { Message, Role } from "../../../core/domain/entities";

export class KimiAdapter implements IAAdapter {
  private readonly CHECKBOX_CLASS = "ai-exporter-checkbox";
  private renderedIds: string[] = [];

  isCurrentPage(): boolean {
    const host = window.location.hostname;
    return host.includes("kimi.com") ||
      host.includes("kimi.ai") ||
      host.includes("moonshot.cn");
  }

  private getApiOrigin(): string {
    return window.location.hostname.includes("kimi.ai")
      ? "https://www.kimi.ai"
      : "https://www.kimi.com";
  }

  private normalizeMath(text: string): string {
    return text
      .replace(/\\\[([\s\S]*?)\\\]/g, "$$$$ $1 $$$$")
      .replace(/\\\(([\s\S]*?)\\\)/g, "$ $1 $");
  }

  private getAuthToken(): string | null {
    try {
      // La versión nueva de Kimi (kimi.ai) guarda el token en localStorage.
      const stored = localStorage.getItem("access_token");
      if (stored) {
        return stored.startsWith("Bearer ") ? stored : `Bearer ${stored}`;
      }

      // Compatibilidad con la versión anterior, que usaba una cookie.
      const cookie = document.cookie.match(/(?:^|;\s*)kimi-auth=([^;]+)/);
      if (cookie) return `Bearer ${cookie[1]}`;
    } catch {}
    return null;
  }

  private extractConversationId(): string {
    const n = window.location.href.match(/\/chat\/([^/?#]+)/);
    if (!n) throw new Error("Failed to extract Kimi chat_id from URL");
    return n[1];
  }

  async getMessages(): Promise<Message[]> {
    const chat_id = this.extractConversationId();
    const token = this.getAuthToken();
    if (!token)
      throw new Error(
        "Failed to get Kimi auth token. Please make sure you are logged in.",
      );

    const apiOrigin = this.getApiOrigin();
    const response = await fetch(
      `${apiOrigin}/apiv2/kimi.gateway.chat.v1.ChatService/ListMessages`,
      {
        method: "POST",
        credentials: "include",
        headers: {
          accept: "*/*",
          authorization: token,
          "content-type": "application/json",
          origin: apiOrigin,
          "x-msh-platform": "web",
          "x-msh-version": "1.0.0",
        },
        body: JSON.stringify({ chat_id, page_size: 1000 }),
      },
    );

    if (!response.ok)
      throw new Error(`Kimi API request failed: ${response.status}`);
    const data = await response.json();

    const messages = this.convertToMessages(data, chat_id);
    this.renderedIds = messages.map(message => message.id);
    return messages;
  }

  /**
   * Kimi firma las URLs de sus CDN con parámetros distintos para la misma
   * imagen (original, miniatura, expiración...). Para no repetir la misma
   * imagen tres veces se compara por host + ruta, no por la URL completa.
   */
  private canonicalImageKey(url: string): string {
    try {
      const parsed = new URL(url, window.location.origin);
      return `${parsed.hostname.replace(/^www\./i, '')}${parsed.pathname}`;
    } catch {
      return url.split(/[?#]/)[0];
    }
  }

  /**
   * Extrae las imágenes que pertenecen a un bloque concreto (adjuntos,
   * imágenes generadas, etc.). No se recorren los refs de búsqueda: sus
   * miniaturas no forman parte del mensaje y antes acababan amontonadas al
   * final. Tampoco se recorre block.text, cuyo Markdown ya se convierte aparte.
   */
  private collectBlockImageUrls(block: any, seen: Set<string>): string[] {
    const candidates: Array<{ url: string; thumbnail: boolean }> = [];
    const localSeen = new Set<string>();
    const rootIsImage = /image/i.test(
      `${block?.type ?? ''} ${block?.mimeType ?? ''} ${block?.fileType ?? ''}`
    );

    const walk = (value: any, key: string, imageContext: boolean): void => {
      if (!value || candidates.length >= 20) return;

      if (typeof value === 'string') {
        const isIcon = /(icon|logo|avatar|favicon|emoji|badge)/i.test(key);
        const imageKey = /(image|img|thumbnail|thumb|photo|picture|cover|poster|preview|src|url|uri|href)/i.test(key);
        const looksLikeImage = /^(?:https?:\/\/|data:image\/)/i.test(value) &&
          (imageContext || imageKey || /\.(?:png|jpe?g|webp|gif|avif|bmp)(?:[?#]|$)/i.test(value));

        if (looksLikeImage && !isIcon) {
          const canonical = this.canonicalImageKey(value);
          if (!localSeen.has(canonical) && !seen.has(canonical)) {
            localSeen.add(canonical);
            const thumbnail =
              /(thumbnail|thumb|preview|small|mini|icon)/i.test(key) ||
              /(?:thumbnail|thumb|preview|small|mini)/i.test(value);
            candidates.push({ url: value, thumbnail });
          }
        }
        return;
      }

      if (Array.isArray(value)) {
        value.forEach((item) => walk(item, key, imageContext));
        return;
      }

      if (typeof value === 'object') {
        Object.entries(value).forEach(([childKey, child]) => {
          // El texto ya se procesa con markdownImagesToHtml.
          if (childKey === 'text') return;
          const childContext = imageContext ||
            /(image|images|file|files|attachment|attachments|media|photo|picture|thumbnail|source)/i.test(childKey);
          walk(child, childKey, childContext);
        });
      }
    };

    walk(block, '', rootIsImage);

    // Si el bloque trae la imagen original y su miniatura, sólo se pinta la
    // original. Si sólo hay miniaturas, se conservan.
    const originals = candidates.filter((candidate) => !candidate.thumbnail);
    const chosen = originals.length > 0 ? originals : candidates;
    return chosen.map((candidate) => candidate.url);
  }

  private imageTag(url: string, alt = 'Imagen'): string {
    return `<img src="${url.replace(/"/g, '&quot;')}" alt="${alt.replace(/"/g, '&quot;')}">`;
  }

  private renderBlock(block: any, refMap: Map<string, any>, renderedImages: Set<string>): string {
    let html = '';

    if (block?.text && typeof block.text.content === 'string') {
      const text = this.resolveCitations(block.text.content, refMap);
      html = this.markdownImagesToHtml(text);

      // Registrar las imágenes que ya vienen en el Markdown para no añadirlas
      // otra vez desde los metadatos del mismo bloque.
      for (const match of html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi)) {
        if (match[1]) renderedImages.add(this.canonicalImageKey(match[1]));
      }
    }

    const missing = this.collectBlockImageUrls(block, renderedImages)
      .filter((url) => !renderedImages.has(this.canonicalImageKey(url)));

    if (missing.length > 0) {
      const images = missing
        .slice(0, 12)
        .map((url, index) => this.imageTag(url, `Imagen ${index + 1}`))
        .join('\n');
      html = html ? `${html}\n\n${images}` : images;
      missing.forEach((url) => renderedImages.add(this.canonicalImageKey(url)));
    }

    return html;
  }

  private markdownImagesToHtml(text: string): string {
    if (!text || !text.includes('![')) return text;

    let inFence = false;
    return text.split('\n').map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;

      return line.replace(
        /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/g,
        (_match, alt, url) =>
          this.imageTag(url, String(alt)),
      );
    }).join('\n');
  }

  private buildRefMap(blocks: any[], refs: any): Map<string, any> {
    const map = new Map();
    for (const i of refs?.searchChunks ?? []) map.set(String(i.id), i);
    for (const i of refs?.usedSearchChunks ?? []) map.set(String(i.id), i);
    return map;
  }

  private resolveCitations(text: string, refMap: Map<string, any>): string {
    if (!text) return "";
    if (refMap.size === 0) return text.replace(/\[\^\d+\^\]/g, "");
    return text.replace(/\[\^(\d+)\^\]/g, (match, num) => {
      const o = refMap.get(num);
      return o
        ? ` [${o.base?.siteName || o.base?.title || num}](${o.base?.url})`
        : "";
    });
  }

  private convertToMessages(data: any, chatId: string): Message[] {
    const rawMessages = data.messages || [];
    const messages: Message[] = [];
    const msgMap = new Map();
    for (const p of rawMessages) msgMap.set(p.id, p);

    // Encontrar el último mensaje (hoja)
    let current = rawMessages.find(
      (m: any) =>
        !rawMessages.some((other: any) => slums(other.parentId) === m.id),
    );
    if (!current && rawMessages.length > 0)
      current = rawMessages[rawMessages.length - 1];

    const path: any[] = [];
    const seen = new Set();
    let temp = current;
    while (temp && !seen.has(temp.id)) {
      seen.add(temp.id);
      if (
        (temp.role === "user" || temp.role === "assistant") &&
        temp.status === "MESSAGE_STATUS_COMPLETED"
      ) {
        path.push(temp);
      }
      temp = temp.parentId ? msgMap.get(temp.parentId) : null;
    }
    path.reverse();

    for (const m of path) {
      const refMap = this.buildRefMap(m.blocks ?? [], m.refs);
      const contentParts: string[] = [];
      const renderedImages = new Set<string>();

      // Se respeta el orden de los bloques: cada adjunto/imagen aparece en el
      // punto del mensaje al que pertenece, no al final.
      for (const block of m.blocks ?? []) {
        const rendered = this.renderBlock(block, refMap, renderedImages);
        if (rendered) contentParts.push(rendered);
      }

      const content = this.normalizeMath(contentParts.join("\n\n").trim());

      messages.push({
        id: m.id,
        role: m.role as Role,
        content,
        timestamp: new Date(m.createTime).getTime(),
      });
    }

    return messages;
  }

  injectCheckboxes(onSelectionChange: (selectedIds: string[]) => void): void {
    const elements = document.querySelectorAll('[class*="message-wrapper"]');
    elements.forEach((el, index) => {
      if (el.querySelector(`.${this.CHECKBOX_CLASS}`)) return;

      const container = el as HTMLElement;
      container.style.position = "relative";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = this.CHECKBOX_CLASS;
      checkbox.dataset.id = this.renderedIds[index] || `kimi-msg-${index}`;
      checkbox.style.cssText = `
        position: absolute;
        left: -30px;
        top: 10px;
        z-index: 1000;
        width: 20px;
        height: 20px;
        cursor: pointer;
      `;

      checkbox.addEventListener("change", () => {
        onSelectionChange(this.getSelectedMessageIds());
      });

      container.prepend(checkbox);
    });
  }

  removeCheckboxes(): void {
    document
      .querySelectorAll(`.${this.CHECKBOX_CLASS}`)
      .forEach((el) => el.remove());
  }

  selectAll(select: boolean): void {
    const checkboxes = document.querySelectorAll(
      `input.${this.CHECKBOX_CLASS}`,
    );
    checkboxes.forEach((cb) => {
      (cb as HTMLInputElement).checked = select;
    });
  }

  getSelectedMessageIds(): string[] {
    const checkboxes = document.querySelectorAll(
      `.${this.CHECKBOX_CLASS}:checked`,
    );
    return Array.from(checkboxes).map(
      (cb) => (cb as HTMLInputElement).dataset.id || "",
    );
  }

  getConversationTitle(): string {
    const titleEl =
      document.querySelector('[class*="title-text"]') ||
      document.querySelector("title");
    return titleEl?.textContent?.trim() || "Kimi Conversation";
  }
}

function slums(id: any) {
  if (!id) return null;
  return typeof id === "string" ? id : id.id || id.value;
}
