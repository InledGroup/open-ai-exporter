import { Role } from '../domain/entities';

/**
 * Limpia el HTML extraído de un mensaje para que sólo quede contenido real:
 * - Elimina controles e interfaz (botones, toolbars, svg, iframes, widgets...).
 * - Elimina elementos ocultos (incluidos los rótulos "Has dicho" / "You said").
 * - Conserva imágenes, enlaces, código, tablas y formato básico.
 *
 * Se ejecuta en el content script, donde hay DOM disponible.
 */

const DROP_SELECTOR = [
  'script',
  'style',
  'link',
  'meta',
  'noscript',
  'template',
  'button',
  'iframe',
  'frame',
  'frameset',
  'video',
  'audio',
  'canvas',
  'object',
  'embed',
  'input',
  'select',
  'textarea',
  'form',
  'g-snackbar',
  'model-thoughts',
  'thinking-section',
  '[role="toolbar"]',
  '[role="menu"]',
  '[role="menubar"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="tooltip"]',
  '[role="progressbar"]',
  '[role="tablist"]',
  '[role="tab"]',
  '[hidden]',
  '.sr-only',
  '.cdk-visually-hidden',
  '.visually-hidden',
  '.screen-reader-text',
  '.RNowub',
  '.YHsVn',
  '.BTkBWc',
  'ul.EJw9bc',
  '[jscontroller="JHnpme"]',
].join(',');

// Rótulos que algunas webs añaden dentro del propio mensaje del usuario.
const ROLE_LABEL_RE = /^(has dicho|you said|dijiste|tú dijiste|tu dijiste|has preguntado|you asked|you wrote|escribiste|chatgpt (?:said|dijo)|assistant (?:said|dijo)|el asistente dijo|du hast gesagt|vous avez dit|hai detto|você disse|tu as dit)\s*[:：.,\-–—]?$/i;

// Mismo rótulo al principio de un nodo de texto.
const LEADING_ROLE_LABEL_RE = /^\s*(?:has dicho|you said|dijiste|tú dijiste|tu dijiste|has preguntado|you asked|you wrote|escribiste|chatgpt (?:said|dijo)|assistant (?:said|dijo)|el asistente dijo|du hast gesagt|vous avez dit|hai detto|você disse|tu as dit)\s*[:：.,\-–—]?\s*/i;

const ALLOWED_ATTRIBUTES = new Set([
  'href',
  'src',
  'alt',
  'title',
  'colspan',
  'rowspan',
  'class',
  'align',
  'valign',
  'style',
  'target',
  'rel',
  'open',
  // Atributos para preservar gráficos interactivos, diagramas y fórmulas SVG
  'viewbox',
  'xmlns',
  'd',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'points',
  'x',
  'y',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x1',
  'y1',
  'x2',
  'y2',
  'width',
  'height',
  'transform',
  'opacity',
  'fill-rule',
  'clip-rule',
  'preserveaspectratio',
]);

// Contenedores de interfaz que pueden envolver una imagen real (por ejemplo,
// el visor ampliado de Gemini). Antes de eliminarlos hay que rescatar la imagen.
const IMAGE_RESCUE_SELECTOR = [
  'button',
  '[role="toolbar"]',
  '[role="menu"]',
  '[role="menubar"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="tooltip"]',
  '[role="tablist"]',
  '[role="tab"]',
  '[role="tabpanel"]',
].join(',');

function isAllowedImageSource(src: string): boolean {
  return /^data:image\/[\w.+-]+;base64,/i.test(src) ||
    /^blob:/i.test(src) ||
    /^https?:\/\//i.test(src);
}

function isPlaceholderImageSource(src: string): boolean {
  if (!src) return true;
  if (src.startsWith('data:image/svg+xml')) return true;
  if (src.startsWith('data:image/gif') && src.length < 300) return true;
  return false;
}

function pickSrcsetUrl(srcset: string | null): string {
  if (!srcset) return '';
  const candidates = srcset
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0])
    .filter(Boolean);
  return candidates[candidates.length - 1] || '';
}

function normalizeImage(img: HTMLImageElement): void {
  const src = img.getAttribute('src') || '';
  const lazySrc = img.getAttribute('data-src') ||
    img.getAttribute('data-lazy-src') ||
    img.getAttribute('data-original') ||
    '';
  const srcset = pickSrcsetUrl(
    img.getAttribute('srcset') || img.getAttribute('data-srcset')
  );

  // Gemini y otras webs usan un SVG/GIF transparente como placeholder y
  // guardan la imagen real en data-src o srcset.
  let raw = !isPlaceholderImageSource(src) ? src : '';
  if (!raw && !isPlaceholderImageSource(lazySrc)) raw = lazySrc;
  if (!raw && srcset) raw = srcset;
  if (!raw) raw = src || lazySrc;

  if (!raw) {
    img.remove();
    return;
  }

  let absolute = raw;
  try {
    absolute = new URL(raw, document.baseURI).href;
  } catch {
    // Se deja tal cual y se valida abajo.
  }

  if (!isAllowedImageSource(absolute)) {
    img.remove();
    return;
  }

  img.setAttribute('src', absolute);
  if (!img.getAttribute('alt')) img.setAttribute('alt', 'Image');
}

function extractTex(element: Element): string {
  const annotation = element.querySelector('annotation[encoding="application/x-tex"]');
  const annotationTex = annotation?.textContent?.trim();
  if (annotationTex) return annotationTex;

  const dataLatex = element.getAttribute('data-latex') ||
    element.querySelector('[data-latex]')?.getAttribute('data-latex');
  return dataLatex?.trim() || '';
}

/**
 * Convierte las fórmulas ya renderizadas por KaTeX/MathJax en delimitadores
 * TeX. Así el preview puede volver a renderizarlas con KaTeX y el PDF conserva
 * la fórmula; sin esto se exporta el HTML interno de KaTeX, que depende de su
 * CSS y acaba invisible o roto fuera de la página original.
 */
function normalizeMath(root: DocumentFragment): void {
  const replaceFormula = (element: Element, display: boolean, tex: string) => {
    if (!tex) return;
    const replacement = document.createElement(display ? 'div' : 'span');
    replacement.className = 'math-tex';
    replacement.textContent = display ? `$$${tex}$$` : `$${tex}$`;
    element.replaceWith(replacement);
  };

  root.querySelectorAll('.katex').forEach((element) => {
    const display = !!element.closest('.katex-display');
    const outer = element.closest('.katex-display') || element;
    const tex = extractTex(element);
    if (tex) replaceFormula(outer, display, tex);
  });

  root.querySelectorAll('mjx-container').forEach((element) => {
    const display = element.getAttribute('display') === 'true' ||
      element.getAttribute('display') === 'block';
    replaceFormula(element, display, extractTex(element));
  });

  root.querySelectorAll('math').forEach((element) => {
    if (element.closest('.katex, mjx-container')) return;
    const display = element.getAttribute('display') === 'block';
    replaceFormula(element, display, extractTex(element));
  });
}

/**
 * Fallback genérico: cuando un adaptador no entiende un bloque, no se tira su
 * contenido. Se conserva como HTML estático con una clase propia y el preview
 * le aplica estilos neutros. Así los componentes nuevos de Gemini/ChatGPT no
 * desaparecen aunque no tengamos un selector específico para ellos.
 */
function hasRichContent(el: Element): boolean {
  if (el.querySelector('img, table, pre, code, figure, svg, ul, ol')) return true;
  const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
  return text.length >= 80;
}

/** Contenido gráfico real; se usa para no confundir una toolbar de copiar
 * con un componente interactivo. */
function hasMediaContent(el: Element): boolean {
  return !!el.querySelector('img, table, pre, code, figure, svg, canvas');
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function replaceWithFallback(el: Element, innerHTML = el.innerHTML): void {
  const fallback = document.createElement('div');
  fallback.className = 'export-fallback-block';
  fallback.innerHTML = innerHTML;
  el.replaceWith(fallback);
}

function materializeCanvas(root: DocumentFragment): void {
  root.querySelectorAll('canvas').forEach((canvas) => {
    const original = canvas as HTMLCanvasElement;
    try {
      const dataUrl = original.toDataURL('image/png');
      if (dataUrl && dataUrl.length > 50) {
        const img = document.createElement('img');
        img.src = dataUrl;
        img.alt = original.getAttribute('aria-label') || 'Interactive graphic';
        img.className = 'rendered-canvas';
        canvas.replaceWith(img);
        return;
      }
    } catch {
      // Canvas contaminado por otro origen: se conserva una referencia textual.
    }

    const label = original.getAttribute('aria-label') ||
      original.getAttribute('title') || 'Interactive graphic';
    replaceWithFallback(canvas, `<p>${label}</p>`);
  });
}

function preserveMediaFallbacks(root: DocumentFragment): void {
  root.querySelectorAll('iframe, video, audio').forEach((el) => {
    const src = el.getAttribute('src') || el.getAttribute('data-src') || '';
    const title = el.getAttribute('title') || el.getAttribute('aria-label') || '';
    const poster = el.getAttribute('poster') || '';
    const label = title || (src ? 'Contenido incrustado' : 'Contenido interactivo');
    const safeSrc = /^https?:\/\//i.test(src) ? src : '';
    const safeLabel = escapeHtmlAttr(label);
    const image = /^https?:\/\//i.test(poster)
      ? `<img src="${escapeHtmlAttr(poster)}" alt="${safeLabel}">`
      : '';
    const link = safeSrc
      ? `<a href="${escapeHtmlAttr(safeSrc)}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`
      : `<span>${safeLabel}</span>`;
    replaceWithFallback(el, `${image}<p>${link}</p>`);
  });
}

function preserveInteractiveFallbacks(root: DocumentFragment): void {
  // Un botón suele ser UI (copiar, regenerar...). Sólo se conserva si contiene
  // un bloque real: imágenes, tablas, gráficos o texto largo de un componente.
  // No se conservan toolbars/menús de texto: en webs como ChatGPT contienen
  // las acciones del mensaje ("Copy", "Edit", regenerar...) y acababan dentro
  // del texto exportado. Sólo se mantiene una toolbar si contiene un gráfico,
  // una tabla, código o una imagen de un componente interactivo.
  root.querySelectorAll('button, [role="button"], [role="dialog"], [role="alertdialog"], [role="tabpanel"]')
    .forEach((el) => {
      if (el.closest('[hidden], [aria-hidden="true"], .hidden, .invisible, .opacity-0')) return;
      if (!hasRichContent(el)) return;
      replaceWithFallback(el);
    });

  root.querySelectorAll('[role="toolbar"], [role="menu"], [role="menubar"], [role="tablist"], [role="tab"]')
    .forEach((el) => {
      if (el.closest('[hidden], [aria-hidden="true"], .hidden, .invisible, .opacity-0')) return;
      if (!hasMediaContent(el)) return;
      replaceWithFallback(el);
    });

  // Controles de formularios que forman parte de un componente interactivo.
  root.querySelectorAll('input, select, textarea').forEach((el) => {
    const control = el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const type = (control.getAttribute('type') || '').toLowerCase();
    const label = control.getAttribute('aria-label') ||
      control.getAttribute('placeholder') || '';

    let text = '';
    if (type === 'checkbox' || type === 'radio') {
      text = `${(control as HTMLInputElement).checked ? '☑' : '☐'} ${label}`.trim();
    } else if (el.tagName === 'SELECT') {
      const selected = Array.from((el as HTMLSelectElement).selectedOptions)
        .map((option) => option.textContent?.trim())
        .filter(Boolean)
        .join(', ');
      text = selected || label;
    } else {
      text = (control as HTMLInputElement).value || label;
    }

    if (!text.trim()) {
      el.remove();
      return;
    }

    const span = document.createElement('span');
    span.className = 'export-fallback-control';
    span.textContent = text;
    el.replaceWith(span);
  });

  root.querySelectorAll('form').forEach((form) => {
    if (!hasRichContent(form)) return;
    replaceWithFallback(form);
  });
}

function rescueImagesFromUi(root: DocumentFragment): void {
  const rescued = new Set<Element>();

  root.querySelectorAll(IMAGE_RESCUE_SELECTOR).forEach((wrapper) => {
    wrapper.querySelectorAll('img').forEach((img) => {
      if (rescued.has(img)) return;
      rescued.add(img);

      // Insertar la imagen fuera del contenedor eliminable más alto.
      let anchor: Element = wrapper;
      while (
        anchor.parentElement &&
        anchor.parentElement !== (root as unknown as Element) &&
        anchor.parentElement.matches(IMAGE_RESCUE_SELECTOR)
      ) {
        anchor = anchor.parentElement;
      }
      if (!anchor.parentNode) return;

      const holder = img.closest('picture') || img;
      anchor.parentNode.insertBefore(holder.cloneNode(true), anchor);

      // La imagen ya está fuera. Si se deja también dentro del botón/diálogo,
      // el fallback posterior la vuelve a incluir y aparece duplicada.
      holder.remove();
    });
  });
}

/**
 * Algunos componentes incluyen la misma imagen en el contenido y en sus
 * controles (miniatura, visor, botón de ampliar). Tras rescatar las imágenes
 * de la UI puede quedar más de una copia idéntica en el mismo mensaje.
 */
function dedupeImages(root: DocumentFragment): void {
  const seen = new Set<string>();
  root.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (!src) return;
    if (seen.has(src)) {
      img.remove();
      return;
    }
    seen.add(src);
  });
}

function stripAttributes(root: DocumentFragment): void {
  root.querySelectorAll('*').forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (!ALLOWED_ATTRIBUTES.has(name)) {
        el.removeAttribute(attr.name);
      } else if (name === 'style') {
        const val = attr.value;
        if (/javascript\s*:/i.test(val) || /expression\s*\(/i.test(val) || /behavior\s*:/i.test(val)) {
          el.removeAttribute('style');
        }
      }
    });
  });
}

function removeHiddenElements(root: DocumentFragment): void {
  // Tailwind y otros frameworks ocultan la UI de acciones con clases
  // (opacity-0, invisible, hidden...) que el preview no carga. Si se clona el
  // turno, esos botones de "Copiar" aparecen aunque en la web estén ocultos.
  const hiddenClassNames = new Set([
    'hidden', 'invisible', 'opacity-0', 'max-h-0', 'h-0', 'w-0',
    'sr-only', 'visually-hidden', 'screen-reader-text', 'cdk-visually-hidden',
  ]);
  root.querySelectorAll('[class]').forEach((el) => {
    if (!Array.from(el.classList).some((name) => hiddenClassNames.has(name))) return;
    // No se elimina un contenedor oculto que aún guarda contenido real (por
    // ejemplo, una imagen o una fórmula que necesita conservarse).
    if (el.querySelector('img, table, pre, code, figure, svg, .katex, mjx-container, math')) return;
    el.remove();
  });

  root.querySelectorAll('[aria-hidden="true"]').forEach((el) => {
    if (el.tagName === 'BR') return;
    if (el.querySelector('img, code, pre')) return;
    // KaTeX y MathJax marcan como aria-hidden la representación visual de una
    // fórmula. No es interfaz: es el contenido matemático.
    if (el.matches('.katex-html, .katex-mathml, mjx-container') ||
      el.querySelector('.katex, .katex-html, mjx-container, math')) return;
    el.remove();
  });

  // Los avisos de estado ("pensando", "generando"...) son UI, pero hay webs
  // que envuelven la respuesta completa en una región viva. Sólo se eliminan
  // si son cortos y no contienen contenido real.
  root.querySelectorAll('[role="status"], [role="alert"], [aria-live]').forEach((el) => {
    if (el.querySelector('img, code, pre, p, ul, ol, table')) return;
    const text = (el.textContent || '').trim();
    if (text.length <= 120) el.remove();
  });

  root.querySelectorAll('*').forEach((el) => {
    const element = el as HTMLElement;
    if (!element.style) return;
    if (
      element.style.display === 'none' ||
      element.style.visibility === 'hidden' ||
      element.style.opacity === '0'
    ) {
      element.remove();
    }
  });
}

function removeRoleLabels(root: DocumentFragment, role?: Role): void {
  root.querySelectorAll('h1, h2, h3, h4, h5, h6, p, div, span, strong, b').forEach((el) => {
    if (el.children.length > 0) return;
    const text = (el.textContent || '').trim();
    if (text && ROLE_LABEL_RE.test(text)) el.remove();
  });

  // Algunas webs insertan el rótulo como texto suelto ("Has dicho: ...").
  if (role !== 'user') return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeValue && node.nodeValue.trim()) {
      node.nodeValue = node.nodeValue.replace(LEADING_ROLE_LABEL_RE, '');
      break;
    }
    node = walker.nextNode();
  }
}

function unwrapCustomElements(root: DocumentFragment): void {
  root.querySelectorAll('*').forEach((el) => {
    if (!el.tagName.includes('-')) return;
    if (!el.parentNode) return;
    el.replaceWith(...Array.from(el.childNodes));
  });
}

function normalizeTables(root: DocumentFragment): void {
  root.querySelectorAll('table').forEach((table) => {
    // Si la tabla no tiene ninguna etiqueta <th> pero sí tiene filas,
    // convertimos las <td> de la primera fila en <th> para que los exportadores
    // (markdown, word, pdf) la reconozcan como encabezado de tabla.
    const ths = table.querySelectorAll('th');
    const firstRow = table.querySelector('tr');
    if (ths.length === 0 && firstRow) {
      firstRow.querySelectorAll('td').forEach((td) => {
        const th = document.createElement('th');
        Array.from(td.attributes).forEach((attr) => th.setAttribute(attr.name, attr.value));
        th.innerHTML = td.innerHTML;
        td.replaceWith(th);
      });
    }

    // Preservar la alineación de columnas (style text-align o clases) en el atributo align
    table.querySelectorAll('th, td').forEach((cell) => {
      const htmlCell = cell as HTMLElement;
      if (!htmlCell.getAttribute('align')) {
        const textAlign = htmlCell.style?.textAlign;
        if (textAlign === 'center' || textAlign === 'right' || textAlign === 'left') {
          htmlCell.setAttribute('align', textAlign);
        } else if (htmlCell.classList.contains('text-center') || htmlCell.classList.contains('text-align-center')) {
          htmlCell.setAttribute('align', 'center');
        } else if (htmlCell.classList.contains('text-right') || htmlCell.classList.contains('text-align-right')) {
          htmlCell.setAttribute('align', 'right');
        } else if (htmlCell.classList.contains('text-left') || htmlCell.classList.contains('text-align-left')) {
          htmlCell.setAttribute('align', 'left');
        }
      }
    });
  });
}

export function sanitizeMessageHtml(html: string, role?: Role): string {
  if (!html) return '';

  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content;

  normalizeMath(root);
  materializeCanvas(root);
  rescueImagesFromUi(root);
  preserveMediaFallbacks(root);
  preserveInteractiveFallbacks(root);
  root.querySelectorAll(DROP_SELECTOR).forEach((el) => el.remove());
  removeHiddenElements(root);
  unwrapCustomElements(root);
  removeRoleLabels(root, role);

  root.querySelectorAll('img').forEach((img) => normalizeImage(img as HTMLImageElement));
  dedupeImages(root);
  normalizeTables(root);

  stripAttributes(root);

  return template.innerHTML.replace(/\s+$/g, '').trim();
}

/** Comprueba si, tras limpiar, el mensaje tiene contenido relevante. */
export function hasMeaningfulContent(html: string): boolean {
  if (!html) return false;
  if (/<img\b/i.test(html)) return true;
  const text = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').trim();
  return text.length > 0;
}
