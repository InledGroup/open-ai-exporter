/**
 * cloneNode() no copia el contenido de los shadow roots. Muchos componentes
 * interactivos (Gemini, por ejemplo) renderizan dentro de shadow DOM, así que
 * al exportar aparecían vacíos. Este clon recorre el árbol y materializa esos
 * shadow roots en el clon, sustituyendo los <slot> por su contenido asignado.
 */
export function cloneWithShadowDom<T extends Node>(node: T): T {
  return cloneNodeDeep(node) as T;
}

function cloneNodeDeep(node: Node): Node {
  const clone = node.cloneNode(false);

  // El bitmap de un canvas no se copia con cloneNode; sin esto, el fallback
  // genérico exportaría un canvas transparente.
  if (node instanceof HTMLCanvasElement && clone instanceof HTMLCanvasElement) {
    clone.width = node.width;
    clone.height = node.height;
    try {
      clone.getContext('2d')?.drawImage(node, 0, 0);
    } catch {
      // Canvas contaminado: se conserva el tamaño, sin bitmap.
    }
  }

  if (node instanceof Element && node.shadowRoot) {
    node.shadowRoot.childNodes.forEach((child) => {
      clone.appendChild(cloneShadowChild(child));
    });
    return clone;
  }

  node.childNodes.forEach((child) => {
    clone.appendChild(cloneNodeDeep(child));
  });
  return clone;
}

function cloneShadowChild(node: Node): Node {
  if (node instanceof HTMLSlotElement) {
    const assigned = node.assignedNodes({ flatten: true });
    const fallback = node.childNodes.length > 0
      ? Array.from(node.childNodes)
      : [];

    const holder = document.createElement('span');
    holder.className = 'export-shadow-slot';
    const children = assigned.length > 0 ? assigned : fallback;

    children.forEach((child) => {
      holder.appendChild(cloneNodeDeep(child));
    });
    return holder;
  }

  return cloneNodeDeep(node);
}
