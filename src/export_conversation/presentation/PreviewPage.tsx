import browser from "webextension-polyfill";
import { render } from "preact";
import { useEffect, useState, useMemo } from "preact/hooks";
import { marked } from "marked";
import katex from "katex";
import "katex/dist/katex.min.css";
import renderMathInElement from "katex/dist/contrib/auto-render.mjs";
import { ExportService, type WordStyle } from "../application/ExportService";
import { Message } from "../../core/domain/entities";
import {
  Download,
  FileText,
  CheckCircle2,
  XCircle,
  User,
  Bot,
  CheckSquare,
  Square,
  ClipboardCheck,
  ClipboardList,
  ClipboardCopy,
  Check,
  Image,
  FileJson,
  FileType,
  FileCode,
  FileOutput,
  Menu,
  AlignLeft,
} from "lucide-preact";
import { SupportModal } from "../../core/presentation/SupportModal";

export function PreviewPage() {
  const [data, setData] = useState<{
    messages: Message[];
    title: string;
  } | null>(null);
  const [status, setStatus] = useState<"idle" | "generating" | "done">("idle");
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [openExportMenu, setOpenExportMenu] = useState<"word" | "pdf" | "clipboard" | null>(null);
  const [hideWatermark, setHideWatermark] = useState(false);
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  // New customization state
  const [fontSize, setFontSize] = useState(15);
  const [bubbleWidth, setBubbleWidth] = useState(85); // Percentage

  const exportService = useMemo(() => new ExportService(), []);

  // Configure marked with math support
  useEffect(() => {
    const mathExtension: any = {
      name: "math",
      level: "inline",
      start(src: string) {
        return src.match(/\$|\\\(|\\\[/)?.index;
      },
      tokenizer(src: string, tokens: any) {
        // Display math $$ ... $$
        const displayMatch = src.match(/^\$\$([\s\S]+?)\$\$/);
        if (displayMatch) {
          return {
            type: "math",
            raw: displayMatch[0],
            text: displayMatch[1],
            display: true,
          };
        }
        // Inline math $ ... $
        const inlineMatch = src.match(/^\$((?:[^\$]|\\\$)+)\$/);
        if (inlineMatch) {
          return {
            type: "math",
            raw: inlineMatch[0],
            text: inlineMatch[1],
            display: false,
          };
        }
        // Display math \[ ... \]
        const blockMatch = src.match(/^\\\[([\s\S]+?)\\\]/);
        if (blockMatch) {
          return {
            type: "math",
            raw: blockMatch[0],
            text: blockMatch[1],
            display: true,
          };
        }
        // Inline math \( ... \)
        const parenMatch = src.match(/^\\\(([\s\S]+?)\\\)/);
        if (parenMatch) {
          return {
            type: "math",
            raw: parenMatch[0],
            text: parenMatch[1],
            display: false,
          };
        }
        return;
      },
      renderer(token: any) {
        if (token.display) {
          return `$$${token.text}$$`;
        } else {
          return `$${token.text}$`;
        }
      },
    };

    marked.use({
      gfm: true,
      breaks: true,
      extensions: [mathExtension],
    });
  }, []);

  useEffect(() => {
    browser.storage.local.get(["export_preview_data"]).then((result: any) => {
      if (result.export_preview_data) {
        setData(result.export_preview_data);
        // Initially all selected
        const ids = new Set<string>(
          result.export_preview_data.messages.map((m: Message) => m.id),
        );
        setSelectedIds(ids);
      }
    });
  }, []);

  useEffect(() => {
    if (data) {
      setTimeout(() => {
        const container = document.getElementById("preview-content");
        if (container) {
          renderMathInElement(container, {
            delimiters: [
              { left: "$$", right: "$$", display: true },
              { left: "$", right: "$", display: false },
              { left: "\\(", right: "\\)", display: false },
              { left: "\\[", right: "\\]", display: true },
            ],
            throwOnError: false,
          });
        }
      }, 100);
    }
  }, [data, isSelectionMode, selectedIds]);

  const getMessagesToExport = () => {
    if (!data) return [];
    return data.messages.filter((m) => selectedIds.has(m.id));
  };

  const handleDownloadPdf = async (style: "conversation" | "flat" = "conversation") => {
    if (!data) return;
    setStatus("generating");
    setIsMenuOpen(false);

    // Temporarily hide checkboxes and other non-pdf elements
    const wasSelectionMode = isSelectionMode;
    setIsSelectionMode(false);
    const mainWrapper = document.querySelector(".preview-container");
    const pdfContent = document.getElementById("preview-content");
    if (mainWrapper) mainWrapper.classList.add("exporting-pdf");
    // Las clases deben ir también en el elemento que captura html2canvas;
    // si sólo están en un ancestro, el clon del PDF no hereda los estilos
    // (y las imágenes se parten entre páginas).
    if (pdfContent) {
      pdfContent.classList.add("exporting-pdf");
      pdfContent.classList.toggle("pdf-flat", style === "flat");
      pdfContent.classList.toggle("hide-watermark", hideWatermark);
    }

    // Wait a bit for the UI to update
    setTimeout(async () => {
      try {
        await exportService.exportToPdfWithCanvas(
          "preview-content",
          `${data.title}.pdf`,
        );
        setStatus("done");
        setIsSelectionMode(wasSelectionMode);
        setTimeout(() => setStatus("idle"), 3000);
        setIsSupportModalOpen(true);
      } catch (err) {
        console.error(err);
        setStatus("idle");
        setIsSelectionMode(wasSelectionMode);
        alert("Error generating PDF");
      } finally {
        if (mainWrapper) mainWrapper.classList.remove("exporting-pdf");
        if (pdfContent) {
          pdfContent.classList.remove("exporting-pdf");
          pdfContent.classList.remove("pdf-flat");
          pdfContent.classList.remove("hide-watermark");
        }
        // La ocultación es sólo para esta exportación: la próxima vuelve a
        // mostrar la marca de agua salvo que se vuelva a pedir.
        setHideWatermark(false);
      }
    }, 800);
  };

  const handleDownloadMarkdown = () => {
    if (!data) return;
    setIsMenuOpen(false);
    const messagesToExport = getMessagesToExport();
    const md = exportService.toMarkdown(messagesToExport, data.title);
    exportService.downloadFile(md, `${data.title}.md`, "text/markdown");
    setIsSupportModalOpen(true);
  };

  const handleDownloadJSON = () => {
    if (!data) return;
    setIsMenuOpen(false);
    const messagesToExport = getMessagesToExport();
    const json = exportService.toJSON(messagesToExport);
    exportService.downloadFile(json, `${data.title}.json`, "application/json");
    setIsSupportModalOpen(true);
  };

  const handleDownloadTXT = () => {
    if (!data) return;
    setIsMenuOpen(false);
    const messagesToExport = getMessagesToExport();
    const txt = exportService.toText(messagesToExport, data.title);
    exportService.downloadFile(txt, `${data.title}.txt`, "text/plain");
    setIsSupportModalOpen(true);
  };

  const handleDownloadWord = async (style: WordStyle = "formatted") => {
    if (!data) return;
    setStatus("generating");
    setIsMenuOpen(false);
    try {
      const messagesToExport = getMessagesToExport();
      const blob = await exportService.toWord(messagesToExport, data.title, style);
      exportService.downloadFile(
        blob,
        `${data.title}.docx`,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      setStatus("done");
      setTimeout(() => setStatus("idle"), 3000);
      setIsSupportModalOpen(true);
    } catch (err) {
      console.error(err);
      setStatus("idle");
      alert("Error generating Word document");
    }
  };

  const handleCopyMarkdown = async () => {
    if (!data) return;
    setIsMenuOpen(false);
    const messagesToExport = getMessagesToExport();
    const ok = await exportService.copyMarkdownToClipboard(messagesToExport, data.title);
    if (ok) {
      setCopyFeedback("¡Markdown copiado al portapapeles!");
      setTimeout(() => setCopyFeedback(null), 2500);
      setIsSupportModalOpen(true);
    }
  };

  const handleCopyJSON = async () => {
    if (!data) return;
    setIsMenuOpen(false);
    const messagesToExport = getMessagesToExport();
    const ok = await exportService.copyJsonToClipboard(messagesToExport);
    if (ok) {
      setCopyFeedback("¡JSON copiado al portapapeles!");
      setTimeout(() => setCopyFeedback(null), 2500);
      setIsSupportModalOpen(true);
    }
  };

  const handleCopyImage = async () => {
    if (!data) return;
    setStatus("generating");
    setIsMenuOpen(false);
    const wasSelectionMode = isSelectionMode;
    setIsSelectionMode(false);

    try {
      const ok = await exportService.copyImageToClipboard("preview-content");
      setIsSelectionMode(wasSelectionMode);
      setStatus("done");
      setTimeout(() => setStatus("idle"), 2000);
      if (ok) {
        setCopyFeedback("¡Imagen copiada al portapapeles!");
        setTimeout(() => setCopyFeedback(null), 2500);
        setIsSupportModalOpen(true);
      }
    } catch (err) {
      console.error(err);
      setIsSelectionMode(wasSelectionMode);
      setStatus("idle");
      alert("Error al copiar imagen");
    }
  };

  const toggleSelection = (id: string) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedIds(newSelected);
  };

  const selectAll = () => {
    if (!data) return;
    setSelectedIds(new Set(data.messages.map((m) => m.id)));
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  if (!data)
    return (
      <div style="padding: 50px; text-align: center; font-family: sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; gap: 20px;">
        <div class="loader"></div>
        <div style="font-size: 18px; color: #3ac200; font-weight: 600;">
          Loading preview...
        </div>
      </div>
    );

  const messagesToShow = isSelectionMode
    ? data.messages
    : data.messages.filter((m) => selectedIds.has(m.id));

  return (
    <div className="preview-container">
      <header className="preview-header">
        <div className="header-left">
          <img src="aiexporter.png" alt="Logo" className="header-logo" />
          <h2>AI Exporter</h2>
        </div>

        <button 
          className="mobile-menu-toggle"
          onClick={() => setIsMenuOpen(!isMenuOpen)}
        >
          {isMenuOpen ? <XCircle size={24} /> : <Menu size={24} />}
        </button>

        <div className={`header-actions ${isMenuOpen ? 'mobile-open' : ''}`}>
          <div className="customizer-group">
            <div className="control-item">
              <span>Text: {fontSize}px</span>
              <input
                type="range"
                min="12"
                max="24"
                value={fontSize}
                onInput={(e) =>
                  setFontSize(parseInt((e.target as HTMLInputElement).value))
                }
              />
            </div>
            <div className="control-item">
              <span>Width: {bubbleWidth}%</span>
              <input
                type="range"
                min="50"
                max="100"
                value={bubbleWidth}
                onInput={(e) =>
                  setBubbleWidth(parseInt((e.target as HTMLInputElement).value))
                }
              />
            </div>
          </div>

          <div className="divider" />

          <button
            onClick={() => {
              setIsSelectionMode(!isSelectionMode);
              if (window.innerWidth < 768) setIsMenuOpen(false);
            }}
            className={`btn-secondary ${isSelectionMode ? "active" : ""}`}
          >
            {isSelectionMode ? (
              <XCircle size={18} />
            ) : (
              <ClipboardList size={18} />
            )}
            {isSelectionMode ? "Close select mode" : "Select messages"}
          </button>

          {isSelectionMode && (
            <div className="selection-quick-actions">
              <button onClick={selectAll} className="btn-text">
                <CheckSquare size={16} /> Select all
              </button>
              <button onClick={deselectAll} className="btn-text">
                <Square size={16} /> Deselect all
              </button>
            </div>
          )}

          <div className="divider" />

          <div className="export-buttons-group">
            <div className="export-dropdown-wrap">
              <button
                onClick={() => setOpenExportMenu(openExportMenu === "word" ? null : "word")}
                disabled={status === "generating"}
                className="btn-primary"
              >
                {status === "generating" ? (
                  <div class="spinner"></div>
                ) : (
                  <FileText size={18} />
                )}
                {status === "generating" ? "..." : "Word"}
              </button>
              {openExportMenu === "word" && (
                <div className="export-dropdown-menu">
                  <button
                    className="export-dropdown-item"
                    onClick={() => {
                      setOpenExportMenu(null);
                      handleDownloadWord("formatted");
                    }}
                  >
                    <FileText size={15} /> Formatted (colors)
                  </button>
                  <button
                    className="export-dropdown-item"
                    onClick={() => {
                      setOpenExportMenu(null);
                      handleDownloadWord("basic");
                    }}
                  >
                    <AlignLeft size={15} /> Basic (plain)
                  </button>
                </div>
              )}
            </div>

            <div className="export-dropdown-wrap">
              <button
                onClick={() => setOpenExportMenu(openExportMenu === "pdf" ? null : "pdf")}
                disabled={status === "generating"}
                className="btn-primary"
              >
                {status === "generating" ? (
                  <div class="spinner"></div>
                ) : (
                  <FileOutput size={18} />
                )}
                {status === "generating" ? "..." : "PDF"}
              </button>
              {openExportMenu === "pdf" && (
                <div className="export-dropdown-menu">
                  <button
                    className={`export-dropdown-item watermark-toggle ${hideWatermark ? "active" : ""}`}
                    onClick={() => setHideWatermark((value) => !value)}
                  >
                    {hideWatermark ? <CheckSquare size={15} /> : <Square size={15} />}
                    <span>Ocultar marca de agua</span>
                    <span className="free-badge">Gratis</span>
                  </button>
                  <div className="export-dropdown-divider" />
                  <button
                    className="export-dropdown-item"
                    onClick={() => {
                      setOpenExportMenu(null);
                      handleDownloadPdf("conversation");
                    }}
                  >
                    <FileOutput size={15} /> Conversation design
                  </button>
                  <button
                    className="export-dropdown-item"
                    onClick={() => {
                      setOpenExportMenu(null);
                      handleDownloadPdf("flat");
                    }}
                  >
                    <AlignLeft size={15} /> Flat design
                  </button>
                </div>
              )}
            </div>

            <button onClick={handleDownloadMarkdown} className="btn-primary">
              <FileCode size={18} />
              MD
            </button>

            <button onClick={handleDownloadJSON} className="btn-primary">
              <FileJson size={18} />
              JSON
            </button>

            <button onClick={handleDownloadTXT} className="btn-primary">
              <FileType size={18} />
              TXT
            </button>

            {/* Menú de Copiar al portapapeles */}
            <div className="export-dropdown-wrap">
              <button
                className="btn-primary btn-clipboard"
                onClick={() => setOpenExportMenu(openExportMenu === "clipboard" ? null : "clipboard")}
                title="Copiar al portapapeles"
              >
                <ClipboardCopy size={18} />
                Copiar
              </button>
              {openExportMenu === "clipboard" && (
                <div className="export-dropdown-menu">
                  <button
                    className="export-dropdown-item"
                    onClick={() => {
                      setOpenExportMenu(null);
                      handleCopyMarkdown();
                    }}
                  >
                    <FileCode size={15} /> Copiar Markdown
                  </button>
                  <button
                    className="export-dropdown-item"
                    onClick={() => {
                      setOpenExportMenu(null);
                      handleCopyJSON();
                    }}
                  >
                    <FileJson size={15} /> Copiar JSON
                  </button>
                  <button
                    className="export-dropdown-item"
                    onClick={() => {
                      setOpenExportMenu(null);
                      handleCopyImage();
                    }}
                  >
                    <Image size={15} /> Copiar Imagen (PNG)
                  </button>
                </div>
              )}
            </div>
          </div>

          <button onClick={() => window.close()} className="btn-close desktop-only">
            <XCircle size={18} />
          </button>
        </div>
      </header>

      <main className="preview-main">
        <div id="preview-content" className="preview-content-area">
          <div className="content-header">
            <h1>{data.title}</h1>
          </div>

          {messagesToShow.map((msg) => {
            const isUser = msg.role === "user";
            const isSelected = selectedIds.has(msg.id);

            return (
              <div
                key={msg.id}
                className={`message-row ${isUser ? "user-row" : "ai-row"} ${isSelectionMode ? 'with-selection' : ''}`}
              >
                {isSelectionMode && (
                  <div
                    className="selection-checkbox"
                    onClick={() => toggleSelection(msg.id)}
                  >
                    {isSelected ? (
                      <CheckCircle2 size={24} color="#3ac200" />
                    ) : (
                      <div className="checkbox-empty" />
                    )}
                  </div>
                )}

                {!isUser && (
                  <div className="avatar ai-avatar no-pdf">
                    <Bot size={20} />
                  </div>
                )}

                <div className="message-wrapper">
                  <div className="role-name">
                    {isUser ? "You" : "AI Assistant"}
                  </div>
                  <div
                    className={`bubble ${isUser ? "user-bubble" : "ai-bubble"}`}
                  >
                    <div
                      className="content"
                      dangerouslySetInnerHTML={{
                        __html: marked.parse(msg.content) as string,
                      }}
                    />
                  </div>
                </div>

                {isUser && (
                  <div className="avatar user-avatar no-pdf">
                    <User size={20} />
                  </div>
                )}
              </div>
            );
          })}

          <footer className="content-footer">
            <img src="aiexporter.png" alt="AI Exporter" className="footer-logo" />
            <span>Exported with AI Exporter</span>
            <span className="footer-separator">·</span>
            <a
              href="https://inled.es"
              target="_blank"
              rel="noopener noreferrer"
              title="Visitar inled.es"
            >
              inled.es
            </a>
          </footer>
        </div>
      </main>

      {copyFeedback && (
        <div className="clipboard-toast">
          <Check size={16} />
          <span>{copyFeedback}</span>
        </div>
      )}

      <SupportModal
        isOpen={isSupportModalOpen}
        onClose={() => setIsSupportModalOpen(false)}
      />

      <style>{`
        :root {
          --primary-color: #3ac200;
          --primary-hover: #32a800;
          --bg-color: #ffffff;
          --text-main: #111827;
          --text-muted: #6b7280;
          --user-bubble: #f3f4f6;
          --ai-bubble: #ffffff;
          --border-color: #e5e7eb;
        }

        body {
          margin: 0;
          padding: 0;
          background: #f9fafb;
          -webkit-tap-highlight-color: transparent;
        }

        .preview-container {
          display: flex;
          flex-direction: column;
          min-height: 100vh;
          font-family: Inter, system-ui, -apple-system, sans-serif;
          color: var(--text-main);
        }

        .preview-header {
          background: white;
          padding: 12px 30px;
          border-bottom: 1px solid var(--border-color);
          display: flex;
          justify-content: space-between;
          align-items: center;
          position: sticky;
          top: 0;
          z-index: 1000;
          box-shadow: 0 1px 3px rgba(0,0,0,0.05);
        }

        .header-left {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .header-logo {
          width: 32px;
          height: 32px;
          border-radius: 6px;
        }

        .header-left h2 {
          margin: 0;
          font-size: 18px;
          font-weight: 700;
          color: var(--primary-color);
        }

        .header-actions {
          display: flex;
          gap: 15px;
          align-items: center;
        }

        .mobile-menu-toggle {
          display: none;
          background: none;
          border: none;
          color: var(--text-main);
          cursor: pointer;
          padding: 5px;
        }

        .customizer-group {
          display: flex;
          gap: 20px;
          background: #f3f4f6;
          padding: 6px 15px;
          border-radius: 10px;
          align-items: center;
        }

        .control-item {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }

        .control-item span {
          font-size: 11px;
          font-weight: 700;
          color: var(--text-muted);
          text-transform: uppercase;
        }

        .control-item input {
          width: 80px;
          accent-color: var(--primary-color);
          cursor: pointer;
        }

        .export-buttons-group {
          display: flex;
          gap: 8px;
          align-items: center;
        }

        .export-dropdown-wrap {
          position: relative;
        }

        .export-dropdown-menu {
          position: absolute;
          top: calc(100% + 6px);
          right: 0;
          min-width: 210px;
          background: white;
          border: 1px solid var(--border-color);
          border-radius: 10px;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
          padding: 6px;
          z-index: 2000;
          display: flex;
          flex-direction: column;
          gap: 2px;
        }

        .export-dropdown-item {
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
          text-align: left;
          background: transparent;
          border: none;
          border-radius: 7px;
          padding: 9px 10px;
          font-size: 13px;
          font-weight: 500;
          color: var(--text-main);
          cursor: pointer;
          white-space: nowrap;
        }

        .export-dropdown-item:hover {
          background: #f3f4f6;
        }

        .btn-primary {
          background: var(--primary-color);
          color: white;
          border: none;
          padding: 8px 16px;
          border-radius: 8px;
          cursor: pointer;
          font-weight: 600;
          font-size: 14px;
          display: flex;
          align-items: center;
          gap: 8px;
          transition: all 0.2s ease;
          white-space: nowrap;
        }

        .btn-primary:hover {
          background: var(--primary-hover);
          transform: translateY(-1px);
          box-shadow: 0 4px 6px rgba(58, 194, 0, 0.2);
        }

        .btn-secondary {
          background: white;
          color: var(--text-main);
          border: 1px solid var(--border-color);
          padding: 8px 16px;
          border-radius: 8px;
          cursor: pointer;
          font-weight: 500;
          font-size: 14px;
          display: flex;
          align-items: center;
          gap: 8px;
          transition: all 0.2s ease;
          white-space: nowrap;
        }

        .btn-secondary:hover {
          background: #f9fafb;
          border-color: #d1d5db;
        }

        .btn-secondary.active {
          background: #ecfdf5;
          border-color: var(--primary-color);
          color: var(--primary-color);
        }

        .btn-text {
          background: transparent;
          border: none;
          color: var(--text-muted);
          cursor: pointer;
          font-size: 13px;
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 4px 8px;
          border-radius: 4px;
        }

        .btn-text:hover {
          color: var(--text-main);
          background: #f3f4f6;
        }

        .btn-close {
          background: transparent;
          border: none;
          color: var(--text-muted);
          cursor: pointer;
          padding: 8px;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: color 0.2s;
        }

        .btn-close:hover {
          color: #ef4444;
        }

        .divider {
          width: 1px;
          height: 24px;
          background: var(--border-color);
          margin: 0 5px;
        }

        .selection-quick-actions {
          display: flex;
          gap: 5px;
        }

        .preview-main {
          flex: 1;
          padding: 40px 20px;
          display: flex;
          justify-content: center;
          background: #f9fafb;
        }

        .preview-content-area {
          width: 100%;
          max-width: 900px;
          background: white;
          padding: 60px;
          box-sizing: border-box;
          color-scheme: light;
          box-shadow: 0 4px 20px rgba(0,0,0,0.05);
          border-radius: 12px;
        }

        .exporting-pdf .no-pdf {
          display: none !important;
        }

        .exporting-pdf .preview-content-area,
        .preview-content-area.exporting-pdf {
          box-shadow: none !important;
          padding: 40px !important;
          border-radius: 0 !important;
        }

        /* Diseño plano: sin burbujas ni avatares, pensado para lectura e impresión */
        .pdf-flat .preview-content-area {
          box-shadow: none !important;
          border-radius: 0 !important;
        }

        .pdf-flat .content-header {
          text-align: left;
          margin-bottom: 30px;
        }

        .pdf-flat .avatar {
          display: none !important;
        }

        .pdf-flat .message-row {
          display: block;
          margin-bottom: 22px;
        }

        .pdf-flat .message-wrapper,
        .pdf-flat .user-row .message-wrapper,
        .pdf-flat .ai-row .message-wrapper {
          max-width: 100%;
          align-items: flex-start;
        }

        .pdf-flat .role-name {
          text-transform: none;
          font-size: 13px;
          font-weight: 700;
          color: #111827;
          margin-bottom: 6px;
        }

        .pdf-flat .bubble {
          background: transparent !important;
          border: none !important;
          box-shadow: none !important;
          border-radius: 0 !important;
          padding: 0 !important;
        }

        .content-header {
          text-align: center;
          margin-bottom: 50px;
        }

        .content-header h1 {
          font-size: 28px;
          font-weight: 800;
          color: #111827;
          margin: 0;
          word-break: break-word;
        }

        .message-row {
          display: flex;
          margin-bottom: 35px;
          gap: 16px;
          width: 100%;
          position: relative;
          page-break-inside: avoid;
          break-inside: avoid;
        }

        .user-row { justify-content: flex-end; }
        .ai-row { justify-content: flex-start; }

        .selection-checkbox {
          position: absolute;
          left: -45px;
          top: 15px;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          width: 30px;
          height: 30px;
          transition: transform 0.2s;
          z-index: 10;
        }

        .selection-checkbox:hover {
          transform: scale(1.1);
        }

        .checkbox-empty {
          width: 22px;
          height: 22px;
          border: 2px solid #d1d5db;
          border-radius: 50%;
          background: white;
        }

        .avatar {
          width: 40px;
          height: 40px;
          border-radius: 10px;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-top: 5px;
          flex-shrink: 0;
        }

        .user-avatar { background: #f3f4f6; color: #6b7280; }
        .ai-avatar { background: #ecfdf5; color: var(--primary-color); }

        .message-wrapper {
          max-width: ${bubbleWidth}%;
          display: flex;
          flex-direction: column;
        }

        .user-row .message-wrapper { align-items: flex-end; }
        .ai-row .message-wrapper { align-items: flex-start; }

        .role-name {
          font-size: 12px;
          font-weight: 600;
          color: var(--text-muted);
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.025em;
        }

        .bubble {
          padding: 16px 20px;
          border-radius: 18px;
          font-size: ${fontSize}px;
          line-height: 1.6;
          box-shadow: 0 1px 2px rgba(0,0,0,0.05);
          width: 100%;
          word-break: break-word;
        }

        .user-bubble {
          background-color: var(--user-bubble);
          color: #1f2937;
          border-top-right-radius: 4px;
        }

        .ai-bubble {
          background-color: var(--ai-bubble);
          color: #1f2937;
          border: 1px solid var(--border-color);
          border-top-left-radius: 4px;
        }

        /* Tipografía base para contenido nuevo o no reconocido. */
        .content p {
          margin: 0.6em 0;
        }

        .content h1, .content h2, .content h3,
        .content h4, .content h5, .content h6 {
          line-height: 1.3;
          margin: 1em 0 0.45em;
        }

        .content ul, .content ol {
          margin: 0.6em 0;
          padding-left: 1.4em;
        }

        .content li {
          margin: 0.25em 0;
        }

        .content blockquote {
          margin: 0.8em 0;
          padding: 0.4em 0 0.4em 1em;
          border-left: 3px solid #d1d5db;
          color: #4b5563;
        }

        .content hr {
          border: 0;
          border-top: 1px solid #e5e7eb;
          margin: 1.2em 0;
        }

        .content a {
          color: #2563eb;
          text-decoration: underline;
          text-underline-offset: 2px;
        }

        .content img {
          display: block;
          max-width: 100%;
          height: auto;
          margin: 10px 0;
          border-radius: 8px;
          object-fit: contain;
        }

        .content picture {
          display: block;
          max-width: 100%;
        }

        /* Los shadow roots clonados se envuelven en un span para sustituir
           los <slot>; no debe alterar el flujo del contenido. */
        .content .export-shadow-slot {
          display: contents;
        }

        /* Fallback para bloques que los adaptadores no reconocen: se muestran
           con un estilo neutro en lugar de desaparecer. */
        .content .export-fallback-block {
          display: block;
          margin: 14px 0;
          padding: 12px 14px;
          border: 1px solid #e5e7eb;
          border-radius: 10px;
          background: #fafafa;
        }

        .content .export-fallback-block > :first-child {
          margin-top: 0;
        }

        .content .export-fallback-block > :last-child {
          margin-bottom: 0;
        }

        .content .export-fallback-control {
          display: inline-block;
          margin: 2px 4px 2px 0;
          padding: 2px 8px;
          border: 1px solid #d1d5db;
          border-radius: 6px;
          background: #f9fafb;
          color: #374151;
        }

        .content .export-media-fallback {
          margin: 14px 0;
          padding: 12px 14px;
          border: 1px dashed #cbd5e1;
          border-radius: 10px;
          background: #f8fafc;
        }

        .content .rendered-canvas {
          background: #ffffff;
          border: 1px solid #e5e7eb;
        }

        /* Composiciones mosaico: ChatGPT/Gemini agrupan imágenes y pies de
           foto en <figure>. Sin esto, los subtítulos se mezclaban con el texto. */
        .content figure {
          margin: 18px 0;
          max-width: 100%;
        }

        .content figure img {
          margin-bottom: 6px;
        }

        .content figcaption {
          font-size: 0.85em;
          line-height: 1.45;
          color: #6b7280;
          text-align: center;
          margin-top: 4px;
        }

        .content figcaption p {
          margin: 0;
        }

        /* html2pdf corta el lienzo por páginas; una imagen más alta que la
           página aparece partida. Se limita también su altura. */
        .exporting-pdf .content img {
          max-width: 100% !important;
          max-height: 165mm !important;
          width: auto !important;
          height: auto !important;
          break-inside: avoid;
          page-break-inside: avoid;
        }

        .content pre {
          background: #1e293b !important;
          color: #f8fafc !important;
          padding: 16px !important;
          border-radius: 12px !important;
          font-size: 14px !important;
          margin: 15px 0 !important;
          overflow-x: auto !important;
          white-space: pre-wrap !important;
          word-break: break-all !important;
          display: block !important;
        }

        /* Modern, clean table styles with borders and alternating rows */
        .content table {
          width: 100%;
          border-collapse: collapse;
          margin: 18px 0;
          font-size: 0.92em;
          line-height: 1.5;
          border: 1px solid #d1d5db;
          border-radius: 8px;
          overflow: hidden;
          background-color: #ffffff;
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
        }

        .content thead {
          background-color: #f8fafc;
          border-bottom: 2px solid #cbd5e1;
        }

        .content th {
          padding: 10px 14px;
          font-weight: 600;
          color: #1e293b;
          text-align: left;
          border: 1px solid #d1d5db;
          background-color: #f8fafc;
          letter-spacing: 0.01em;
        }

        .content td {
          padding: 9px 14px;
          color: #334155;
          border: 1px solid #e5e7eb;
          vertical-align: top;
        }

        .content tbody tr:nth-child(even) {
          background-color: #f9fafb;
        }

        .content tbody tr:hover {
          background-color: #f1f5f9;
        }

        .content th[align="center"],
        .content td[align="center"] {
          text-align: center;
        }

        .content th[align="right"],
        .content td[align="right"] {
          text-align: right;
        }

        .content th[align="left"],
        .content td[align="left"] {
          text-align: left;
        }

        /* PDF export table overrides */
        .exporting-pdf .content table {
          display: table !important;
          width: 100% !important;
          margin: 12px 0 !important;
          page-break-inside: auto;
          font-size: 8.5pt !important;
          border: 1px solid #cbd5e1 !important;
        }

        .exporting-pdf .content tr {
          page-break-inside: avoid !important;
          page-break-after: auto;
        }

        .exporting-pdf .content th,
        .exporting-pdf .content td {
          padding: 6px 10px !important;
          border: 1px solid #cbd5e1 !important;
        }

        .exporting-pdf .content th {
          background-color: #f1f5f9 !important;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }

        .exporting-pdf .content tbody tr:nth-child(even) {
          background-color: #f8fafc !important;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }

        /* Renderizado de gráficos interactivos, SVG y widgets */
        .content svg {
          max-width: 100%;
          height: auto;
          vertical-align: middle;
        }

        .content img.rendered-canvas {
          max-width: 100%;
          height: auto;
          border-radius: 8px;
          box-shadow: 0 1px 4px rgba(0,0,0,0.08);
          background: #ffffff;
          margin: 12px 0;
          display: block;
        }

        .content details {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 10px 14px;
          margin: 12px 0;
        }

        .content summary {
          font-weight: 600;
          cursor: pointer;
          color: #1e293b;
          outline: none;
        }

        .content details[open] summary {
          margin-bottom: 8px;
          border-bottom: 1px solid #e2e8f0;
          padding-bottom: 6px;
        }

        .content blockquote {
          border-left: 4px solid var(--primary-color);
          background: #f9fafb;
          margin: 14px 0;
          padding: 8px 16px;
          color: #4b5563;
          border-radius: 0 8px 8px 0;
        }

        .content code:not(pre code) {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 0.9em;
          background: #f1f5f9;
          color: #0f172a;
          padding: 2px 6px;
          border-radius: 4px;
        }

        .btn-clipboard {
          background: #3b82f6 !important;
          border-color: #3b82f6 !important;
        }

        .btn-clipboard:hover {
          background: #2563eb !important;
          border-color: #2563eb !important;
        }

        .clipboard-toast {
          position: fixed;
          bottom: 24px;
          left: 50%;
          transform: translateX(-50%);
          background: #111827;
          color: #ffffff;
          padding: 10px 18px;
          border-radius: 24px;
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 14px;
          font-weight: 500;
          box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.25);
          z-index: 10000;
          animation: toastSlideUp 0.2s ease-out;
        }

        @keyframes toastSlideUp {
          from {
            opacity: 0;
            transform: translate(-50%, 10px);
          }
          to {
            opacity: 1;
            transform: translate(-50%, 0);
          }
        }

        @media (max-width: 768px) {
          .preview-header {
            padding: 10px 15px;
          }

          .mobile-menu-toggle {
            display: block;
          }

          .header-actions {
            display: none;
            position: absolute;
            top: 100%;
            left: 0;
            right: 0;
            background: white;
            flex-direction: column;
            padding: 20px;
            gap: 15px;
            border-bottom: 1px solid var(--border-color);
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
            align-items: stretch;
          }

          .header-actions.mobile-open {
            display: flex;
          }

          .customizer-group {
            flex-direction: column;
            align-items: stretch;
            gap: 10px;
          }

          .control-item input {
            width: 100%;
          }

          .export-buttons-group {
            flex-wrap: wrap;
            justify-content: center;
          }

          .btn-primary, .btn-secondary {
            justify-content: center;
          }

          .divider {
            display: none;
          }

          .desktop-only {
            display: none;
          }

          .preview-main {
            padding: 10px;
          }

          .preview-content-area {
            padding: 30px 15px;
          }

          .content-header h1 {
            font-size: 22px;
          }

          .message-row {
            gap: 8px;
            margin-bottom: 20px;
          }

          .avatar {
            width: 32px;
            height: 32px;
          }

          .bubble {
            padding: 12px 15px;
            font-size: ${fontSize}px;
          }

          .message-wrapper {
            max-width: ${bubbleWidth}%;
          }

          .selection-checkbox {
            left: -5px;
            top: -10px;
            background: white;
            border-radius: 50%;
            box-shadow: 0 2px 4px rgba(0,0,0,0.1);
          }

          .with-selection {
            padding-left: 10px;
          }

          .bubble .content {
            overflow-x: auto;
          }
        }

        /* Tables & Pre again for mobile */
        .content table {
          font-size: 0.85em;
        }

        .content-footer {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          flex-wrap: wrap;
          font-size: 11px;
          color: #9ca3af;
          margin-top: 30px;
          padding: 20px 0;
          border-top: 1px solid #f3f4f6;
        }

        .content-footer .footer-logo {
          width: 16px;
          height: 16px;
          border-radius: 4px;
          margin: 0;
        }

        .content-footer a {
          color: #3ac200;
          font-weight: 600;
          text-decoration: underline;
          text-underline-offset: 2px;
        }

        .content-footer a:hover {
          color: #32a800;
        }

        .exporting-pdf .content-footer.hide-watermark,
        .exporting-pdf .hide-watermark .content-footer,
        .hide-watermark .content-footer {
          display: none !important;
        }

        .watermark-toggle {
          justify-content: flex-start;
        }

        .watermark-toggle.active {
          color: #166534;
          background: #f0fdf4;
        }

        .free-badge {
          margin-left: auto;
          padding: 2px 6px;
          border-radius: 999px;
          background: #dcfce7;
          color: #166534;
          font-size: 10px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.03em;
        }

        .export-dropdown-divider {
          height: 1px;
          margin: 4px 6px;
          background: #f3f4f6;
        }
      `}</style>
    </div>
  );
}

const container = document.getElementById("preview-app");
if (container) {
  render(<PreviewPage />, container);
}
