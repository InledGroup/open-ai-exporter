import browser from "webextension-polyfill";
import { useState, useEffect } from "preact/hooks";
import { ExportService } from "../export_conversation/application/ExportService";
import { Message } from "../core/domain/entities";
import {
  FileText,
  CheckSquare,
  MousePointer2,
  RotateCcw,
  RefreshCw,
  XCircle,
  CheckCircle2,
  FileJson,
  FileType,
  FileCode,
  FileOutput,
  Github,
  Star,
  ExternalLink,
  AlignLeft,
  Globe,
  ClipboardCopy,
  Check,
} from "lucide-preact";
import { SupportModal } from "../core/presentation/SupportModal";

type ExportType = "md" | "pdf_advanced" | "word" | "word_basic" | "json" | "txt";

export function PopupApp() {
  const [data, setData] = useState<{
    messages: Message[];
    selectedIds: string[];
    title: string;
    selectionModeEnabled: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<{
    title: string;
    hint: string;
    canReload: boolean;
  } | null>(null);
  const [exporting, setExporting] = useState<ExportType | null>(null);
  const [wordMenuOpen, setWordMenuOpen] = useState<"main" | "selection" | null>(null);
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [pageInfo, setPageInfo] = useState<{
    title: string;
    url: string;
    favIconUrl?: string;
  } | null>(null);
  const exportService = new ExportService();

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const requestMessages = (tabId: number) =>
    browser.tabs.sendMessage(tabId, { action: "GET_MESSAGES" }) as Promise<any>;

  const injectContentScript = async (tabId: number) => {
    try {
      await (browser as any).scripting.executeScript({
        target: { tabId },
        files: ["loader.js"],
      });
      return true;
    } catch (err) {
      console.warn("AI Exporter: no se pudo inyectar el content script", err);
      return false;
    }
  };

  const waitForContentScript = async (tabId: number) => {
    let lastError: unknown = null;

    // El loader importa content.js de forma asíncrona. En webs pesadas como
    // Gemini el hilo principal puede tardar varios segundos; sondeamos hasta
    // 15 s y reintentamos la inyección por si el primer loader se perdió.
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await sleep(attempt === 0 ? 100 : 250);
      try {
        return await requestMessages(tabId);
      } catch (err) {
        lastError = err;
      }

      if (attempt === 20 || attempt === 40) {
        await injectContentScript(tabId);
      }
    }

    throw lastError || new Error("Content script timeout");
  };

  const getMessagesFromTab = async (tabId: number) => {
    try {
      // Si ya hay un content script escuchando, responde al momento.
      return await requestMessages(tabId);
    } catch {
      // La pestaña se abrió antes de instalar/actualizar la extensión.
      await injectContentScript(tabId);
      return waitForContentScript(tabId);
    }
  };

  const fetchData = async (tabIdOverride?: number) => {
    setLoading(true);
    setError(null);
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      const tabId = tabIdOverride ?? tabs[0]?.id;
      if (!tabId) {
        setError({
          title: "Pestaña no encontrada.",
          hint: "Abre una conversación y vuelve a intentarlo.",
          canReload: false,
        });
        return;
      }

      const tab = await browser.tabs.get(tabId).catch(() => null);
      if (tab) {
        setPageInfo({
          title: tab.title || "",
          url: tab.url || "",
          favIconUrl: tab.favIconUrl,
        });
      }

      const response = await getMessagesFromTab(tabId);

      if (!response) {
        setError({
          title: "Esta página no es compatible con AI Exporter.",
          hint: "Abre una conversación de ChatGPT, Claude, Gemini, NotebookLM, Google AI Mode, DeepSeek, Perplexity o Kimi.",
          canReload: false,
        });
      } else {
        setData(response);
      }
    } catch (err) {
      setError({
        title: "No se pudo conectar con la página.",
        hint: "Recarga la pestaña para que la extensión vuelva a inyectarse y reintenta.",
        canReload: true,
      });
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const reloadPage = async () => {
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      const tabId = tabs[0]?.id;
      if (!tabId) return;

      setReloading(true);
      setError(null);
      setLoading(true);

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          browser.tabs.onUpdated.removeListener(listener);
          resolve();
        };
        const listener = (id: number, info: any) => {
          if (id === tabId && info.status === "complete") finish();
        };

        browser.tabs.onUpdated.addListener(listener);
        browser.tabs.reload(tabId).catch(finish);
        setTimeout(finish, 15000);
      });

      await sleep(400);
      await fetchData(tabId);
    } catch (err) {
      console.error(err);
      setError({
        title: "No se pudo recargar la pestaña.",
        hint: "Recárgala manualmente y vuelve a abrir la extensión.",
        canReload: true,
      });
      setLoading(false);
    } finally {
      setReloading(false);
    }
  };

  useEffect(() => {
    fetchData();

    const messageListener = (request: any) => {
      if (request.action === "SELECTION_CHANGED") {
        setData((prev) =>
          prev ? { ...prev, selectedIds: request.selectedIds } : null,
        );
      }
    };
    browser.runtime.onMessage.addListener(messageListener);
    return () => browser.runtime.onMessage.removeListener(messageListener);
  }, []);

  const toggleSelectionMode = async () => {
    if (!data) return;
    const nextMode = !data.selectionModeEnabled;
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      const tabId = tabs[0]?.id;
      if (tabId) {
        await browser.tabs.sendMessage(
          tabId,
          { action: "TOGGLE_SELECTION_MODE", enabled: nextMode }
        );
        setData({
          ...data,
          selectionModeEnabled: nextMode,
          selectedIds: nextMode ? data.selectedIds : [],
        });
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleSelectAll = async (select: boolean) => {
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      const tabId = tabs[0]?.id;
      if (tabId) {
        const response = await browser.tabs.sendMessage(
          tabId,
          { action: "SELECT_ALL", select }
        ) as any;
        if (response?.selectedIds) {
          setData((prev) =>
            prev ? { ...prev, selectedIds: response.selectedIds } : null,
          );
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleExport = async (type: ExportType, onlySelected: boolean) => {
    if (!data || data.messages.length === 0) return;

    let messagesToExport = data.messages;
    if (onlySelected && data.selectedIds.length > 0) {
      messagesToExport = data.messages.filter((m) =>
        data.selectedIds.includes(m.id),
      );
    }

    if (type === "pdf_advanced") {
      await browser.storage.local.set({
        export_preview_data: {
          messages: messagesToExport,
          title: data.title,
        },
      });
      browser.tabs.create({ url: browser.runtime.getURL("preview.html") });
      window.close();
      return;
    }

    setExporting(type);
    try {
      if (type === "md") {
        const content = exportService.toMarkdown(messagesToExport, data.title);
        exportService.downloadFile(
          content,
          `${data.title}.md`,
          "text/markdown",
        );
      } else if (type === "json") {
        const content = exportService.toJSON(messagesToExport);
        exportService.downloadFile(
          content,
          `${data.title}.json`,
          "application/json",
        );
      } else if (type === "txt") {
        const content = exportService.toText(messagesToExport, data.title);
        exportService.downloadFile(content, `${data.title}.txt`, "text/plain");
      } else if (type === "word" || type === "word_basic") {
        const blob = await exportService.toWord(
          messagesToExport,
          data.title,
          type === "word_basic" ? "basic" : "formatted",
        );
        exportService.downloadFile(
          blob,
          `${data.title}.docx`,
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        );
      }
      setTimeout(() => setExporting(null), 1500);
      setTimeout(() => setIsSupportModalOpen(true), 600);
    } catch (err) {
      console.error(err);
      setExporting(null);
      alert("Error al exportar");
    }
  };

  const handleCopyClipboard = async (format: "md" | "json", onlySelected: boolean) => {
    if (!data || data.messages.length === 0) return;

    let messagesToExport = data.messages;
    if (onlySelected && data.selectedIds.length > 0) {
      messagesToExport = data.messages.filter((m) =>
        data.selectedIds.includes(m.id),
      );
    }

    try {
      if (format === "md") {
        await exportService.copyMarkdownToClipboard(messagesToExport, data.title);
        setCopyFeedback("¡MD copiado al portapapeles!");
      } else {
        await exportService.copyJsonToClipboard(messagesToExport);
        setCopyFeedback("¡JSON copiado al portapapeles!");
      }
      setTimeout(() => setCopyFeedback(null), 2000);
      setTimeout(() => setIsSupportModalOpen(true), 500);
    } catch (err) {
      console.error(err);
      alert("Error al copiar al portapapeles");
    }
  };

  if (loading)
    return (
      <div className="popup-container loading-state">
        <div className="spinner-green"></div>
        <p>Searching messages...</p>
      </div>
    );

  if (error)
    return (
      <div className="popup-container error-state">
        <XCircle size={32} color="#ef4444" />
        <p className="error-text">{error.title}</p>
        <p className="error-hint">{error.hint}</p>
        <div className="error-actions">
          {error.canReload && (
            <button
              onClick={reloadPage}
              className="btn-reload"
              disabled={reloading || loading}
            >
              <RefreshCw size={14} />
              {reloading ? "Recargando..." : "Recargar pestaña"}
            </button>
          )}
          <button
            onClick={() => fetchData()}
            className="btn-retry"
            disabled={reloading || loading}
          >
            <RotateCcw size={14} />
            {loading ? "Comprobando..." : "Reintentar"}
          </button>
        </div>
      </div>
    );

  return (
    <div className="popup-container">
      {pageInfo && (
        <div className="page-info-card" title={pageInfo.url}>
          <div className="page-info-favicon">
            {pageInfo.favIconUrl ? (
              <img
                src={pageInfo.favIconUrl}
                alt=""
                referrerPolicy="no-referrer"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
            ) : (
              <Globe size={16} color="#6b7280" />
            )}
          </div>
          <div className="page-info-text">
            <div className="page-info-title">
              {pageInfo.title || "AI Exporter"}
            </div>
            <div className="page-info-url">{pageInfo.url}</div>
          </div>
        </div>
      )}

      <header className="popup-header">
        <div className="header-logo-container">
          <img src="aiexporter.png" className="app-logo" alt="logo" />
          <h1 className="app-title">AI Exporter</h1>
        </div>
      </header>

      <div className="popup-body">
        <div className="export-grid">
          <button
            onClick={() => handleExport("md", false)}
            disabled={!!exporting}
            className="export-card"
          >
            <FileCode size={18} className="card-icon" />
            <span className="card-label">MD</span>
          </button>

          <button
            onClick={() => handleExport("pdf_advanced", false)}
            disabled={!!exporting}
            className="export-card"
          >
            <FileOutput size={18} className="card-icon" />
            <span className="card-label">PDF</span>
          </button>

          <div className="export-card-wrap">
            <button
              onClick={() => setWordMenuOpen(wordMenuOpen === "main" ? null : "main")}
              disabled={!!exporting}
              className="export-card"
            >
              {exporting === "word" || exporting === "word_basic" ? (
                <div className="spinner-small" />
              ) : (
                <FileText size={18} className="card-icon" />
              )}
              <span className="card-label">WORD</span>
            </button>
            {wordMenuOpen === "main" && (
              <div className="export-menu">
                <button
                  className="export-menu-item"
                  onClick={() => {
                    setWordMenuOpen(null);
                    handleExport("word", false);
                  }}
                >
                  <FileText size={13} /> Formatted (colors)
                </button>
                <button
                  className="export-menu-item"
                  onClick={() => {
                    setWordMenuOpen(null);
                    handleExport("word_basic", false);
                  }}
                >
                  <AlignLeft size={13} /> Basic (plain)
                </button>
              </div>
            )}
          </div>

          <button
            onClick={() => handleExport("json", false)}
            disabled={!!exporting}
            className="export-card"
          >
            <FileJson size={18} className="card-icon" />
            <span className="card-label">JSON</span>
          </button>

          <button
            onClick={() => handleExport("txt", false)}
            disabled={!!exporting}
            className="export-card"
          >
            <FileType size={18} className="card-icon" />
            <span className="card-label">TXT</span>
          </button>

          <button
            onClick={toggleSelectionMode}
            className={`filter-toggle-btn ${data?.selectionModeEnabled ? "active" : ""}`}
          >
            {data?.selectionModeEnabled ? (
              <>
                <CheckCircle2 size={14} />
                <span>Filtering enabled</span>
              </>
            ) : (
              <>
                <MousePointer2 size={14} />
                <span>Filter messages to export</span>
              </>
            )}
          </button>
        </div>

        <div className="clipboard-actions-bar">
          <button
            onClick={() => handleCopyClipboard("md", false)}
            disabled={!data || data.messages.length === 0}
            className="btn-clipboard-quick"
            title="Copiar Markdown al portapapeles"
          >
            <ClipboardCopy size={13} />
            <span>Copiar MD</span>
          </button>
          <button
            onClick={() => handleCopyClipboard("json", false)}
            disabled={!data || data.messages.length === 0}
            className="btn-clipboard-quick"
            title="Copiar JSON al portapapeles"
          >
            <ClipboardCopy size={13} />
            <span>Copiar JSON</span>
          </button>
        </div>

        {copyFeedback && (
          <div className="popup-copy-toast">
            <Check size={13} />
            <span>{copyFeedback}</span>
          </div>
        )}

        {data?.selectionModeEnabled && (
          <div className="selection-section animate-slide-up">
            <div className="selection-controls">
              <button
                onClick={() => handleSelectAll(true)}
                className="btn-control"
              >
                <CheckSquare size={13} /> Select all
              </button>
              <button
                onClick={() => handleSelectAll(false)}
                className="btn-control"
              >
                <RotateCcw size={13} /> Clear
              </button>
            </div>

            <div className="selection-export">
              <div className="selection-summary">
                Selected messages ({data?.selectedIds.length})
              </div>
              <div className="export-grid mini">
                <button
                  disabled={
                    !data || data.selectedIds.length === 0 || !!exporting
                  }
                  onClick={() => handleExport("md", true)}
                  className="btn-action primary"
                >
                  <FileCode size={12} /> MD
                </button>
                <div className="export-card-wrap">
                  <button
                    disabled={
                      !data || data.selectedIds.length === 0 || !!exporting
                    }
                    onClick={() => setWordMenuOpen(wordMenuOpen === "selection" ? null : "selection")}
                    className="btn-action primary"
                  >
                    {exporting === "word" || exporting === "word_basic" ? (
                      <div className="spinner-small white" />
                    ) : (
                      <FileText size={12} />
                    )}{" "}
                    WORD
                  </button>
                  {wordMenuOpen === "selection" && (
                    <div className="export-menu">
                      <button
                        className="export-menu-item"
                        onClick={() => {
                          setWordMenuOpen(null);
                          handleExport("word", true);
                        }}
                      >
                        <FileText size={13} /> Formatted (colors)
                      </button>
                      <button
                        className="export-menu-item"
                        onClick={() => {
                          setWordMenuOpen(null);
                          handleExport("word_basic", true);
                        }}
                      >
                        <AlignLeft size={13} /> Basic (plain)
                      </button>
                    </div>
                  )}
                </div>
                <button
                  disabled={
                    !data || data.selectedIds.length === 0 || !!exporting
                  }
                  onClick={() => handleExport("pdf_advanced", true)}
                  className="btn-action primary"
                >
                  <FileOutput size={12} /> PDF
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="cta-section">
          <p className="cta-title">Help us grow! 🚀</p>
          <p className="cta-text">
            Contribute features, suggestions or give us a star on GitHub.
          </p>
          <a
            href="https://github.com/InledGroup/open-ai-exporter"
            target="_blank"
            className="cta-button"
          >
            <Github size={14} />
            <span>GitHub</span>
            <Star size={14} className="star-icon" />
          </a>
        </div>
      </div>

      <footer className="popup-footer">
        <p>AI Exporter • v1.0</p>
      </footer>

      <SupportModal
        isOpen={isSupportModalOpen}
        onClose={() => setIsSupportModalOpen(false)}
      />

      <style>{`
        :root {
          --primary: #3ac200;
          --primary-hover: #32a800;
          --bg-gray: #f9fafb;
          --border: #e5e7eb;
          --text-dark: #1f2937;
          --text-muted: #6b7280;
          --cta-bg: #f0fdf4;
          --cta-border: #dcfce7;
          --cta-text: #166534;
        }

        .clipboard-actions-bar {
          display: flex;
          gap: 8px;
          margin: 12px 0 6px;
        }

        .btn-clipboard-quick {
          flex: 1;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          padding: 8px 10px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          font-size: 11.5px;
          font-weight: 600;
          color: #334155;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .btn-clipboard-quick:hover:not(:disabled) {
          background: #f1f5f9;
          border-color: #cbd5e1;
          color: #0f172a;
        }

        .btn-clipboard-quick:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .popup-copy-toast {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          padding: 6px 12px;
          background: #111827;
          color: #ffffff;
          border-radius: 6px;
          font-size: 12px;
          font-weight: 500;
          margin-top: 6px;
          animation: toastFade 0.2s ease-out;
        }

        @keyframes toastFade {
          from { opacity: 0; transform: translateY(-4px); }
          to { opacity: 1; transform: translateY(0); }
        }

        .popup-container {
          width: 340px;
          box-sizing: border-box;
          padding: 20px;
          background: white;
          font-family: 'Inter', -apple-system, sans-serif;
        }

        .loading-state, .error-state {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          text-align: center;
          gap: 12px;
          min-height: 200px;
        }

        .page-info-card {
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 8px 10px;
          margin-bottom: 16px;
          background: #f9fafb;
          border: 1px solid var(--border);
          border-radius: 10px;
          min-width: 0;
        }

        .page-info-favicon {
          width: 20px;
          height: 20px;
          flex: 0 0 20px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .page-info-favicon img {
          width: 18px;
          height: 18px;
          object-fit: contain;
          border-radius: 3px;
        }

        .page-info-text {
          min-width: 0;
          flex: 1;
        }

        .page-info-title,
        .page-info-url {
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
        }

        .page-info-title {
          font-size: 11px;
          font-weight: 700;
          color: var(--text-dark);
        }

        .page-info-url {
          font-size: 9px;
          color: var(--text-muted);
          margin-top: 1px;
        }

        .popup-header {
          display: flex;
          justify-content: center;
          align-items: center;
          margin-bottom: 24px;
        }

        .header-logo-container {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .app-logo {
          width: 28px;
          height: 28px;
          border-radius: 6px;
          object-fit: contain;
        }

        .app-title {
          font-size: 18px;
          font-weight: 800;
          color: var(--text-dark);
          margin: 0;
          letter-spacing: -0.02em;
        }

        .export-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 10px;
        }

        .export-grid.mini {
          grid-template-columns: repeat(2, 1fr);
          gap: 8px;
        }

        .export-card-wrap {
          position: relative;
        }

        .export-menu {
          position: absolute;
          top: calc(100% + 6px);
          left: 0;
          right: 0;
          min-width: 170px;
          background: white;
          border: 1px solid var(--border);
          border-radius: 10px;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
          padding: 6px;
          z-index: 2000;
          display: flex;
          flex-direction: column;
          gap: 2px;
        }

        .export-menu-item {
          display: flex;
          align-items: center;
          gap: 7px;
          width: 100%;
          background: transparent;
          border: none;
          border-radius: 7px;
          padding: 8px 9px;
          font-size: 11px;
          font-weight: 600;
          color: var(--text-dark);
          cursor: pointer;
          text-align: left;
          white-space: nowrap;
        }

        .export-menu-item:hover {
          background: #f3f4f6;
        }

        .export-card {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          background: #f9fafb;
          border: 1px solid #f3f4f6;
          padding: 12px 4px;
          border-radius: 12px;
          cursor: pointer;
          transition: all 0.2s;
        }

        .export-card:hover:not(:disabled) {
          background: white;
          border-color: var(--primary);
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
          transform: translateY(-2px);
        }

        .export-card:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .card-icon {
          color: #9ca3af;
          transition: color 0.2s;
        }

        .export-card:hover .card-icon { color: var(--primary); }

        .card-label {
          font-size: 10px;
          font-weight: 800;
          color: var(--text-muted);
        }

        .filter-toggle-btn {
          grid-column: span 3;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          padding: 12px;
          border-radius: 12px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.2s;
          border: 1px solid var(--border);
          background: #f9fafb;
          color: var(--text-muted);
          margin-top: 4px;
        }

        .filter-toggle-btn:hover {
          border-color: var(--primary);
          background: white;
          color: var(--primary);
        }

        .filter-toggle-btn.active {
          background: #ecfdf5;
          color: var(--primary);
          border-color: #3ac20066;
          box-shadow: inset 0 2px 4px rgba(58, 194, 0, 0.05);
        }

        .selection-section {
          margin-top: 16px;
          border-top: 1px dashed var(--border);
          padding-top: 16px;
        }

        .selection-controls {
          display: flex;
          gap: 10px;
          margin-bottom: 16px;
        }

        .btn-control {
          flex: 1;
          background: white;
          border: 1px solid var(--border);
          padding: 8px;
          border-radius: 10px;
          font-size: 11px;
          font-weight: 600;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          cursor: pointer;
          transition: all 0.2s;
          color: var(--text-dark);
        }

        .btn-control:hover { 
          background: #f9fafb;
          border-color: #9ca3af;
        }

        .selection-export {
          background: #f8fafc;
          padding: 12px;
          border-radius: 12px;
          border: 1px solid #f1f5f9;
        }

        .selection-summary {
          font-size: 10px;
          font-weight: 800;
          color: #9ca3af;
          margin-bottom: 10px;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }

        .btn-action {
          padding: 10px 4px;
          border-radius: 10px;
          font-weight: 700;
          font-size: 10px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          cursor: pointer;
          border: none;
          transition: all 0.2s;
        }

        .primary {
          background: var(--primary);
          color: white;
        }

        .primary:hover:not(:disabled) {
          background: var(--primary-hover);
          box-shadow: 0 4px 12px rgba(58, 194, 0, 0.3);
        }

        .primary:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .cta-section {
          margin-top: 24px;
          padding: 16px;
          background: var(--cta-bg);
          border: 1px solid var(--cta-border);
          border-radius: 16px;
          text-align: center;
        }

        .cta-title {
          font-size: 13px;
          font-weight: 800;
          color: var(--cta-text);
          margin: 0 0 6px 0;
        }

        .cta-text {
          font-size: 11px;
          color: #15803d;
          margin: 0 0 14px 0;
          line-height: 1.5;
        }

        .cta-button {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          background: var(--cta-text);
          color: white;
          padding: 8px 16px;
          border-radius: 10px;
          font-size: 12px;
          font-weight: 700;
          text-decoration: none;
          transition: all 0.2s;
        }

        .cta-button:hover {
          background: #14532d;
          transform: translateY(-1px);
          box-shadow: 0 4px 8px rgba(20, 83, 45, 0.2);
        }

        .star-icon {
          color: #fde047;
          fill: #fde047;
        }

        .popup-footer {
          margin-top: 24px;
          padding-top: 16px;
          border-top: 1px solid #f3f4f6;
          text-align: center;
        }

        .popup-footer p {
          font-size: 10px;
          color: #9ca3af;
          font-weight: 600;
          margin: 0;
        }

        .btn-retry {
          background: #f3f4f6;
          border: none;
          padding: 10px 20px;
          border-radius: 10px;
          font-size: 12px;
          display: flex;
          align-items: center;
          gap: 8px;
          cursor: pointer;
          font-weight: 600;
        }

        .error-text {
          color: #ef4444;
          font-size: 13px;
          font-weight: 600;
          margin: 0;
        }

        .spinner-green {
          width: 32px;
          height: 32px;
          border: 4px solid #f3f4f6;
          border-top-color: var(--primary);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }

        .spinner-small {
          width: 14px;
          height: 14px;
          border: 2px solid #f3f4f6;
          border-top-color: var(--primary);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }

        .spinner-small.white {
          border-color: rgba(255,255,255,0.3);
          border-top-color: white;
        }

        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideUp { from { transform: translateY(12px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }

        .animate-fade-in { animation: fadeIn 0.2s ease-out; }
        .animate-slide-up { animation: slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1); }
      `}</style>
    </div>
  );
}
